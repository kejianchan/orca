// 派发关联、自动关联与方案登记：真实起命令进程，再经 worker 读回。目录与记录文件一律是临时的。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, assert, beforeEach, mountWorker, test, type TestWorker } from 'orca/testing'
import { addSubtask } from '../domain/subtask-rules'
import { createTask, validateInput } from '../domain/task-rules'
import type { SubTask, Task } from '../domain/task-model'
import { RELATIONS_ENV } from '../integration/dispatch-reader'
import { errorCode } from '../type-guards'
import * as main from '../worker'
import { registrationOf } from './task-cli-gate.fixture'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'

const PLUGIN_DIR = dirname(dirname(import.meta.dirname))
const SCRIPT = join(PLUGIN_DIR, 'bin', 'task.mjs')
const SESSION_ENV = 'CLAUDE_CODE_SESSION_ID'

let dir = ''
let store: TaskFileStore
let worker: TestWorker | undefined
let saved: Record<string, string | undefined> = {}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-subcli-'))
  saved = { [DATA_DIR_ENV]: process.env[DATA_DIR_ENV], [RELATIONS_ENV]: process.env[RELATIONS_ENV] }
  process.env[DATA_DIR_ENV] = dir
  process.env[RELATIONS_ENV] = join(dir, 'session-relations.json')
  store = createTaskFileStore({ dataDir: dir })
  const input = validateInput({ title: '父' })
  if (!input.ok) {
    throw new Error(input.message)
  }
  let task = createTask(input.value, { id: 't', seq: 1, now: '' })
  for (const id of ['s1', 's2', 's3']) {
    const added = addSubtask(task, { title: id }, { id, now: '', by: '主人' })
    task = added.ok ? added.task : task
  }
  await store.transact((d) => ({ data: { ...d, nextSeq: 2, tasks: [task] }, result: null }))
  main.setWorkerDeps({
    pluginDir: PLUGIN_DIR,
    runOrca: async () => JSON.stringify({ ok: true, result: { state: 'ready' } })
  })
  worker = await mountWorker(main)
})
afterEach(async () => {
  main.setWorkerDeps(null)
  await worker?.deactivate()
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = value
    }
  }
  await rm(dir, { recursive: true, force: true })
})

type Ran = { code: number; stdout: string; stderr: string }

function cli(args: string[], env: Record<string, string | undefined> = {}): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      'node',
      [SCRIPT, ...args],
      { timeout: 30_000, env: { ...process.env, [SESSION_ENV]: undefined, ...env } },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          stderr
        })
    )
  })
}

function w(): TestWorker {
  if (!worker) {
    throw new Error('worker not mounted')
  }
  return worker
}

async function subtasks(): Promise<SubTask[]> {
  return (await store.read()).tasks[0].subtasks ?? []
}
const dispatchesOf = async (): Promise<string[][]> => (await subtasks()).map((s) => s.dispatches)
const raw = (): Promise<string> => readFile(store.filePath, 'utf8')
const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

async function writeRelations(rows: [string, number, string][]): Promise<void> {
  const relations = rows.map(([dispatchId, recordedAt, sessionId]) => ({
    dispatchId,
    recordedAt,
    child: { agent: 'claude', sessionId }
  }))
  await writeFile(join(dir, 'session-relations.json'), JSON.stringify({ relations }), 'utf8')
}

test('link：一条派发关联多个子任务，重复不改数据，--remove 只取消目标', async () => {
  for (const key of ['T-1.1', 'T-1.2', 'T-1.3']) {
    assert.equal((await cli(['link', key, '--dispatch', 'ctx_a'])).code, 0)
  }
  assert.deepEqual(await dispatchesOf(), [['ctx_a'], ['ctx_a'], ['ctx_a']])
  const before = await raw()
  await cli(['link', 'T-1.2', '--dispatch', 'ctx_a'])
  assert.equal(await raw(), before)
  await cli(['link', 'T-1.1', '--dispatch', 'ctx_a', '--remove'])
  assert.deepEqual(await dispatchesOf(), [[], ['ctx_a'], ['ctx_a']])

  await w().request('subtasks.link', { taskId: 't', dispatchId: 'ctx_a', subId: 's1' })
  assert.deepEqual(await dispatchesOf(), [['ctx_a'], ['ctx_a'], ['ctx_a']])
  await w().request('subtasks.link', { taskId: 't', dispatchId: 'ctx_a', subId: null })
  assert.deepEqual(await dispatchesOf(), [[], [], []])
})

test('tasks.progress：续派出现在上一条关联的每个子任务下，不算未归类', async () => {
  await cli(['link', 'T-1.1', '--dispatch', 'ctx_a'])
  await cli(['link', 'T-1.2', '--dispatch', 'ctx_a'])
  const relations = [
    { dispatchId: 'ctx_a', recordedAt: 1, followUpDispatchId: 'ctx_b' },
    { dispatchId: 'ctx_b', recordedAt: 2 }
  ]
  await writeFile(join(dir, 'session-relations.json'), JSON.stringify({ relations }), 'utf8')
  const progress = await w().request('tasks.progress', { taskId: 't' })
  assert.deepEqual(
    ['s1', 's2', 's3'].map((id) => progress.subtasks[id].map((d) => d.dispatchId)),
    [['ctx_b', 'ctx_a'], ['ctx_b', 'ctx_a'], []]
  )
  assert.deepEqual(progress.unclassified, [])
})

test('自动关联：认最新的自己的派发；状态相同只补关联；父任务不关联', async () => {
  await writeRelations([
    ['ctx_old', 1, 'me'],
    ['ctx_new', 2, 'me'],
    ['ctx_else', 3, 'other']
  ])
  const env = { [SESSION_ENV]: 'me' }
  const progress = ['progress', 'T-1.1', '--note', 'n']
  assert.ok((await cli(progress, env)).stdout.includes('已自动关联派发 ctx_new'))
  assert.ok(!(await cli(progress, env)).stdout.includes('自动关联'))
  const before = (await subtasks())[1]
  const same = await cli(['status', 'T-1.2', 'todo'], env)
  assert.ok(same.stdout.includes('无需更新') && same.stdout.includes('已自动关联派发 ctx_new'))
  const after = (await subtasks())[1]
  assert.deepEqual([after.status, after.activity], [before.status, before.activity])
  assert.ok((await cli(['status', 'T-1.3', 'doing'], env)).stdout.includes('已自动关联'))
  assert.deepEqual(await dispatchesOf(), [['ctx_new'], ['ctx_new'], ['ctx_new']])
  assert.ok(!(await cli(['status', 'T-1', 'review'], env)).stdout.includes('自动关联'))
})

test('自动关联：认不出时照常回写、不提示', async () => {
  const quiet = async (env: Record<string, string | undefined>): Promise<void> => {
    for (const args of [
      ['status', 'T-1.1', 'doing'],
      ['progress', 'T-1.1', '--note', 'n']
    ]) {
      const ran = await cli(args, env)
      assert.equal(ran.code, 0, ran.stderr)
      assert.ok(!ran.stdout.includes('自动关联') && ran.stderr === '', ran.stdout + ran.stderr)
    }
    assert.deepEqual(await dispatchesOf(), [[], [], []])
  }
  await quiet({ [SESSION_ENV]: 'me' }) // 记录文件不存在
  await writeFile(join(dir, 'session-relations.json'), '{broken', 'utf8')
  await quiet({ [SESSION_ENV]: 'me' })
  await writeRelations([['ctx_a', 1, 'me']])
  await quiet({}) // 没有会话编号
  await quiet({ [SESSION_ENV]: 'nobody' })
  await quiet({ [SESSION_ENV]: 'me', [RELATIONS_ENV]: undefined }) // 只设了数据目录
})

test('plan：存档、覆盖、截断、缺失与取消', async () => {
  const doc = join(dir, 'spec.md')
  const archive = join(dir, 'plans', 's1.md')
  const list = async () =>
    (await w().request('subtasks.plan', { taskId: 't', subId: 's1' })).plan?.files ?? []
  const read = async () =>
    w().request('subtasks.planFile', { taskId: 't', subId: 's1', fileId: (await list())[0].id })
  assert.deepEqual(await w().request('subtasks.plan', { taskId: 't', subId: 's1' }), {
    plan: null
  })
  await writeFile(doc, '# 方案', 'utf8')
  const before = (await subtasks())[0]
  assert.equal((await cli(['plan', 'T-1.1', '--file', doc, '--by', 'A'])).code, 0)
  const after = (await subtasks())[0]
  assert.deepEqual(
    [after.status, after.stage, after.activity],
    [before.status, before.stage, before.activity]
  )
  await rm(doc)
  const [first] = await list()
  assert.deepEqual([first.path, first.by, first.openable], [doc, 'A', true])
  assert.deepEqual(await read(), { kind: 'text', content: '# 方案', truncated: false })

  await cli(['plan', 'T-1.1', '--remove'])
  await cli(['plan', 'T-1.1', '--text', `${'字'.repeat(60_000)}尾`])
  assert.deepEqual(await read(), { kind: 'text', content: '字'.repeat(60_000), truncated: true })

  await rm(join(dir, 'plans', 's1'), { recursive: true })
  await assert.rejects(read(), (e: unknown) => errorCode(e) === 'plan_missing')

  await writeFile(doc, 'x', 'utf8')
  await cli(['plan', 'T-1.1', '--file', doc])
  assert.equal((await cli(['plan', 'T-1.1', '--remove'])).code, 0)
  assert.deepEqual(
    [await exists(archive), await exists(join(dir, 'plans', 's1')), await exists(doc)],
    [false, false, true]
  )
  assert.ok((await cli(['plan', 'T-1.1', '--remove'])).stdout.includes('无需取消'))
})

test('plan：不合格的输入退出码 2 且数据不变，1 MB 整可以', async () => {
  const file = async (name: string, content: string): Promise<string> => {
    await writeFile(join(dir, name), content, 'utf8')
    return join(dir, name)
  }
  const blank = await file('blank.md', ' \n\t')
  const big = await file('big.md', 'a'.repeat(1_048_577))
  const binary = join(dir, 'binary.md')
  await new Promise<void>((resolve, reject) =>
    execFile(
      'node',
      ['-e', `require('fs').writeFileSync(process.argv[1], Buffer.from([0x61,0xff,0xfe]))`, binary],
      {},
      (error) => (error ? reject(error) : resolve())
    )
  )
  await mkdir(join(dir, 'folder'))
  const before = await raw()
  for (const args of [
    ['T-1.1', '--file', binary],
    ['T-1.1', '--file', join(dir, 'folder')],
    ['T-1.1', '--file', join(dir, 'none.md')],
    ['T-1.1', '--file', blank],
    ['T-1.1', '--file', big],
    ['T-1.1', '--text', '  '],
    ['T-1.1'],
    ['T-1.1', '--text', 'a', '--remove'],
    ['T-1.1', '--text', 'a', '--file', blank],
    ['T-1', '--text', 'a']
  ]) {
    const ran = await cli(['plan', ...args])
    assert.equal(ran.code, 2, `${args.join(' ')} ${ran.stderr}`)
  }
  assert.equal(await raw(), before)
  assert.ok(!(await exists(join(dir, 'plans'))))
  const exact = await file('exact.md', 'a'.repeat(1_048_576))
  assert.equal((await cli(['plan', 'T-1.1', '--file', exact])).code, 0)
})

test('plan：数据或存档写失败时登记与正文保持原样，不留残留', async () => {
  const plans = join(dir, 'plans')
  const archive = join(plans, 's1.md')
  await cli(['plan', 'T-1.1', '--text', '旧', '--by', 'A'])
  const before = (await store.read()).tasks

  // 备份位置被目录占住：tasks.json 写不进去。
  const bak = `${store.filePath}.bak`
  await rm(bak, { force: true })
  await mkdir(bak)
  for (const key of ['T-1.1', 'T-1.2']) {
    assert.equal((await cli(['plan', key, '--text', '新', '--by', 'B'])).code, 1)
  }
  assert.equal(await readFile(archive, 'utf8'), '旧')
  assert.deepEqual(await readdir(plans), ['s1', 's1.md'])
  assert.equal((await readdir(join(plans, 's1'))).length, 1)
  assert.deepEqual((await store.read()).tasks, before)
  await rm(bak, { recursive: true })

  // 存档位置被目录占住：数据写成功但落位失败，登记要退回。
  await rm(archive)
  await mkdir(archive)
  const ran = await cli(['plan', 'T-1.1', '--text', '新', '--by', 'B'])
  assert.equal(ran.code, 1)
  assert.ok(ran.stderr.includes('保存方案失败'), ran.stderr)
  assert.deepEqual((await store.read()).tasks, before)
  assert.deepEqual(await readdir(plans), ['s1', 's1.md'])
  assert.equal((await readdir(join(plans, 's1'))).length, 1)

  // 存档删不掉时取消仍算成功。
  const removed = await cli(['plan', 'T-1.1', '--remove'])
  assert.equal(removed.code, 0, removed.stderr)
  assert.ok(removed.stdout.includes('存档没删掉'), removed.stdout)
  assert.equal((await subtasks())[0].plan, null)

  // 没有登记时也清掉残留存档。
  await rm(archive, { recursive: true })
  await writeFile(archive, '残留', 'utf8')
  assert.ok((await cli(['plan', 'T-1.1', '--remove'])).stdout.includes('无需取消'))
  assert.ok(!(await exists(archive)))
})

test('删除子任务或父任务时删掉存档；被改过的 id 不会跑出 plans 目录', async () => {
  for (const key of ['T-1.1', 'T-1.2']) {
    await cli(['plan', key, '--text', 'p'])
  }
  await w().request('subtasks.delete', { taskId: 't', subId: 's1' })
  assert.ok(!(await exists(join(dir, 'plans', 's1.md'))))
  assert.ok(await exists(join(dir, 'plans', 's2.md')))
  await w().request('tasks.delete', { id: 't' })
  assert.ok(!(await exists(join(dir, 'plans', 's2.md'))))

  const input = validateInput({ title: '坏' })
  if (!input.ok) {
    throw new Error(input.message)
  }
  const task = createTask(input.value, { id: 'u', seq: 2, now: '' })
  const added = addSubtask(task, { title: 'x' }, { id: '../evil', now: '', by: '主人' })
  assert.ok(added.ok)
  if (added.ok) {
    await store.transact((d) => ({ data: { ...d, tasks: [added.task] }, result: null }))
  }
  await writeFile(join(dir, 'evil.md'), 'keep', 'utf8')
  assert.equal((await cli(['plan', 'T-2.1', '--text', 'p'])).code, 1)
  await w().request('subtasks.delete', { taskId: 'u', subId: '../evil' })
  assert.equal(await readFile(join(dir, 'evil.md'), 'utf8'), 'keep')
})

const STARTED = '已开始的任务不能删除，请改为已取消'
const CANCELLED = '已取消的任务保留记录，不能删除'

test('删除限制：已开始或已取消的后台与命令都拒绝且数据、存档不变；全部待处理才删得掉', async () => {
  await cli(['plan', 'T-1.1', '--text', 'p'])
  const set = (status: Task['status'], sub: Task['status']): Promise<null> =>
    store.transact((d) => {
      const [task] = d.tasks
      const subtasks = (task.subtasks ?? []).map((s, i) => (i === 0 ? { ...s, status: sub } : s))
      return { data: { ...d, tasks: [{ ...task, status, subtasks }] }, result: null }
    })
  const refused = async (request: Promise<unknown>, message: string): Promise<void> => {
    await assert.rejects(
      request,
      (e: unknown) => errorCode(e) === 'started' && e instanceof Error && e.message === message
    )
  }
  const cases: [Task['status'], string][] = [
    ['doing', STARTED],
    ['review', STARTED],
    ['release', STARTED],
    ['done', STARTED],
    ['cancelled', CANCELLED]
  ]
  for (const [status, message] of cases) {
    // 任务与子任务都处于该状态。
    await set(status, status)
    const before = await raw()
    await refused(w().request('tasks.delete', { id: 't' }), message)
    await refused(w().request('subtasks.delete', { taskId: 't', subId: 's1' }), message)
    for (const key of ['T-1', 'T-1.1']) {
      const ran = await cli(['delete', key])
      assert.deepEqual([ran.code, ran.stderr], [1, `失败：${message}\n`])
    }
    assert.equal(await raw(), before)
  }

  await set('todo', 'doing')
  const before = await raw()
  const nested = '有子任务已开始或已取消（T-1.1），不能删除'
  await refused(w().request('tasks.delete', { id: 't' }), nested)
  assert.equal((await cli(['delete', 'T-1'])).stderr, `失败：${nested}\n`)
  assert.equal(await raw(), before)
  assert.ok(await exists(join(dir, 'plans', 's1.md')))

  await set('todo', 'todo')
  const todo = await cli(['delete', 'T-1'])
  assert.deepEqual([todo.code, todo.stderr], [1, '失败：命令不支持删除，请主人在面板删除\n'])
  await w().request('subtasks.delete', { taskId: 't', subId: 's1' })
  await w().request('tasks.delete', { id: 't' })
  assert.deepEqual((await store.read()).tasks, [])
})

test('直接通过：只在子任务和父任务都没登记且子任务未关闭时；拒绝时数据不变', async () => {
  const pass = (): Promise<unknown> => w().request('subtasks.pass', { taskId: 't', subId: 's1' })
  const edit = (change: (task: Task) => Task): Promise<null> =>
    store.transact((d) => ({ data: { ...d, tasks: [change(d.tasks[0])] }, result: null }))
  const first = (task: Task, patch: Partial<SubTask>): Task => ({
    ...task,
    subtasks: (task.subtasks ?? []).map((s, i) => (i === 0 ? { ...s, ...patch } : s))
  })
  const refused = async (code: string): Promise<void> => {
    const before = await raw()
    await assert.rejects(pass(), (e: unknown) => errorCode(e) === code)
    assert.equal(await raw(), before)
  }
  const acceptance = registrationOf()

  await edit((task) => ({ ...task, acceptance }))
  await refused('has_cases')
  await edit((task) => first({ ...task, acceptance: null }, { acceptance }))
  await refused('has_cases')
  for (const status of ['done', 'cancelled'] as const) {
    await edit((task) => first(task, { acceptance: null, status }))
    await refused('closed')
  }

  await edit((task) => first(task, { status: 'todo' }))
  await pass()
  const [sub] = await subtasks()
  const entry = sub.activity.at(-1)
  assert.deepEqual(
    [sub.status, entry?.by, entry?.note],
    ['done', '主人', '没有验收用例，主人直接通过']
  )
})

test('数据兼容：plan 字段经 0.3.0 旧脚本读写后仍在；类型不对按损坏处理', async () => {
  await cli(['plan', 'T-1.1', '--text', 'p', '--by', 'A'])
  const plan = (await subtasks())[0].plan
  const old = join(import.meta.dirname, 'task-0.3.0.fixture.mjs')
  await new Promise<void>((resolve, reject) =>
    execFile('node', [old, store.filePath, 'T-1', 'review'], {}, (error) =>
      error ? reject(error) : resolve()
    )
  )
  assert.equal((await store.read()).tasks[0].status, 'review')
  assert.deepEqual((await subtasks())[0].plan, plan)

  const data = JSON.parse(await raw())
  data.tasks[0].subtasks[0].plan = { path: 1 }
  const text = JSON.stringify(data)
  await writeFile(store.filePath, text, 'utf8')
  await assert.rejects(store.read())
  assert.equal((await cli(['status', 'T-1', 'done'])).code, 1)
  assert.equal(await raw(), text)
})
