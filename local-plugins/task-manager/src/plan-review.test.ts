// 方案确认：命令门槛、后台确认与打回、消息和长文分段。命令是真实脚本，orca 命令一律走替身。
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  afterEach,
  assert,
  beforeEach,
  mockHost,
  mountWorker,
  test,
  type TestWorker
} from 'orca/testing'
import { isOwnerName, stageRefusal } from '../bin/task-plan-review.mjs'
import { buildAssignMessage } from './domain/assign-message'
import { isViolation, pendingReviews, planStateOf } from './domain/plan-review'
import { buildRejectedMessage } from './domain/plan-review-message'
import { addSubtask } from './domain/subtask-rules'
import { createTask, validateInput } from './domain/task-rules'
import type { PlanReview, SubPlanList, SubTask, Task } from './domain/task-model'
import { SEND_TIMEOUT_MS } from './integration/pass-notify'
import { commandFailed } from './integration/pass-notify-fixtures'
import { createPlanReview } from './integration/plan-review'
import { RELATIONS_ENV } from './integration/dispatch-reader'
import { ensureReviewSince, readReviewSince } from './storage/plan-review-store'
import { splitText } from './storage/plan-store'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './storage/task-file-store'
import * as main from './worker'
import type { WorkerContext } from './worker-shared'

const PLUGIN_DIR = dirname(import.meta.dirname)
const SINCE = '2026-12-10T00:00:00.000Z'

let dir = ''
let store: TaskFileStore
let worker: TestWorker | undefined
let previous: (string | undefined)[] = []
let sends: string[] = []
let onSend: () => void | Promise<void> = () => {}

async function runOrca(args: string[]): Promise<string> {
  const verb = args.slice(0, 2).join(' ')
  if (verb === 'orchestration send') {
    sends.push(args[args.indexOf('--body') + 1])
    await onSend()
    return JSON.stringify({ ok: true, result: {} })
  }
  const result = verb === 'bot list' ? { bots: [{ name: 'Dev', paused: false }] } : { chats: [] }
  return JSON.stringify({ ok: true, result })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-plan-review-'))
  previous = [process.env[DATA_DIR_ENV], process.env[RELATIONS_ENV]]
  process.env[DATA_DIR_ENV] = dir
  process.env[RELATIONS_ENV] = join(dir, 'relations.json')
  sends = []
  onSend = () => {}
  await writeSince(SINCE)
  store = createTaskFileStore({ dataDir: dir })
  const input = validateInput({ title: '父' })
  if (!input.ok) {
    throw new Error(input.message)
  }
  let task = createTask(input.value, { id: 't', seq: 1, now: '2026-12-20T00:00:00.000Z' })
  for (const id of ['s1', 's2']) {
    const added = addSubtask(task, { title: id }, { id, now: '2026-12-20T00:00:00.000Z', by: 'x' })
    task = added.ok ? added.task : task
  }
  await store.transact((d) => ({
    data: { ...d, nextSeq: 2, tasks: [{ ...task, assignee: 'Dev' }] },
    result: null
  }))
  main.setWorkerDeps({ pluginDir: PLUGIN_DIR, runOrca })
})
afterEach(async () => {
  main.setWorkerDeps(null)
  await worker?.deactivate()
  worker = undefined
  for (const [index, name] of [DATA_DIR_ENV, RELATIONS_ENV].entries()) {
    if (previous[index] === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = previous[index]
    }
  }
  await rm(dir, { recursive: true, force: true })
})

const writeSince = (since: string): Promise<void> =>
  writeFile(join(dir, 'plan-review.json'), JSON.stringify({ schemaVersion: 1, since }))

type Ran = { code: number; stdout: string; stderr: string }

const cli = (args: string[], env: Record<string, string> = {}): Promise<Ran> =>
  new Promise((resolve) => {
    execFile(
      'node',
      [join(PLUGIN_DIR, 'bin', 'task.mjs'), ...args],
      { env: { ...process.env, ORCA_TASK_BY: undefined, ...env } },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          stderr
        })
    )
  })

async function ok(...args: string[]): Promise<string> {
  const ran = await cli(args)
  assert.equal(ran.code, 0, ran.stderr)
  return ran.stdout
}

const raw = (): Promise<string> => readFile(join(dir, 'tasks.json'), 'utf8')

async function refused(args: string[], text: string, env?: Record<string, string>): Promise<void> {
  const before = await raw()
  const ran = await cli(args, env)
  assert.ok(ran.code !== 0 && ran.stderr.includes(text), `${args.join(' ')}：${ran.stderr}`)
  assert.equal(await raw(), before)
}

async function subOf(id: string = 's1'): Promise<SubTask> {
  return (await store.read()).tasks[0].subtasks!.find((s) => s.id === id)!
}

const reviewNow = async (): Promise<PlanReview | undefined> => (await subOf()).planReview

async function editSub(change: (sub: SubTask) => Partial<SubTask>, id = 's1'): Promise<void> {
  await store.transact((d) => ({
    data: {
      ...d,
      tasks: d.tasks.map((t) => ({
        ...t,
        subtasks: t.subtasks!.map((s) => (s.id === id ? { ...s, ...change(s) } : s))
      }))
    },
    result: null
  }))
}

const file = async (name: string, content: string): Promise<string> => {
  const path = join(dir, name)
  await writeFile(path, content)
  return path
}

async function propose(): Promise<string[]> {
  const paths = [await file('spec.md', '# 方案'), await file('page.html', '<p>')]
  await ok('plan', 'T-1.1', '--file', ...paths)
  await ok('plan', 'T-1.1', '--submit', '--by', 'Dev')
  return paths
}

async function mount(): Promise<TestWorker> {
  worker ??= await mountWorker(main, { host: mockHost() })
  return worker
}

const ids = { taskId: 't', subId: 's1' }

async function planList(): Promise<SubPlanList> {
  return (await (await mount()).request('subtasks.plan', ids)).plan!
}

const version = async (): Promise<string> => (await planList()).version
const approve = async (seen: string) =>
  (await mount()).request('subtasks.approvePlan', { ...ids, version: seen })
const reject = async (seen: string, reason = '要改') =>
  (await mount()).request('subtasks.rejectPlan', { ...ids, version: seen, reason })

async function until(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('等待超时')
}

const noticeState = async (): Promise<string | undefined> =>
  (await reviewNow())?.approved?.notice.state

const codeOf = async (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'ok',
    (error: { code?: string }) => error.code ?? 'none'
  )

function hold(): { wait: Promise<void>; release: () => void } {
  let release = (): void => {}
  const wait = new Promise<void>((resolve) => (release = resolve))
  return { wait, release }
}

test('没确认时进开发和交付被拒绝、数据一字不变；状态没变照旧提示无需更新，阶段没变也拒绝', async () => {
  await refused(['progress', 'T-1.1', '--stage', 'dev', '--note', 'x'], '还没有登记方案')
  await refused(['status', 'T-1.1', 'done'], '不能改为「已完成」')
  await refused(['status', 'T-1', 'review'], '这些子任务的方案还没经主人确认：T-1.1、T-1.2')
  await editSub(() => ({ status: 'review', stage: 'dev' }))
  assert.ok((await ok('status', 'T-1.1', 'review')).includes('无需更新'))
  // 启用时间在创建之后才看操作记录；这条是启用后建的，阶段已是 dev 也照样拒绝。
  await refused(['progress', 'T-1.1', '--stage', 'dev', '--note', 'x'], '不能进入「开发」')
  await ok('progress', 'T-1.1', '--note', '只报进展')
})

test('老任务按启用那一刻的阶段和状态判断，启用后又报过方案阶段的不算', () => {
  const base = { createdAt: '2026-12-01T00:00:00.000Z', stage: 'plan', status: 'doing' }
  const at = '2026-12-11T00:00:00.000Z'
  const sub = (activity: object[], extra: object = {}): SubTask =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 只造判断用到的字段
    ({ ...base, ...extra, activity }) as SubTask
  const move = (action: string, from: string, to: string, extra: object = {}) => ({
    at,
    action,
    from,
    to,
    ...extra
  })
  const state = (value: SubTask): string => planStateOf(value, SINCE)
  assert.equal(state(sub([], { stage: 'dev' })), 'legacy')
  assert.equal(state(sub([move('progress', 'plan', 'dev')], { stage: 'dev' })), 'unsubmitted')
  assert.equal(state(sub([move('status', 'done', 'doing')])), 'legacy')
  assert.equal(state(sub([move('progress', 'dev', 'plan')])), 'unsubmitted')
  const own = move('progress', 'plan', 'plan', { review: { kind: 'submit' } })
  assert.equal(state(sub([own], { status: 'review' })), 'legacy')
  assert.equal(planStateOf(sub([], { stage: 'dev' }), null), 'unsubmitted')
})

test('装新版前就没有子任务的父任务不受限；子任务全部取消或启用时间读不到时受限', async () => {
  const NONE = '还没有子任务'
  await store.transact((d) => ({
    data: {
      ...d,
      tasks: [{ ...d.tasks[0], createdAt: '2026-12-01T00:00:00.000Z', subtasks: [] }]
    },
    result: null
  }))
  await writeFile(join(dir, 'plan-review.json'), '{ 坏了')
  await refused(['status', 'T-1', 'review'], NONE)
  await writeSince(SINCE)
  await ok('status', 'T-1', 'review')
  await ok('status', 'T-1', 'doing')
  await ok('add', 'T-1', '--title', 'a')
  await ok('status', 'T-1.3', 'cancelled')
  await refused(['status', 'T-1', 'review'], NONE)
})

test('回写人冒充主人的各种写法对所有命令都拒绝，--help 不受影响', async () => {
  for (const name of ['主人', ' 主\u200b人 ', '主 \u3000人', '主\u2F08', '主人\uFE0F']) {
    assert.ok(isOwnerName(name), JSON.stringify(name))
  }
  assert.ok(!isOwnerName('主人的助手'))
  const env = { ORCA_TASK_BY: '主人' }
  for (const args of [
    ['show', 'T-1'],
    ['delete', 'T-1'],
    ['link', 'T-1.1', '--dispatch', 'ctx_a']
  ]) {
    await refused(args, '回写人不能填「主人」', env)
  }
  assert.equal((await cli(['--help'], env)).code, 0)
  await ok('progress', 'T-1.1', '--note', 'x', '--by', 'Dev')
  assert.equal((await cli(['progress', 'T-1.1', '--note', 'x', '--by', '主人'])).code, 2)
})

test('待确认时移除到不够条件回到未提交，上次打回仍保留；移除后原样登记回来算没变', async () => {
  const [spec, page] = await propose()
  await reject(await version())
  await ok('plan', 'T-1.1', '--remove', '--file', spec)
  await ok('plan', 'T-1.1', '--file', spec)
  await ok('plan', 'T-1.1', '--submit')
  const listed = await planList()
  assert.deepEqual(
    listed.files.map((f) => f.change),
    ['same', 'same']
  )
  assert.deepEqual(listed.removed, [])
  const out = await ok('plan', 'T-1.1', '--remove', '--file', page)
  assert.ok(out.includes('还没有提交'), out)
  const review = await reviewNow()
  assert.equal(review?.state, 'withdrawn')
  assert.equal(review?.rejected?.reason, '要改')
  assert.equal(planStateOf(await subOf(), SINCE), 'unsubmitted')
})

test('看过之后提交、登记、移除任何一种发生，确认和打回都报 stale', async () => {
  const [spec] = await propose()
  const extra = await file('more.md', '补充')
  for (const change of [
    ['--submit'],
    ['--file', spec],
    ['--file', extra],
    ['--remove', '--file', extra]
  ]) {
    const seen = await version()
    await ok('plan', 'T-1.1', ...change)
    assert.equal(await codeOf(approve(seen)), 'stale', change.join(' '))
    assert.equal(await codeOf(reject(seen)), 'stale', change.join(' '))
  }
  assert.equal(sends.length, 0)
})

test('确认立即返回；正在通知时再点报 busy，超过 2 分钟可重新通知，迟到的旧结果不覆盖新的', async () => {
  await propose()
  const gate = hold()
  onSend = () => gate.wait
  await approve(await version())
  assert.equal(await noticeState(), 'sending')
  await until(() => sends.length === 1)
  const again = async () => (await mount()).request('subtasks.notifyPlan', ids)
  assert.equal(await codeOf(again()), 'busy')
  const stuck = new Date(Date.now() - 3 * 60_000).toISOString()
  await editSub((s) => ({
    planReview: {
      ...s.planReview!,
      approved: { at: stuck, notice: { state: 'sending', at: stuck, bot: 'Dev' } }
    }
  }))
  onSend = () => {
    throw commandFailed('connection lost')
  }
  await again()
  await until(async () => (await noticeState()) === 'unsure')
  gate.release()
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(await noticeState(), 'unsure')
})

test('发送 2 分钟没答复按不确定处理，迟到的已发出再更正；停用时不留定时器', async () => {
  await propose()
  const real = globalThis.setTimeout
  let fire: (() => void) | undefined
  const gate = hold()
  onSend = () => gate.wait
  const seen = await version()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 测试里只用到 (回调, 毫秒) 这一种调用
  globalThis.setTimeout = ((run: () => void, ms?: number) => {
    if (ms === SEND_TIMEOUT_MS) {
      fire = run
      return real(() => {}, 0)
    }
    return real(run, ms)
  }) as typeof setTimeout
  try {
    await approve(seen)
    await until(() => sends.length === 1)
    fire!()
    await until(async () => (await noticeState()) === 'unsure')
    gate.release()
    await until(async () => (await noticeState()) === 'sent')
  } finally {
    globalThis.setTimeout = real
  }
})

test('打回发送期间确认和再次打回都报 busy；期间重新提交的不会被记成已打回，但意见留下', async () => {
  await propose()
  const gate = hold()
  onSend = () => gate.wait
  const seen = await version()
  const first = reject(seen, '旧稿的意见')
  await until(() => sends.length === 1)
  assert.equal(await codeOf(approve(seen)), 'busy')
  assert.equal(await codeOf(reject(seen)), 'busy')
  await ok('plan', 'T-1.1', '--submit', '--note', '改好了')
  gate.release()
  await first
  const review = await reviewNow()
  assert.equal(review?.state, 'submitted')
  assert.equal(review?.rejected?.reason, '旧稿的意见')
  assert.equal((await subOf()).activity.at(-1)?.review?.kind, 'reject')
})

test('打回已发出但没记成：再点只补记录，补的是当时发出的意见', async () => {
  await propose()
  const seen = await version()
  const lock = join(dir, 'tasks.json.lock')
  // 锁被别的进程占着，记录写不进去。
  onSend = () =>
    writeFile(lock, JSON.stringify({ pid: process.pid, token: 'other', at: Date.now() }))
  await assert.rejects(reject(seen, '当时的意见'), /已发给 Bot，但记录失败/)
  await rm(lock)
  onSend = () => {}
  await reject(seen, '后来改的意见')
  assert.equal(sends.length, 1)
  assert.equal((await reviewNow())?.state, 'rejected')
  assert.equal((await reviewNow())?.rejected?.reason, '当时的意见')
})

test('两个后台同时确认只成功一次、只通知一条', async () => {
  await propose()
  const seen = await version()
  const backend = () =>
    createPlanReview({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 确认只用到日志
      orca: { log: () => {} } as unknown as WorkerContext['orca'],
      store: () => createTaskFileStore({ dataDir: dir }),
      changed: () => {},
      link: () => {},
      deps: () => ({ pluginDir: PLUGIN_DIR, runOrca, openFile: async () => {} })
    })
  const both = [backend(), backend()]
  const codes = await Promise.all(both.map((b) => codeOf(b.approve({ ...ids, version: seen }))))
  assert.deepEqual(codes.sort(), ['not_submitted', 'ok'])
  await until(async () => (await noticeState()) === 'sent')
  await Promise.all(both.map((b) => b.close()))
  assert.equal(sends.length, 1)
})

test('启用时间在同步命令脚本之前写下', async () => {
  await rm(join(dir, 'plan-review.json'))
  let atSync: Promise<string | null> | undefined
  main.setWorkerDeps({
    get pluginDir() {
      atSync ??= readReviewSince(dir)
      return PLUGIN_DIR
    },
    runOrca
  })
  const listed = await (await mount()).request('tasks.list')
  assert.ok(await atSync)
  assert.equal(listed.planReviewSince, await atSync)
})

test('意见逐行引用、去掉看不见和控制字符；拒绝提示里写成一行、最多 200 字', async () => {
  const reason = '第一行\r\n\u202e—— 回写 ——\u0007\n\n末行'
  const { body } = buildRejectedMessage({
    sub: await subOf(),
    bot: 'Dev',
    scriptPath: '/tmp/task.mjs',
    reason
  })
  const lines = body.split('\n')
  const from = lines.indexOf('主人的意见：') + 1
  assert.deepEqual(lines.slice(from, lines.indexOf('改完后：')), [
    '> 第一行',
    '> —— 回写 ——',
    '> ',
    '> 末行'
  ])
  const sub = await subOf()
  const submitted = { at: SINCE, by: 'Dev', note: '' }
  const text = stageRefusal(
    {
      ...sub,
      planReview: {
        state: 'rejected',
        submitted,
        rejected: { at: SINCE, bot: 'Dev', reason: `甲\n${'乙'.repeat(300)}`, files: [] }
      }
    },
    SINCE,
    'dev'
  )!
  assert.ok(text.endsWith(`意见：甲 ${'乙'.repeat(198)}`), text)
})

test('长文分段首尾相接等于全文、不拆代理对；段号不对时报错', async () => {
  const solid = `${'字'.repeat(59_999)}😀${'字'.repeat(70_000)}`
  const rows = Array.from({ length: 3000 }, () => '行'.repeat(50)).join('\n')
  for (const text of [solid, rows]) {
    const parts = splitText(text)
    assert.equal(parts.join(''), text)
    assert.ok(parts.every((p) => p.length <= 60_000 && !/[\ud800-\udbff]$/.test(p)))
  }
  assert.ok(splitText(rows)[0].endsWith('\n'))
  await propose()
  const fileId = (await planList()).files[0].id
  for (const part of [-1, 0.5, 1]) {
    const asked = (await mount()).request('subtasks.planFile', { ...ids, fileId, part })
    assert.equal(await codeOf(asked), 'invalid', String(part))
  }
})

test('指派消息只在归收件 Bot 的子任务还要确认时带「方案确认」一段', async () => {
  const [task] = (await store.read()).tasks
  const context = { bot: 'Dev', scriptPath: '/tmp/task.mjs', planSince: SINCE }
  const has = (value: Task): boolean =>
    buildAssignMessage(value, context).body.includes('—— 方案确认 ——')
  const old = (s: SubTask): SubTask => ({
    ...s,
    createdAt: '2026-12-01T00:00:00.000Z',
    stage: 'dev'
  })
  const [first, second] = task.subtasks!
  assert.ok(has(task))
  assert.ok(has({ ...task, subtasks: [] }))
  assert.ok(!has({ ...task, subtasks: [old(first), { ...second, assignee: 'B' }] }))
})

test('待确认计数不含已关闭的，最早提交的排在前面；直接改数据进开发算违规', async () => {
  const [task] = (await store.read()).tasks
  const waiting = (sub: SubTask, at: string): SubTask => ({
    ...sub,
    planReview: { state: 'submitted', submitted: { at, by: 'Dev', note: '' } }
  })
  const [first, second] = task.subtasks!
  const subtasks = [
    waiting(first, '2026-12-22T00:00:00.000Z'),
    waiting(second, '2026-12-21T00:00:00.000Z')
  ]
  assert.deepEqual(
    pendingReviews([{ ...task, subtasks }], SINCE).map((p) => p.subId),
    ['s2', 's1']
  )
  assert.deepEqual(pendingReviews([{ ...task, status: 'done', subtasks }], SINCE), [])
  assert.ok(isViolation({ ...first, stage: 'test' }, SINCE))
  assert.ok(!isViolation({ ...first, stage: 'plan' }, SINCE))
})

test('planReview 内容不对时只当未提交，数据照常读写，重新提交后恢复', async () => {
  await ok('plan', 'T-1.1', '--file', await file('spec.md', '正文'))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 故意写入坏内容
  await editSub(() => ({ planReview: { state: 'approved' } as PlanReview }))
  assert.equal(planStateOf(await subOf(), SINCE), 'unsubmitted')
  await refused(['progress', 'T-1.1', '--stage', 'dev', '--note', 'x'], '还没有提交确认')
  await ok('plan', 'T-1.1', '--submit', '--no-prototype', '没有界面')
  assert.equal((await reviewNow())?.state, 'submitted')
})

test('待确认时移除无关文件，后来补过原型、当初写过没有原型原因的仍是待确认', async () => {
  const extra = await file('extra.md', '附录')
  await ok('plan', 'T-1.1', '--file', await file('spec.md', '正文'), extra)
  await ok('plan', 'T-1.1', '--submit', '--no-prototype', '无界面')
  await ok('plan', 'T-1.1', '--file', await file('page.html', '<p>'))
  await ok('plan', 'T-1.1', '--remove', '--file', extra)
  assert.equal((await reviewNow())?.state, 'submitted')
})

test('同时记启用时间拿到同一个值，之后读出来也是它', async () => {
  await rm(join(dir, 'plan-review.json'))
  const got = await Promise.all([1, 2, 3].map(() => ensureReviewSince(dir)))
  assert.deepEqual(new Set(got), new Set([await readReviewSince(dir)]))
})

test('父任务已取消或已完成时，确认和打回都报 closed，不发消息', async () => {
  await propose()
  const seen = await version()
  for (const status of ['cancelled', 'done'] as const) {
    await store.transact((d) => ({
      data: { ...d, tasks: d.tasks.map((t) => ({ ...t, status })) },
      result: null
    }))
    assert.equal(await codeOf(approve(seen)), 'closed', status)
    assert.equal(await codeOf(reject(seen)), 'closed', status)
  }
  assert.equal(sends.length, 0)
})
