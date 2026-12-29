// 联动的执行：锁外读执行记录与结论，锁内按最新数据、登记、标记重新判断再写。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { linkTask, mayChange, registrationId, type Verdict } from '../domain/acceptance-link'
import type { Task } from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'
import { errorCode, isRecord } from '../type-guards'
import type { AcceptanceTarget } from './acceptance-case-loader'
import { marksSnapshot, readVerdict, scanOnce, type VerdictCache } from './acceptance-verdict'

export const LINK_FILE = 'acceptance-link.json'

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

async function readSince(path: string): Promise<number> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'))
    return isRecord(value) && typeof value.since === 'string' ? Date.parse(value.since) : Number.NaN
  } catch {
    return Number.NaN
  }
}

/** 联动启用时间：第一次调用时记下，之后不变；读不出来按当前时间重记。 */
export async function ensureLinkSince(dataDir: string): Promise<number> {
  const path = join(dataDir, LINK_FILE)
  const known = await readSince(path)
  if (!Number.isNaN(known)) {
    return known
  }
  const now = new Date().toISOString()
  const text = `${JSON.stringify({ since: now })}\n`
  await mkdir(dataDir, { recursive: true })
  try {
    await writeFile(path, text, { flag: 'wx' })
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') {
      throw error
    }
    // 别的调用刚写好就用它的；是坏文件才覆盖。
    const other = await readSince(path)
    if (!Number.isNaN(other)) {
      return other
    }
    await writeFile(path, text)
  }
  return Date.parse(now)
}

type Read = { target: AcceptanceTarget; verdict: Verdict; marks: string }

/** 这条任务里结论可能改变状态的登记。 */
function sources(task: Task, dataDir: string): AcceptanceTarget[] {
  const found = new Map<string, AcceptanceTarget>()
  const items = task.status === 'cancelled' ? [] : [task, ...(task.subtasks ?? [])]
  for (const item of items) {
    const source = item.acceptance ? item : task
    if (source.acceptance && mayChange(item)) {
      found.set(source.id, {
        dataDir,
        taskId: task.id,
        itemId: source.id,
        acceptance: source.acceptance
      })
    }
  }
  return [...found.values()]
}

const verdictMap = (reads: readonly Read[]): Map<string, Verdict> =>
  new Map(reads.map(({ target, verdict }) => [target.itemId, verdict]))

/** 读之后登记换了或标记改了的结论作废。 */
async function stillValid(task: Task, reads: readonly Read[]): Promise<Read[]> {
  const valid: Read[] = []
  for (const read of reads) {
    const { itemId, acceptance } = read.target
    const item = itemId === task.id ? task : task.subtasks?.find((sub) => sub.id === itemId)
    if (
      item?.acceptance &&
      acceptance &&
      registrationId(item.acceptance) === registrationId(acceptance) &&
      (await marksSnapshot(read.target)) === read.marks
    ) {
      valid.push(read)
    }
  }
  return valid
}

/**
 * 对全部任务联动一次；有改动返回任务数，没有返回 null（此时不写文件）。
 * 全程只用传入 store 的数据目录；stopped() 为真后不再开始新的读写。
 */
export async function linkAcceptance(
  store: TaskFileStore,
  log: (message: string) => void,
  stopped: () => boolean = () => false,
  cache: VerdictCache = new Map()
): Promise<number | null> {
  const { dataDir } = store
  if (stopped()) {
    return null
  }
  const since = await ensureLinkSince(dataDir)
  let count: number | null = null
  const scan = scanOnce()
  const tasks = stopped() ? [] : (await store.read()).tasks
  for (const task of tasks) {
    if (stopped()) {
      break
    }
    try {
      const reads: Read[] = []
      for (const target of sources(task, dataDir)) {
        if (stopped()) {
          break
        }
        const marks = await marksSnapshot(target)
        // 读不出来按未完处理，不挡同一任务的其他登记。
        const verdict = await readVerdict(target, marks, scan, cache).catch((error: unknown) => {
          log(`验收联动读不出 ${task.key} 的结果：${reasonOf(error)}`)
          return null
        })
        if (verdict) {
          reads.push({ target, marks, verdict })
        }
      }
      // 先不加锁试算：绝大多数时候什么都不用改。
      if (
        stopped() ||
        linkTask(task, verdictMap(reads), since, new Date().toISOString()) === task
      ) {
        continue
      }
      const written = await store.transact(async (data) => {
        const latest = stopped() ? undefined : data.tasks.find((t) => t.id === task.id)
        const valid = latest ? await stillValid(latest, reads) : []
        const next =
          latest &&
          !stopped() &&
          linkTask(latest, verdictMap(valid), since, new Date().toISOString())
        return !next || next === latest
          ? { data: null, result: null }
          : {
              data: { ...data, tasks: data.tasks.map((t) => (t.id === next.id ? next : t)) },
              result: data.tasks.length
            }
      })
      count = written ?? count
    } catch (error) {
      log(`验收联动 ${task.key} 失败：${reasonOf(error)}`)
    }
  }
  return count
}

export type Linker = {
  /** 换数据目录：旧目录在跑的那轮就此停下，等着的补跑一并作废。 */
  use: (store: TaskFileStore) => void
  /** 后台联动一次；正在跑时结束后补一次。 */
  request: () => void
  settled: () => Promise<void>
  /** 此后不再开始任何读写。 */
  close: () => Promise<void>
}

export function createLinker(options: {
  log: (message: string) => void
  onChanged: (count: number) => void
  /** 每轮联动结束后调用（不论有没有改动）。 */
  onRound?: () => void
}): Linker {
  let bound: TaskFileStore | null = null
  let running: Promise<void> | null = null
  let again = false
  let closed = false
  const cache: VerdictCache = new Map()
  const run = async (): Promise<void> => {
    // 让出一步：running 先赋值，下面才能在结束时清掉它。
    await Promise.resolve()
    while (again && !closed && bound) {
      again = false
      const store = bound
      const stopped = (): boolean => closed || bound !== store
      try {
        const count = await linkAcceptance(store, options.log, stopped, cache)
        if (count !== null && !stopped()) {
          options.onChanged(count)
        }
      } catch (error) {
        options.log(`验收联动失败：${reasonOf(error)}`)
      }
      if (!stopped()) {
        options.onRound?.()
      }
    }
    running = null
  }
  const settled = async (): Promise<void> => {
    await running
  }
  return {
    use: (store) => {
      bound = store
      again = false
    },
    request: () => {
      if (closed) {
        return
      }
      again = true
      running ??= run()
    },
    settled,
    close: () => {
      closed = true
      return settled()
    }
  }
}
