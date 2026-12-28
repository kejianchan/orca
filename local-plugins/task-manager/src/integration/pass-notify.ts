// 发「验收通过」通知：锁内占住，锁外发送，再记结果。宿主调用从不在锁内。
import { NOTICE_RETRY_MS, nextNotice, retryAt } from '../domain/pass-notice'
import type { Task } from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'
import { foreignOrca } from './acceptance-sync-lists'
import { readRelations } from './dispatch-reader'
import { sendNotice, type Delivery, type OrcaRunner } from './pass-notify-send'
import { claimNext, record, type Claim } from './pass-notify-store'

/** 一条发送最多等这么久；超时按结果不确定，让后面的照常发。 */
export const SEND_TIMEOUT_MS = 2 * 60_000
/** 停用时正在发的那一条最多再等这么久。 */
export const CLOSE_WAIT_MS = 5_000

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** 后台定时器不该让进程退不出来。插件类型把定时器当数字；Node 里是带 unref 的对象。 */
function unref(timer: unknown): void {
  if (
    typeof timer === 'object' &&
    timer !== null &&
    'unref' in timer &&
    typeof timer.unref === 'function'
  ) {
    timer.unref()
  }
}

export type PassNotifier = {
  use: (store: TaskFileStore) => void
  /** 后台发一轮；正在发时结束后补一次。 */
  request: () => void
  settled: () => Promise<void>
  /** 此后不再开始新的发送；正在发的那一条记完结果、或等满 CLOSE_WAIT_MS 放手才算结束。 */
  close: () => Promise<void>
}

export function createPassNotifier(options: {
  runOrca: OrcaRunner
  log: (message: string) => void
  onChanged: (count: number) => void
}): PassNotifier {
  const { runOrca, log, onChanged } = options
  let bound: TaskFileStore | null = null
  let running: Promise<void> | null = null
  let again = false
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** 超时之后迟到答复的补记，按先后排队。 */
  let late: Promise<void> = Promise.resolve()
  let giveUp = (): void => {}
  const abandoned = new Promise<'abandoned'>((resolve) => {
    giveUp = () => resolve('abandoned')
  })

  /** 超时后迟到的「已发出」更正为已通知；失败的答复不改，仍是结果不确定。 */
  const correct = async (
    store: TaskFileStore,
    claim: Claim,
    outcome: Delivery,
    stopped: () => boolean
  ): Promise<void> => {
    if (outcome.state !== 'sent' || stopped()) {
      return
    }
    try {
      const count = await record(store, claim, outcome)
      if (!stopped()) {
        onChanged(count)
      }
    } catch (error) {
      log(`通知 ${claim.key} 的迟到答复没记下：${reasonOf(error)}`)
    }
  }

  /** 发一条，限时等答复。返回 null = 停用时没等到：占位已落盘，以后按结果不确定处理。 */
  const attempt = async (
    store: TaskFileStore,
    claim: Claim,
    stopped: () => boolean
  ): Promise<Delivery | null> => {
    let expired = false
    let sending = false
    const answer = sendNotice(claim, {
      runOrca,
      log,
      // 超时或停用之后不再发起发送命令（含改发主会话的那一步）。
      halted: () => expired || stopped(),
      onSend: () => {
        sending = true
      }
    })
    let limit: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<'timeout'>((resolve) => {
      limit = setTimeout(() => resolve('timeout'), SEND_TIMEOUT_MS)
      unref(limit)
    })
    const first = await Promise.race([answer, timedOut, abandoned])
    clearTimeout(limit)
    if (first === 'abandoned') {
      log(`停用时通知 ${claim.key} 还没有答复，不再等`)
      return null
    }
    if (first !== 'timeout') {
      return first
    }
    expired = true
    if (!sending) {
      log(`通知 ${claim.key}：查 Bot 超时，还没发出`)
      return { state: 'failed', reason: '查 Bot 超时' }
    }
    log(`通知 ${claim.key} 给 ${claim.message.bot} 超时没有答复，结果不确定，不再重发`)
    void answer.then((outcome) => {
      late = late.then(() => correct(store, claim, outcome, stopped))
    })
    return { state: 'unsure' }
  }

  /** 不停在后台时也要到点重试，不只靠 5 分钟一次的定时联动。 */
  const schedule = (tasks: readonly Task[]): void => {
    clearTimeout(timer)
    const wait = Math.min(...tasks.map(retryAt)) - Date.now()
    if (!Number.isFinite(wait) || wait <= 0) {
      return
    }
    // 时钟被往回拨过时，最多也只等一个间隔。
    timer = setTimeout(request, Math.min(wait, NOTICE_RETRY_MS))
    unref(timer)
  }

  const deliver = async (store: TaskFileStore, stopped: () => boolean): Promise<void> => {
    // 开发版等另一个数据目录的 Orca 不发，留给默认的 Orca。
    if (stopped() || (await foreignOrca())) {
      return
    }
    while (!stopped()) {
      const { tasks } = await store.read()
      const now = Date.now()
      // 先不加锁试算：绝大多数时候什么都不用做。
      const steps = tasks.map((task) => ({ task, step: nextNotice(task, now) }))
      if (stopped() || steps.every(({ task, step }) => step.task === task && !step.due)) {
        if (!stopped()) {
          schedule(tasks)
        }
        return
      }
      const relations = await readRelations().catch(() => [])
      if (stopped()) {
        return
      }
      const { claim, changed, tasks: latest } = await claimNext(store, stopped, relations)
      if (claim) {
        // 已经占住：即使这时停用，也发出去并限时等结果。
        const outcome = await attempt(store, claim, stopped)
        if (!outcome) {
          return
        }
        const count = await record(store, claim, outcome)
        if (!stopped()) {
          onChanged(count)
        }
      } else if (changed) {
        if (!stopped()) {
          onChanged(latest.length)
        }
      } else {
        if (!stopped()) {
          schedule(latest)
        }
        return
      }
    }
  }

  const run = async (): Promise<void> => {
    // 让出一步：running 先赋值，下面才能在结束时清掉它。
    await Promise.resolve()
    while (again && !closed && bound) {
      again = false
      const store = bound
      try {
        await deliver(store, () => closed || bound !== store)
      } catch (error) {
        log(`验收通过通知失败：${reasonOf(error)}`)
      }
    }
    running = null
  }
  function request(): void {
    if (closed) {
      return
    }
    again = true
    running ??= run()
  }
  const settled = async (): Promise<void> => {
    await running
    await late
  }
  return {
    use: (store) => {
      bound = store
      again = false
      clearTimeout(timer)
    },
    request,
    settled,
    close: () => {
      closed = true
      clearTimeout(timer)
      const wait = setTimeout(giveUp, CLOSE_WAIT_MS)
      return settled().finally(() => clearTimeout(wait))
    }
  }
}
