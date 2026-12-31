// 发版：命令分流、worker 请求、规则与指派消息。命令真实起进程，数据目录一律是临时目录。
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, assert, beforeEach, mountWorker, test, type TestWorker } from 'orca/testing'
import { buildAssignMessage, buildSubtaskMessage } from '../domain/assign-message'
import { addSubtask } from '../domain/subtask-rules'
import { countDue, filterTasks } from '../domain/task-rules'
import * as main from '../worker'
import { errorCode } from '../type-guards'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'
import { writeFutureReviewSince } from './task-cli-gate.fixture'
import { registrationOf, writeFakeRun } from './task-cli-gate.fixture'

const PLUGIN_DIR = dirname(dirname(import.meta.dirname))
const SCRIPT = join(PLUGIN_DIR, 'bin', 'task.mjs')
const OLD_SCRIPT = join(import.meta.dirname, 'task-0.3.0.fixture.mjs')

let dir = ''
let store: TaskFileStore
let worker: TestWorker | undefined
let previous: string | undefined

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-release-'))
  previous = process.env[DATA_DIR_ENV]
  process.env[DATA_DIR_ENV] = dir
  store = createTaskFileStore({ dataDir: dir })
  await writeFutureReviewSince(dir)
  main.setWorkerDeps({
    pluginDir: PLUGIN_DIR,
    runOrca: async (args) => {
      throw new Error(`不该执行的 orca 命令：${args.join(' ')}`)
    }
  })
  worker = await mountWorker(main)
})
afterEach(async () => {
  main.setWorkerDeps(null)
  await worker?.deactivate()
  if (previous === undefined) {
    delete process.env[DATA_DIR_ENV]
  } else {
    process.env[DATA_DIR_ENV] = previous
  }
  await rm(dir, { recursive: true, force: true })
})

function w(): TestWorker {
  if (!worker) {
    throw new Error('worker not mounted')
  }
  return worker
}

type Ran = { code: number; stdout: string; stderr: string }

function run(script: string, args: string[]): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      'node',
      [script, ...args],
      { timeout: 30_000, env: { ...process.env, CLAUDE_CODE_SESSION_ID: undefined } },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          stderr
        })
    )
  })
}
const cli = (...args: string[]): Promise<Ran> => run(SCRIPT, args)
const raw = (): Promise<string> => readFile(store.filePath, 'utf8')
const first = async () => (await store.read()).tasks[0]

const create = (needsRelease?: boolean, status: 'todo' | 'review' | 'release' = 'review') =>
  w().request('tasks.create', {
    title: '订单导出',
    status,
    dueDate: '2026-01-01',
    ...(needsRelease === undefined ? {} : { needsRelease })
  })

/** 给任务登记用例并造一份通过的面板执行记录。 */
async function passCases(id: string): Promise<void> {
  await store.transact((d) => ({
    data: { ...d, tasks: d.tasks.map((t) => ({ ...t, acceptance: registrationOf() })) },
    result: null
  }))
  await writeFakeRun(dir, { taskId: id, itemId: id })
}

async function expectRefused(args: string[], message: string): Promise<void> {
  const before = await raw()
  const ran = await cli('status', ...args)
  assert.deepEqual([ran.code, ran.stdout, ran.stderr], [1, '', `失败：${message}\n`])
  assert.equal(await raw(), before)
}

async function expectChanged(args: string[], change: string): Promise<void> {
  const ran = await cli('status', ...args)
  assert.equal(ran.code, 0, ran.stderr)
  assert.ok(ran.stdout.includes(change), ran.stdout)
}

const NEED_RELEASE =
  'T-1 需要发版，不能直接改为「已完成」。用例全部通过后请改为 release（待发布），主人发版并登记后才算完成'
const WAITING = 'T-1 正在「待发布」，请等主人发版后在面板点「发版」'
const NO_RELEASE = 'T-1 不需要发版，用例全部通过后请直接改为 done（已完成）'
const SUB_RELEASE = '子任务没有「待发布」，用例全部通过后请改为 done（已完成）'

test('需要发版：done 提示改用 release，release 通过检查后进待发布，之后 done 提示等主人', async () => {
  const task = await create(true)
  await expectRefused(['T-1', 'done'], NEED_RELEASE)
  await expectRefused(
    ['T-1', 'release'],
    'T-1 不能改为「待发布」：还没有登记验收用例。请先登记，再请主人在面板点「开始验收」；不需要用例的，由主人在面板手动修改'
  )
  await passCases(task.id)
  await expectChanged(['T-1', 'release'], '待验收 → 待发布')
  const after = await first()
  const log = after.activity.at(-1)
  assert.deepEqual([after.status, log?.from, log?.to], ['release', 'review', 'release'])
  await expectRefused(['T-1', 'done'], WAITING)
  const same = await cli('status', 'T-1', 'release')
  assert.ok(same.code === 0 && same.stdout.includes('无需更新'), same.stdout + same.stderr)
})

test('拒绝顺序：发版 → 子任务没完成 → 用例；子任务没有待发布，但可 done', async () => {
  const task = await create(true)
  await w().request('subtasks.create', { taskId: task.id, title: 's' })
  // 当作装方案确认之前就在开发的老子任务。
  await store.transact((d) => ({
    data: {
      ...d,
      tasks: d.tasks.map((t) => ({
        ...t,
        subtasks: t.subtasks?.map((s) => ({ ...s, stage: 'dev' as const }))
      }))
    },
    result: null
  }))
  await expectRefused(['T-1', 'done'], NEED_RELEASE)
  await expectRefused(['T-1', 'release'], 'T-1 不能改为「待发布」：还有子任务没完成：T-1.1')
  await expectRefused(['T-1.1', 'release'], SUB_RELEASE)
  await passCases(task.id)
  await expectChanged(['T-1.1', 'done'], '→ 已完成')
  await expectChanged(['T-1', 'release'], '→ 待发布')
})

test('不需要发版（含旧任务）：release 拒绝；主人改成不需要后 done 走用例检查', async () => {
  const task = await create()
  await expectRefused(['T-1', 'release'], NO_RELEASE)
  await w().request('tasks.update', {
    id: task.id,
    patch: { needsRelease: true, status: 'release' }
  })
  await w().request('tasks.update', { id: task.id, patch: { needsRelease: false } })
  assert.equal((await first()).status, 'release')
  const refused = await cli('status', 'T-1', 'done')
  assert.ok(refused.stderr.startsWith('失败：T-1 不能改为「已完成」：还没有登记'), refused.stderr)
  await passCases(task.id)
  await expectChanged(['T-1', 'done'], '待发布 → 已完成')
})

test('show 显示是否需要发版；命令不能修改它', async () => {
  await create(true)
  assert.ok((await cli('show', 'T-1')).stdout.includes('是否需要发版：需要'))
  assert.equal((await cli('status', 'T-1', 'doing', '--needs-release')).code, 2)
  await create()
  assert.ok((await cli('show', 'T-2')).stdout.includes('是否需要发版：不需要'))
})

test('tasks.release：记一条主人的「已登记发版」；重复提交与其他状态拒绝，记录不变', async () => {
  // 没有登记用例、子任务没完成也能登记：只看状态。
  const task = await create(true)
  await w().request('subtasks.create', { taskId: task.id, title: 's' })
  await w().request('tasks.setStatus', { id: task.id, status: 'release' })
  const done = await w().request('tasks.release', { id: task.id })
  const log = done.activity.at(-1)
  assert.deepEqual(
    [done.status, done.activity.length, log?.by, log?.action, log?.from, log?.to, log?.note],
    ['done', 2, '主人', 'status', 'release', 'done', '已登记发版']
  )
  const before = await raw()
  await assert.rejects(
    w().request('tasks.release', { id: task.id }),
    (e: unknown) => errorCode(e) === 'invalid'
  )
  await assert.rejects(
    w().request('tasks.release', { id: 'nope' }),
    (e: unknown) => errorCode(e) === 'not_found'
  )
  assert.equal(await raw(), before)
  assert.deepEqual(w().host.callsOf('bots.handoff'), [])
})

test('needsRelease：只改状态或标题时保持原值；旧任务不凭空多出；非布尔 invalid', async () => {
  const task = await create(true, 'todo')
  await w().request('tasks.setStatus', { id: task.id, status: 'doing' })
  await w().request('tasks.update', { id: task.id, patch: { title: '新标题' } })
  assert.equal((await first()).needsRelease, true)
  const old = await create()
  await w().request('tasks.update', { id: old.id, patch: { title: '改' } })
  await w().request('tasks.setStatus', { id: old.id, status: 'release' })
  const stored = (await store.read()).tasks[1]
  assert.deepEqual([stored.status, 'needsRelease' in stored], ['release', false])

  const before = await raw()
  for (const needsRelease of ['yes', null, 1]) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: deliberately bypasses the types.
    const bad = needsRelease as never
    await assert.rejects(
      w().request('tasks.update', { id: task.id, patch: { needsRelease: bad } }),
      (e: unknown) => errorCode(e) === 'invalid'
    )
    await assert.rejects(
      w().request('tasks.create', { title: 'x', needsRelease: bad }),
      (e: unknown) => errorCode(e) === 'invalid'
    )
  }
  assert.equal(await raw(), before)
})

test('needsRelease 类型不对按损坏处理；子任务状态 release 不算损坏但请求不接受', async () => {
  const task = await create(true)
  const withSub = await w().request('subtasks.create', { taskId: task.id, title: 's' })
  const subId = withSub.subtasks?.[0].id ?? ''
  await assert.rejects(
    w().request('subtasks.update', { taskId: task.id, subId, patch: { status: 'release' } }),
    (e: unknown) => errorCode(e) === 'invalid'
  )
  const data = JSON.parse(await raw())
  data.tasks[0].subtasks[0].status = 'release'
  await writeFile(store.filePath, JSON.stringify(data), 'utf8')
  await w().request('subtasks.update', { taskId: task.id, subId, patch: { title: '改名' } })
  assert.equal((await first()).subtasks?.[0].status, 'release')
  assert.equal((await cli('show', 'T-1')).code, 0)

  data.tasks[0].needsRelease = 'yes'
  const text = JSON.stringify(data)
  await writeFile(store.filePath, text, 'utf8')
  await assert.rejects(store.read())
  assert.equal((await cli('status', 'T-1', 'doing')).code, 1)
  assert.equal(await raw(), text)
})

test('旧命令：没有待发布任务时改状态后 needsRelease 仍在；有待发布任务时拒绝且不改文件', async () => {
  await create(true)
  assert.equal((await run(OLD_SCRIPT, [store.filePath, 'T-1', 'doing'])).code, 0)
  assert.deepEqual([(await first()).status, (await first()).needsRelease], ['doing', true])
  await create(true, 'release')
  const before = await raw()
  assert.ok((await run(OLD_SCRIPT, [store.filePath, 'T-1', 'review'])).code !== 0)
  assert.equal(await raw(), before)
})

test('待发布算未完成：出现在未完成筛选、计逾期、能加子任务', async () => {
  const task = await create(true, 'release')
  const { tasks } = await store.read()
  const filter = { priority: 'all' as const, keyword: '' }
  assert.equal(filterTasks(tasks, { ...filter, status: 'open' }).length, 1)
  assert.equal(filterTasks(tasks, { ...filter, status: 'release' }).length, 1)
  assert.equal(countDue(tasks, '2026-12-23').overdue, 1)
  assert.ok(addSubtask(task, { title: 's' }, { id: 's', now: '', by: '主人' }).ok)
  assert.equal((await cli('add', 'T-1', '--title', 's')).code, 0)
})

test('指派消息：需要发版的父任务给 release，子任务仍给 done', async () => {
  const task = await create(true)
  const withSub = await w().request('subtasks.create', { taskId: task.id, title: 's' })
  const context = { bot: 'A', scriptPath: '/tmp/task.mjs' }
  const body = buildAssignMessage(withSub, context).body
  for (const part of ['是否需要发版：需要', 'status T-1 release', '点「发版」登记']) {
    assert.ok(body.includes(part), body)
  }
  assert.ok(!body.includes('status T-1 done'), body)
  const sub = withSub.subtasks?.[0]
  assert.ok(sub)
  if (sub) {
    const text = buildSubtaskMessage(withSub, sub, context).body
    assert.ok(text.includes('status T-1.1 done') && !text.includes('status T-1.1 release'), text)
    assert.ok(text.includes('父任务是否需要发版：需要'), text)
  }
  const plain = buildAssignMessage(await create(), context).body
  assert.ok(plain.includes('是否需要发版：不需要') && plain.includes('status T-2 done'), plain)
  assert.ok(!plain.includes('status T-2 release'), plain)
})

const addRefused = async (taskId: string, message: string): Promise<void> => {
  const before = await raw()
  const ran = await cli('add', 'T-1', '--title', 'x')
  assert.deepEqual([ran.code, ran.stderr], [1, `失败：${message}\n`])
  await assert.rejects(
    w().request('subtasks.create', { taskId, title: 'x' }),
    (error: unknown) =>
      errorCode(error) === 'closed' && error instanceof Error && error.message === message
  )
  assert.equal(await raw(), before)
}

test('已发布、已取消的任务不能建子任务，改掉「需要发版」绕不过，数据不变', async () => {
  const task = await create(true, 'release')
  await w().request('tasks.release', { id: task.id })
  const RELEASED = '任务已发布，不能再建子任务，请新建任务'
  await addRefused(task.id, RELEASED)
  await w().request('tasks.update', { id: task.id, patch: { needsRelease: false } })
  await addRefused(task.id, RELEASED)
  await w().request('tasks.setStatus', { id: task.id, status: 'cancelled' })
  await addRefused(task.id, '任务已取消，请先改回进行中')
})

test('待发布、已完成未发布建子任务：命令与面板都在同一次写入里改回进行中并记一条', async () => {
  const task = await create(true, 'release')
  const added = await cli('add', 'T-1', '--title', 'a', '--by', 'Bot')
  assert.equal(added.code, 0, added.stderr)
  assert.ok(added.stdout.includes('T-1 已由「待发布」自动改为「进行中」'), added.stdout)
  // 父任务状态没变时不写这一行。
  assert.ok(!(await cli('add', 'T-1', '--title', 'c')).stdout.includes('自动改为'))
  const entry = (from: string, key: string, by: string) => [
    by,
    from,
    'doing',
    `新建子任务 ${key}，自动改为进行中`
  ]
  const last = async () => {
    const { by, from, to, note } = (await first()).activity.at(-1)!
    return [by, from, to, note]
  }
  assert.deepEqual(await last(), entry('release', 'T-1.1', 'Bot'))
  await w().request('tasks.update', {
    id: task.id,
    patch: { needsRelease: false, status: 'done' }
  })
  await w().request('subtasks.create', { taskId: task.id, title: 'b' })
  assert.deepEqual(await last(), entry('done', 'T-1.3', '主人'))
  assert.equal((await first()).status, 'doing')
})

test('打开派发：编号不对不交给 Orca', async () => {
  for (const dispatchId of ['', 'ctx_a;ls', 'ctx_a\n', `ctx_${'a'.repeat(101)}`]) {
    await assert.rejects(
      w().request('dispatches.open', { dispatchId, title: 't' }),
      (error: unknown) => errorCode(error) === 'invalid'
    )
  }
  assert.deepEqual(w().host.callsOf('orchestration.openWorker'), [])
})
