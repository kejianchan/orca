// 验收通过通知：黑盒用例难造的部分。数据与派发记录都在临时目录，宿主是替身，不会给 Bot 发消息。
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { linkTask } from '../domain/acceptance-link'
import { buildPassMessage } from '../domain/pass-notice'
import { passSubtask, updateSubtask } from '../domain/subtask-rules'
import type { PassNotice, SubTask, Task, TaskStatus } from '../domain/task-model'
import { registrationOf } from '../storage/task-cli-gate.fixture'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from '../storage/task-file-store'
import { RELATIONS_ENV } from './dispatch-reader'
import type { HandoffHost } from './orca-host-handoff'
import { CLOSE_WAIT_MS, SEND_TIMEOUT_MS, createPassNotifier } from './pass-notify'

const AT = '2026-12-20T00:00:00.000Z'
const DEV = 'Dev Bot'
const SIX_MINUTES = 6 * 60_000

function makeTask(patch: Partial<SubTask> = {}): Task {
  const base = { createdAt: AT, updatedAt: AT, activity: [] }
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
    assignHistory: [],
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

function passed(task: Task): Task {
  const result = passSubtask(task, 's1', new Date().toISOString(), '主人')
  assert.ok(result.ok)
  return result.task
}

function moved(task: Task, status: TaskStatus): Task {
  const result = updateSubtask(task, 's1', { status }, new Date().toISOString(), '主人')
  assert.ok(result.ok)
  return result.task
}

type Reply = Awaited<ReturnType<HandoffHost['host']['call']>>
type Answer = () => Reply | Promise<Reply>
const delivered: Answer = () => ({ sent: true, chatId: 'chat-new' })
const refused: Answer = () => ({ sent: false, reason: 'bot-paused' })

type Env = {
  dir: string
  store: TaskFileStore
  /** 每次调用宿主时记下正文，以及那一刻磁盘上的通知状态。 */
  calls: { body: string; onDisk: string | undefined }[]
  answer: (next: Answer) => void
  notifier: () => ReturnType<typeof createPassNotifier>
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

type Timer = { run: () => void; ms: number }

async function withEnv(task: Task, body: (env: Env) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'pass-notify-'))
  const saved = { ...process.env }
  const realNow = Date.now
  let offset = 0
  Date.now = () => realNow() + offset
  process.env[DATA_DIR_ENV] = dir
  process.env[RELATIONS_ENV] = join(dir, 'relations.json')
  const store = createTaskFileStore({ dataDir: dir })
  const calls: Env['calls'] = []
  const notifiers: ReturnType<typeof createPassNotifier>[] = []
  let answer = delivered
  const sub = async (): Promise<SubTask> => (await store.read()).tasks[0].subtasks![0]
  const notice = async (): Promise<PassNotice | undefined> =>
    (await sub()).activity.reduce<PassNotice | undefined>(
      (found, entry) => entry.notice ?? found,
      undefined
    )
  const orca: HandoffHost = {
    host: {
      has: () => true,
      call: async (_method, params) => {
        calls.push({ body: params.body, onDisk: (await notice())?.state })
        return answer()
      }
    }
  }
  const put = (next: Task): Promise<null> =>
    store.transact(() => ({
      data: { schemaVersion: 2, nextSeq: 2, tasks: [next] },
      result: null
    }))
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
      timers,
      fire: async (ms) => {
        await until(() => timers.some((timer) => timer.ms === ms))
        timers.reduce((found, timer) => (timer.ms === ms ? timer : found)).run()
      },
      dir,
      store,
      calls,
      sub,
      notice,
      put: async (next) => {
        await put(next)
      },
      answer: (next) => {
        answer = next
      },
      advance: (ms) => {
        offset += ms
      },
      notifier: () => {
        const notifier = createPassNotifier({ orca, log: () => {}, onChanged: () => {} })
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

async function round(notifier: ReturnType<typeof createPassNotifier>): Promise<void> {
  notifier.request()
  await notifier.settled()
}

const realSetTimeout = globalThis.setTimeout

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !check(); i += 1) {
    await new Promise((resolve) => realSetTimeout(() => resolve(null), 10))
  }
  assert.ok(check(), '等不到')
}

test('没发出去的满 5 分钟后由定时器自己重试成功', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const notifier = env.notifier()
    env.answer(refused)
    await round(notifier)
    await round(notifier)
    assert.equal(env.calls.length, 1)
    assert.equal((await env.notice())?.state, 'failed')
    assert.equal((await env.notice())?.reason, 'Bot 已暂停')
    const timer = env.timers.at(-1)!
    assert.ok(timer.ms > 4 * 60_000 && timer.ms <= 5 * 60_000, String(timer.ms))

    env.answer(delivered)
    env.advance(timer.ms)
    timer.run()
    await notifier.settled()
    assert.equal(env.calls.length, 2)
    assert.equal((await env.notice())?.state, 'sent')
    assert.equal((await env.notice())?.reason, undefined)
    assert.deepEqual(
      (await env.sub()).assignHistory.map(({ bot, chatId }) => [bot, chatId]),
      [[DEV, 'chat-new']]
    )
  })
})

test('两个后台同时跑只发一条', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    await Promise.all([round(env.notifier()), round(env.notifier())])
    assert.equal(env.calls.length, 1)
    assert.equal((await env.notice())?.state, 'sent')
  })
})

test('先占位落盘再调用宿主；占住后中断的不重发，过 5 分钟记为结果不确定', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    // 宿主一直不答复，也不放行：相当于发到一半进程没了。
    env.answer(() => new Promise(() => {}))
    env.notifier().request()
    await until(() => env.calls.length === 1)
    assert.equal(env.calls[0].onDisk, 'sending', '调用宿主时占位必须已经落盘')

    const next = env.notifier()
    await round(next)
    assert.equal((await env.notice())?.state, 'sending')
    env.advance(SIX_MINUTES)
    await round(next)
    assert.equal((await env.notice())?.state, 'unsure')
    assert.equal(env.calls.length, 1)
  })
})

test('重试前子任务已退回则作废，之后手动改成已完成也不发', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const notifier = env.notifier()
    env.answer(refused)
    await round(notifier)
    env.answer(delivered)
    await env.put(moved((await env.store.read()).tasks[0], 'doing'))
    env.advance(SIX_MINUTES)
    await round(notifier)
    assert.equal((await env.notice())?.state, 'void')
    await env.put(moved((await env.store.read()).tasks[0], 'done'))
    await round(notifier)
    assert.equal(env.calls.length, 1)
  })
})

/** 同一任务下两个子任务都直接通过。 */
function twoPassed(): Task {
  const task = makeTask()
  const second = { ...task.subtasks![0], id: 's2', key: 'T-1.2' }
  const two = passed({ ...task, subtasks: [task.subtasks![0], second] })
  const both = passSubtask(two, 's2', new Date().toISOString(), '主人')
  assert.ok(both.ok)
  return both.task
}

const states = async (store: TaskFileStore): Promise<(string | undefined)[]> =>
  (await store.read()).tasks[0].subtasks!.map((sub) => sub.activity.at(-1)?.notice?.state)

/** 第一次调用拖住，放行前不答复；之后照常。 */
function hangFirst(env: Env): (reply: Reply) => void {
  let release: (reply: Reply) => void = () => {}
  const gate = new Promise<Reply>((resolve) => (release = resolve))
  env.answer(() => {
    env.answer(delivered)
    return gate
  })
  return release
}

const LATE: Reply = { sent: true, chatId: 'chat-late' }

const chats = async (store: TaskFileStore): Promise<string[][]> =>
  (await store.read()).tasks[0].subtasks!.map((sub) => sub.assignHistory.map((item) => item.chatId))

test('宿主不答复时超时记为结果不确定、后面的照常发；迟到的已发出只更正记录不重发', async () => {
  await withEnv(twoPassed(), async (env) => {
    const release = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await env.fire(SEND_TIMEOUT_MS)
    await notifier.settled()
    assert.deepEqual(await states(env.store), ['unsure', 'sent'])
    assert.equal(env.calls.length, 2)

    release(LATE)
    await new Promise((resolve) => realSetTimeout(() => resolve(null), 20))
    await round(notifier)
    assert.deepEqual(await states(env.store), ['sent', 'sent'])
    assert.deepEqual(await chats(env.store), [['chat-late'], ['chat-new']])
    assert.equal(env.calls.length, 2)
  })
})

test('停用不被不答复的宿主卡住；放手后的迟到答复不写文件，之后也不重发', async () => {
  await withEnv(twoPassed(), async (env) => {
    const release = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await until(() => env.calls.length === 1)
    const closing = notifier.close()
    await env.fire(CLOSE_WAIT_MS)
    await closing
    const text = await readFile(join(env.dir, 'tasks.json'), 'utf8')

    release(LATE)
    await new Promise((resolve) => realSetTimeout(() => resolve(null), 20))
    await notifier.settled()
    assert.equal(await readFile(join(env.dir, 'tasks.json'), 'utf8'), text)
    env.advance(SIX_MINUTES)
    await round(env.notifier())
    assert.deepEqual(await states(env.store), ['unsure', 'sent'])
    assert.equal(env.calls.length, 2)
  })
})

test('超时之后才停用：迟到的已发出不再写文件', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const release = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await env.fire(SEND_TIMEOUT_MS)
    await notifier.settled()
    await notifier.close()
    release(LATE)
    await new Promise((resolve) => realSetTimeout(() => resolve(null), 20))
    await notifier.settled()
    assert.equal((await env.notice())?.state, 'unsure')
  })
})

test('下一步按父任务是否需要发版和当前状态写', () => {
  const step = (status: TaskStatus, needsRelease: boolean): string => {
    const task = { ...makeTask(), status, needsRelease }
    const { body } = buildPassMessage(task, task.subtasks![0], { cases: null, dispatches: [] })
    return body.split('\n').at(-1)!
  }
  const merge =
    '下一步：主人已在面板验收通过，请让原 worker 提交、合并、推送、同步 Gitee 并清理分支目录'
  for (const status of ['doing', 'done', 'cancelled'] as const) {
    assert.equal(step(status, false), merge)
  }
  assert.equal(step('release', true), '下一步：已进入待发布，只通知、不合并，等主人点发版')
  assert.equal(
    step('doing', true),
    '下一步：父任务需要发版，还没进入待发布；只通知、不合并，等主人点发版'
  )
  assert.equal(
    step('done', true),
    '下一步：父任务需要发版，目前是「已完成」；只通知、不合并，由主人决定'
  )
  assert.equal(
    step('cancelled', true),
    '下一步：父任务需要发版，目前是「已取消」；只通知、不合并，由主人决定'
  )
})

test('停用时正在发的那一条记完结果，之后不再开始新的发送', async () => {
  await withEnv(twoPassed(), async (env) => {
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    env.answer(() => gate.then(() => ({ sent: true, chatId: 'chat-late' })))
    const notifier = env.notifier()
    notifier.request()
    await until(() => env.calls.length === 1)
    const closing = notifier.close()
    release()
    await closing
    const subs = (await env.store.read()).tasks[0].subtasks!
    assert.deepEqual(
      subs.map((sub) => sub.activity.at(-1)?.notice?.state),
      ['sent', 'pending']
    )
    await round(notifier)
    assert.equal(env.calls.length, 1)
  })
})

test('不是默认数据目录的 Orca 不发', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    delete process.env[DATA_DIR_ENV]
    process.env.ORCA_USER_DATA_PATH = join(env.dir, 'orca-dev')
    await round(env.notifier())
    assert.equal(env.calls.length, 0)
    assert.equal((await env.notice())?.state, 'pending')
  })
})

test('没有发消息的权限算确定没发出去', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    env.answer(() => {
      throw Object.assign(new Error('denied'), { code: 'capability_denied' })
    })
    await round(env.notifier())
    assert.equal((await env.notice())?.state, 'failed')
    assert.ok((await env.notice())?.reason?.includes('没有权限'))
  })
})

test('派发编号包含续派继承的', async () => {
  await withEnv(passed(makeTask({ dispatches: ['ctx_first'] })), async (env) => {
    const relation = (dispatchId: string, followUpDispatchId = ''): unknown => ({
      dispatchId,
      recordedAt: 1,
      parentOrcaSessionId: 'elsewhere',
      followUpDispatchId
    })
    await writeFile(
      join(env.dir, 'relations.json'),
      JSON.stringify({
        relations: [relation('ctx_first', 'ctx_again'), relation('ctx_again')]
      })
    )
    await round(env.notifier())
    assert.ok(env.calls[0].body.includes('关联派发：'), env.calls[0].body)
    assert.ok(env.calls[0].body.includes('ctx_again'), env.calls[0].body)
  })
})

test('旧版插件的改动和回写命令读写时保留通知记录', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    await round(env.notifier())
    const before = (await env.sub()).activity.at(-1)
    assert.equal(before?.notice?.state, 'sent')
    const cli = join(import.meta.dirname, '..', '..', 'bin', 'task.mjs')
    await new Promise<void>((resolve, reject) => {
      execFile(
        process.execPath,
        [cli, 'progress', 'T-1.1', '--note', '已合并', '--by', DEV],
        { env: { ...process.env } },
        (error) => (error ? reject(error) : resolve())
      )
    })
    // 插件改状态只追加记录，原条目原样带着。
    await env.put(moved((await env.store.read()).tasks[0], 'doing'))
    const kept = (await env.sub()).activity.find((entry) => entry.notice)
    assert.deepEqual(kept, before)
    assert.ok((await readFile(join(env.dir, 'tasks.json'), 'utf8')).includes('"schemaVersion": 2'))
  })
})

test('轮次：原样再登记算新的一轮；没负责人的不补发；同一次登记发过的不再记', () => {
  const sub = (task: Task): SubTask => task.subtasks![0]
  const link = (task: Task, at: number): Task =>
    linkTask(task, new Map([['s1', { kind: 'passed', at }]]), 0, new Date(at).toISOString())
  const later = Date.parse(AT) + 60_000
  const registered = makeTask({ acceptance: registrationOf() })
  const first = link(registered, later)
  assert.equal(sub(first).activity.at(-1)?.notice?.state, 'pending')

  const done = sub(first).activity.at(-1)!
  const sent: Task = {
    ...first,
    subtasks: [
      {
        ...sub(first),
        status: 'review',
        activity: [{ ...done, notice: { ...done.notice!, state: 'sent' } }]
      }
    ]
  }
  assert.equal(sub(link(sent, later + 60_000)).activity.at(-1)?.notice, undefined)

  const again = { ...registrationOf(), at: '2026-12-23T00:00:00.000Z' }
  const renewed = { ...sent, subtasks: [{ ...sub(sent), acceptance: again }] }
  assert.equal(sub(link(renewed, later + 60_000)).activity.at(-1)?.notice?.state, 'pending')

  const nobody = passed({ ...makeTask(), assignee: null })
  assert.equal(sub(nobody).activity.at(-1)?.notice?.state, 'none')
})
