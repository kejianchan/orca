// 通知测试的公共部分：数据与派发记录都在临时目录，orca 命令是替身，不会给 Bot 发消息。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert } from 'orca/testing'
import { passSubtask, updateSubtask } from '../domain/subtask-rules'
import type { PassNotice, SubTask, Task, TaskStatus } from '../domain/task-model'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from '../storage/task-file-store'
import { RELATIONS_ENV } from './dispatch-reader'
import { CLOSE_WAIT_MS, createPassNotifier, type PassNotifier } from './pass-notify'
import type { OrcaRunner } from './pass-notify-send'

export const AT = '2026-12-20T00:00:00.000Z'
export const DEV = 'Dev Bot'
export const SIX_MINUTES = 6 * 60_000

export function makeTask(patch: Partial<SubTask> = {}): Task {
  const base = { createdAt: AT, updatedAt: AT, activity: [] }
  // 指派过的样子：指派记录和操作记录各一条，时间相同。
  const assign = { at: AT, by: '主人', action: 'assign' as const, from: null, to: DEV, note: '' }
  return {
    ...base,
    id: 't',
    key: 'T-1',
    title: '父',
    source: '',
    description: '',
    priority: 'medium',
    status: 'doing',
    planDate: null,
    dueDate: null,
    labels: [],
    assignee: DEV,
    activity: [assign],
    assignHistory: [{ bot: DEV, at: AT, chatId: 'chat-1' }],
    acceptance: null,
    subtasks: [
      {
        ...base,
        id: 's1',
        key: 'T-1.1',
        title: '子',
        description: '',
        status: 'review',
        stage: null,
        assignee: null,
        assignHistory: [],
        progress: null,
        dispatches: [],
        acceptance: null,
        ...patch
      }
    ]
  }
}

export function passed(task: Task): Task {
  const result = passSubtask(task, 's1', new Date().toISOString(), '主人')
  assert.ok(result.ok)
  return result.task
}

export function moved(task: Task, status: TaskStatus): Task {
  const result = updateSubtask(task, 's1', { status }, new Date().toISOString(), '主人')
  assert.ok(result.ok)
  return result.task
}

export const OK = JSON.stringify({ ok: true, result: {} })

/** 真实命令失败时的样子：说明里有，标准输出的 JSON 里也有。 */
export function commandFailed(message: string): Error {
  const stdout = JSON.stringify({ ok: false, error: { message } })
  return Object.assign(new Error(message), { stdout })
}

export type Sent = {
  args: string[]
  chat: string | null
  body: string
  /** 调用那一刻磁盘上的通知状态。 */
  onDisk: string | undefined
}
type Answer = (sent: Sent) => string | Promise<string>
const delivered: Answer = () => OK

type Timer = { run: () => void; ms: number }

export type Env = {
  dir: string
  store: TaskFileStore
  /** 发出的 orchestration send。 */
  sends: Sent[]
  answer: (next: Answer) => void
  /** 替身 Orca：Bot 是否暂停、能收消息的会话、查询命令（bot list / chats）先要做的事。 */
  orca: { paused: boolean; chats: string[]; query: () => void | Promise<void> }
  runOrca: OrcaRunner
  notifier: () => PassNotifier
  sub: () => Promise<SubTask>
  notice: () => Promise<PassNotice | undefined>
  put: (task: Task) => Promise<void>
  /** 把时钟往后拨。 */
  advance: (ms: number) => void
  /** 通知模块排过的长定时器。 */
  timers: Timer[]
  /** 等到排了这个时长的定时器，立即触发最近的一个。 */
  fire: (ms: number) => Promise<void>
}

const realSetTimeout = globalThis.setTimeout

export const pause = (ms = 20): Promise<unknown> =>
  new Promise((resolve) => realSetTimeout(() => resolve(null), ms))

export async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !check(); i += 1) {
    await pause(10)
  }
  assert.ok(check(), '等不到')
}

const option = (args: string[], name: string): string | null =>
  args.includes(name) ? args[args.indexOf(name) + 1] : null

export async function withEnv(task: Task, body: (env: Env) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'pass-notify-'))
  const saved = { ...process.env }
  const realNow = Date.now
  let offset = 0
  Date.now = () => realNow() + offset
  process.env[DATA_DIR_ENV] = dir
  process.env[RELATIONS_ENV] = join(dir, 'relations.json')
  const store = createTaskFileStore({ dataDir: dir })
  const sends: Sent[] = []
  const notifiers: PassNotifier[] = []
  const orca: Env['orca'] = { paused: false, chats: ['chat-1'], query: () => {} }
  let answer = delivered
  const sub = async (): Promise<SubTask> => (await store.read()).tasks[0].subtasks![0]
  const notice = async (): Promise<PassNotice | undefined> =>
    (await sub()).activity.reduce<PassNotice | undefined>(
      (found, entry) => entry.notice ?? found,
      undefined
    )
  const runOrca: OrcaRunner = () => async (args) => {
    const verb = args.slice(0, 2).join(' ')
    if (verb === 'orchestration send') {
      const sent: Sent = {
        args,
        chat: option(args, '--chat'),
        body: option(args, '--body') ?? '',
        onDisk: (await notice())?.state
      }
      sends.push(sent)
      return answer(sent)
    }
    await orca.query()
    const result =
      verb === 'bot list'
        ? { bots: [{ name: DEV, paused: orca.paused }] }
        : { chats: orca.chats.map((id) => ({ id, closed: false })) }
    return JSON.stringify({ ok: true, result })
  }
  const put = async (next: Task): Promise<void> => {
    await store.transact(() => ({
      data: { schemaVersion: 2, nextSeq: 2, tasks: [next] },
      result: null
    }))
  }
  const timers: Timer[] = []
  globalThis.setTimeout = Object.assign((run: () => void, ms: number) => {
    if (ms >= CLOSE_WAIT_MS) {
      timers.push({ run, ms })
    }
    return realSetTimeout(run, ms)
  }, realSetTimeout)
  try {
    await put(task)
    await body({
      dir,
      store,
      sends,
      orca,
      runOrca,
      sub,
      notice,
      put,
      timers,
      answer: (next) => {
        answer = next
      },
      advance: (ms) => {
        offset += ms
      },
      fire: async (ms) => {
        await until(() => timers.some((timer) => timer.ms === ms))
        timers.reduce((found, timer) => (timer.ms === ms ? timer : found)).run()
      },
      notifier: () => {
        const notifier = createPassNotifier({ runOrca, log: () => {}, onChanged: () => {} })
        notifier.use(createTaskFileStore({ dataDir: dir }))
        notifiers.push(notifier)
        return notifier
      }
    })
  } finally {
    const closing = Promise.all(notifiers.map((notifier) => notifier.close()))
    // 故意一直不答复的那些，不必真等。
    timers.filter((timer) => timer.ms === CLOSE_WAIT_MS).forEach((timer) => timer.run())
    await closing
    globalThis.setTimeout = realSetTimeout
    Date.now = realNow
    for (const name of [DATA_DIR_ENV, RELATIONS_ENV, 'ORCA_USER_DATA_PATH']) {
      if (saved[name] === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = saved[name]
      }
    }
    await rm(dir, { recursive: true, force: true })
  }
}

export async function round(notifier: PassNotifier): Promise<void> {
  notifier.request()
  await notifier.settled()
}

/** 同一任务下两个子任务都直接通过。 */
export function twoPassed(): Task {
  const task = makeTask()
  const second = { ...task.subtasks![0], id: 's2', key: 'T-1.2' }
  const two = passed({ ...task, subtasks: [task.subtasks![0], second] })
  const both = passSubtask(two, 's2', new Date().toISOString(), '主人')
  assert.ok(both.ok)
  return both.task
}

export const states = async (store: TaskFileStore): Promise<(string | undefined)[]> =>
  (await store.read()).tasks[0].subtasks!.map((sub) => sub.activity.at(-1)?.notice?.state)

/** 第一次发送拖住，放行前不答复；之后照常。 */
export function hangFirst(env: Env): {
  reply: (stdout: string) => void
  fail: (error: Error) => void
} {
  let reply: (stdout: string) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const gate = new Promise<string>((resolve, reject) => {
    reply = resolve
    fail = reject
  })
  env.answer(() => {
    env.answer(delivered)
    return gate
  })
  return { reply, fail }
}
