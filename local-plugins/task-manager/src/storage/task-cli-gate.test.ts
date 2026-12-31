// 改为「已完成」前的用例检查：真实起命令进程，执行记录是造的，数据目录一律是临时目录。
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { addSubtask } from '../domain/subtask-rules'
import { createTask, validateInput } from '../domain/task-rules'
import type { SubTask, Task } from '../domain/task-model'
import { readRun } from '../integration/acceptance-runs'
import { RELATIONS_ENV } from '../integration/dispatch-reader'
import { installCli } from '../integration/cli-installer'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'
import {
  PRODUCT_A,
  PRODUCT_B,
  registrationOf,
  writeFakeRun,
  writeFutureReviewSince,
  type FakeRun
} from './task-cli-gate.fixture'

const PLUGIN_DIR = dirname(dirname(import.meta.dirname))
const SCRIPT = join(PLUGIN_DIR, 'bin', 'task.mjs')

let dir = ''
let store: TaskFileStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-gate-'))
  store = createTaskFileStore({ dataDir: dir })
  await writeFutureReviewSince(dir)
  const input = validateInput({ title: '父' })
  if (!input.ok) {
    throw new Error(input.message)
  }
  await store.transact((d) => ({
    data: {
      ...d,
      nextSeq: 2,
      tasks: [createTask(input.value, { id: 't', seq: 1, now: '2026-12-01T00:00:00.000Z' })]
    },
    result: null
  }))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

type Ran = { code: number; stdout: string; stderr: string }

function cli(
  args: string[],
  script: string = SCRIPT,
  session?: string,
  path?: string
): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      'node',
      [script, ...args],
      {
        timeout: 30_000,
        env: {
          ...process.env,
          ...(path ? { PATH: `${path}:${process.env.PATH}` } : {}),
          [DATA_DIR_ENV]: dir,
          [RELATIONS_ENV]: join(dir, 'session-relations.json'),
          CLAUDE_CODE_SESSION_ID: session
        }
      },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          stderr
        })
    )
  })
}

async function edit(change: (task: Task) => Task): Promise<void> {
  await store.transact((d) => ({ data: { ...d, tasks: [change(d.tasks[0])] }, result: null }))
}

const register = (product: string = PRODUCT_A): Promise<void> =>
  edit((task) => ({ ...task, acceptance: registrationOf(product) }))

async function addSubs(...statuses: SubTask['status'][]): Promise<void> {
  await edit((initial) => {
    let task = initial
    for (const [index, status] of statuses.entries()) {
      const id = `s${index + 1}`
      const added = addSubtask(
        task,
        { title: id },
        { id, now: '2026-12-01T00:00:00.000Z', by: '主人' }
      )
      assert.ok(added.ok)
      if (added.ok) {
        const subtasks = added.task.subtasks ?? []
        task = {
          ...added.task,
          subtasks: subtasks.map((s) => (s.id === id ? { ...s, status, stage: 'dev' } : s))
        }
      }
    }
    return task
  })
}

const refused = (key: string, reason: string): string =>
  `失败：${key} 不能改为「已完成」：${reason}\n`

const NONE =
  '还没有登记验收用例。请先登记，再请主人在面板点「开始验收」；不需要用例的，由主人在面板手动修改'
const NEVER = '当前登记的用例还没有在面板跑过（重新登记后要重新跑）。请主人在面板点「开始验收」'
const RUNNING = '最近一次验收还没有结束。请等它跑完'
const STOPPED = '最近一次验收被停止了。请主人在面板重新验收'
const BLOCKED = '最近一次验收没跑成。请主人在面板查看原因后重新验收'
const partial = (passed: number): string =>
  `最近一次验收没有全部通过（通过 ${passed}/2）。请修好后重新登记，再请主人在面板验收`

async function expectDone(key: string, args: string[] = []): Promise<void> {
  const ran = await cli(['status', key, 'done', ...args])
  assert.equal(ran.code, 0, ran.stderr)
  assert.ok(ran.stdout.includes('→ 已完成'), ran.stdout)
}

async function expectRefused(key: string, reason: string): Promise<void> {
  const before = await readFile(store.filePath, 'utf8')
  const ran = await cli(['status', key, 'done'])
  assert.deepEqual([ran.code, ran.stdout, ran.stderr], [1, '', refused(key, reason)])
  assert.equal(await readFile(store.filePath, 'utf8'), before)
}

/** 造一份执行记录，核对面板判定（readRun）与命令的结论。 */
async function compare(
  fake: Omit<FakeRun, 'taskId' | 'itemId'>,
  panel: { state: string; passed: number; total: number },
  reason: string | null
): Promise<void> {
  await register()
  const record = await writeFakeRun(dir, { taskId: 't', itemId: 't', ...fake })
  const run = await readRun(dir, record)
  assert.deepEqual({ state: run.state, passed: run.passed, total: run.total }, panel)
  // 面板算通过 = 状态通过且每条用例都通过。
  assert.equal(reason === null, run.state === 'passed' && run.total > 0 && run.passed === run.total)
  await (reason === null ? expectDone('T-1') : expectRefused('T-1', reason))
}

const panelOf = (state: string, passed = 2, total = 2) => ({ state, passed, total })
const ONE_FAILED = { T1: 'passed', T2: 'failed' }

const MATRIX: [string, Parameters<typeof compare>][] = [
  ['通过，退出码 0', [{ code: 0 }, panelOf('passed'), null]],
  ['通过，退出码 3', [{ code: 3 }, panelOf('passed'), null]],
  ['通过，本地执行的证据布局', [{ local: true }, panelOf('passed'), null]],
  ['PASS 但退出码 1', [{ code: 1 }, panelOf('blocked'), BLOCKED]],
  ['PASS 但退出码 2', [{ code: 2 }, panelOf('blocked'), BLOCKED]],
  ['没有退出码', [{ code: null }, panelOf('blocked'), BLOCKED]],
  ['失败', [{ outcome: 'FAIL', statuses: ONE_FAILED, code: 1 }, panelOf('failed', 1), partial(1)]],
  [
    '有用例被跳过',
    [{ statuses: { T1: 'passed', T2: 'skipped' } }, panelOf('passed', 1), partial(1)]
  ],
  ['有用例没执行', [{ statuses: { T1: 'passed' } }, panelOf('passed', 1), partial(1)]],
  ['BLOCKED', [{ outcome: 'BLOCKED', statuses: {}, code: 1 }, panelOf('blocked', 0), BLOCKED]],
  ['没有结果文件', [{ statuses: null, code: 1 }, panelOf('blocked', 0), BLOCKED]],
  ['结果的产品提交对不上', [{ resultProduct: PRODUCT_B }, panelOf('blocked', 0), BLOCKED]],
  ['没有结束记录且进程已不在', [{ code: undefined }, panelOf('blocked'), BLOCKED]],
  ['被停止', [{ stopped: true }, panelOf('stopped', 0), STOPPED]],
  [
    '发起过停止且进程已不在',
    [{ stopping: true, code: undefined, statuses: null }, panelOf('stopped', 0), STOPPED]
  ],
  ['清单为空', [{ ids: [] }, panelOf('passed', 0, 0), BLOCKED]]
]

for (const [name, args] of MATRIX) {
  test(`与面板判定对照：${name}`, async () => {
    await compare(...args)
  })
}

test('与面板判定对照：没结束（进程在跑，含停止没成功）', async () => {
  const runId = 'acc-live'
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', runId], {
    detached: true,
    stdio: 'ignore'
  })
  try {
    await new Promise<void>((resolve) => child.once('spawn', () => resolve()))
    const live = { runId, pid: child.pid, statuses: null, code: undefined }
    await compare(live, panelOf('running', 0), RUNNING)
    // 停止没成功、进程还在：即使有退出记录仍算在跑。
    await compare({ ...live, code: 3, stopping: true }, panelOf('running', 0), RUNNING)
  } finally {
    child.kill('SIGKILL')
  }
})

test('执行记录里的用例读不出来：按没跑成', async () => {
  await register()
  const record = await writeFakeRun(dir, { taskId: 't', itemId: 't' })
  await writeFile(
    join(dir, 'acceptance-runs', record.runId, 'run.json'),
    JSON.stringify({ ...record, cases: [null] })
  )
  await expectRefused('T-1', BLOCKED)
})

test('通过后改为已完成：操作记录多一条；已是目标状态时提示无需更新、不检查', async () => {
  await register()
  await writeFakeRun(dir, { taskId: 't', itemId: 't' })
  await expectDone('T-1', ['--by', 'A'])
  const task = (await store.read()).tasks[0]
  assert.deepEqual([task.status, task.activity.length, task.activity[0].by], ['done', 1, 'A'])

  await register(PRODUCT_B)
  const same = await cli(['status', 'T-1', 'done'])
  assert.equal(same.code, 0, same.stderr)
  assert.ok(same.stdout.includes('无需更新'), same.stdout)
})

test('换了产品提交要重跑；换回原提交、重复登记后原结果仍有效；取最近开始的一次', async () => {
  await register()
  await writeFakeRun(dir, { taskId: 't', itemId: 't' })
  await register(PRODUCT_B)
  await expectRefused('T-1', NEVER)
  await register()
  await register()
  await writeFakeRun(dir, {
    taskId: 't',
    itemId: 't',
    runId: 'acc-2',
    startedAt: '2026-12-22T03:00:00.000Z',
    outcome: 'FAIL',
    statuses: ONE_FAILED,
    code: 1
  })
  await expectRefused('T-1', partial(1))
  await writeFakeRun(dir, {
    taskId: 't',
    itemId: 't',
    runId: 'acc-3',
    startedAt: '2026-12-22T04:00:00.000Z'
  })
  await expectDone('T-1')
})

test('子任务借用父任务的登记与运行结果；自己登记了用自己的；都没有则拒绝', async () => {
  await addSubs('doing', 'doing')
  await expectRefused('T-1.1', NONE)
  await register()
  const prefix = '（用父任务 T-1 登记的用例）'
  await expectRefused('T-1.1', `${prefix}${NEVER}`)
  await writeFakeRun(dir, {
    taskId: 't',
    itemId: 't',
    outcome: 'FAIL',
    statuses: ONE_FAILED,
    code: 1
  })
  await expectRefused('T-1.1', `${prefix}${partial(1)}`)
  await writeFakeRun(dir, {
    taskId: 't',
    itemId: 't',
    runId: 'acc-2',
    startedAt: '2026-12-22T03:00:00.000Z'
  })
  await expectDone('T-1.1')

  await edit((task) => ({
    ...task,
    subtasks: task.subtasks?.map((s) =>
      s.id === 's2' ? { ...s, acceptance: registrationOf() } : s
    )
  }))
  // 自己登记了：父任务的通过记录不算数。
  await expectRefused('T-1.2', NEVER)
  await writeFakeRun(dir, { taskId: 't', itemId: 's2', runId: 'acc-s2' })
  await expectDone('T-1.2')
})

test('父任务：先报未取消且未完成的子任务，全部完成后登记了的再看自己的用例', async () => {
  await addSubs('doing', 'cancelled', 'done', 'review')
  await expectRefused('T-1', '还有子任务没完成：T-1.1、T-1.4')
  await edit((task) => ({
    ...task,
    subtasks: task.subtasks?.map((s) => (s.status === 'cancelled' ? s : { ...s, status: 'done' }))
  }))
  await register()
  await expectRefused('T-1', NEVER)
  await writeFakeRun(dir, { taskId: 't', itemId: 't' })
  await expectDone('T-1')
})

test('没登记的父任务：子任务都完成即可；全部取消仍拒绝', async () => {
  await addSubs('cancelled', 'cancelled')
  await expectRefused(
    'T-1',
    '还没有子任务。请先用 add 登记子任务，给每个子任务登记方案并经主人确认'
  )
  await edit((task) => ({
    ...task,
    subtasks: task.subtasks?.map((s) => (s.id === 's1' ? { ...s, status: 'done' } : s))
  }))
  await expectDone('T-1')
})

test('改成其他状态不检查', async () => {
  await addSubs('todo')
  for (const key of ['T-1', 'T-1.1']) {
    for (const status of ['review', 'doing', 'cancelled']) {
      const ran = await cli(['status', key, status])
      assert.equal(ran.code, 0, ran.stderr)
    }
  }
})

test('终端手工执行的结果不算；被拒绝时不自动关联派发、不打印关联提示', async () => {
  await addSubs('doing')
  await edit((task) => ({
    ...task,
    subtasks: task.subtasks?.map((s) => ({ ...s, acceptance: registrationOf() }))
  }))
  const terminal = join(dir, 'qa-evidence', 'demo', 'r1')
  await mkdir(terminal, { recursive: true })
  await writeFile(join(terminal, 'result.json'), JSON.stringify({ outcome: 'PASS' }))
  await writeFile(
    join(dir, 'session-relations.json'),
    JSON.stringify({
      relations: [{ dispatchId: 'ctx_a', recordedAt: 1, child: { sessionId: 'me' } }]
    })
  )
  const before = await readFile(store.filePath, 'utf8')
  const ran = await cli(['status', 'T-1.1', 'done'], SCRIPT, 'me')
  assert.deepEqual([ran.code, ran.stdout, ran.stderr], [1, '', refused('T-1.1', NEVER)])
  assert.equal(await readFile(store.filePath, 'utf8'), before)
})

test('同步到固定位置的命令同样检查', async () => {
  const script = await installCli({ pluginDir: PLUGIN_DIR, dataDir: dir })
  const ran = await cli(['status', 'T-1', 'done'], script)
  assert.deepEqual([ran.code, ran.stderr], [1, refused('T-1', NONE)])
})

const EARLIER = 'acc-20261222010000-aaaa'
const LATER = 'acc-20261222030000-bbbb'

/** 造一次 run.json 缺失或损坏的执行目录，只留启动前写的 request.json。 */
async function lostRun(
  runId: string,
  content: string | null,
  product = PRODUCT_A,
  /** 缺省是旧版写法：request.json 不写归属。 */
  owner: { taskId?: string; itemId?: string } = {}
): Promise<void> {
  const runDir = join(dir, 'acceptance-runs', runId)
  await mkdir(runDir, { recursive: true })
  const { ref, products } = registrationOf(product)
  await writeFile(join(runDir, 'request.json'), JSON.stringify({ ...owner, ref, products }))
  if (content !== null) {
    await writeFile(join(runDir, 'run.json'), content)
  }
}

const passedRun = (runId: string, startedAt: string) =>
  writeFakeRun(dir, { taskId: 't', itemId: 't', runId, startedAt })

for (const [name, content] of [
  ['损坏', '{"runId":'],
  ['缺失', null],
  ['缺字段', '{}']
] as const) {
  test(`更新的一次 run.json ${name}：不退回用旧结果；再验收通过后放行`, async () => {
    await register()
    await passedRun(EARLIER, '2026-12-22T01:00:00.000Z')
    await lostRun(LATER, content)
    await expectRefused('T-1', BLOCKED)
    await passedRun('acc-20261222040000-cccc', '2026-12-22T04:00:00.000Z')
    await expectDone('T-1')
  })
}

test('只有读不出记录的执行目录、或与可读记录同一秒：按没跑成', async () => {
  await register()
  await lostRun(LATER, null)
  await expectRefused('T-1', BLOCKED)
  await passedRun(EARLIER, '2026-12-22T03:00:00.900Z')
  await expectRefused('T-1', BLOCKED)
})

test('读不出记录的目录是别的登记、更早、或 request.json 也坏了：不影响', async () => {
  await register()
  await passedRun(EARLIER, '2026-12-22T02:00:00.000Z')
  await lostRun(LATER, '{', PRODUCT_B)
  await lostRun('acc-20261222010000-old0', '{')
  await lostRun('acc-20261222050000-bad0', '{')
  await writeFile(join(dir, 'acceptance-runs', 'acc-20261222050000-bad0', 'request.json'), '{')
  await expectDone('T-1')
})

/** PATH 里放一个一直不返回的同名命令，核对命令超时后拒绝且数据不变。 */
async function expectHungRefused(command: string): Promise<void> {
  const bin = join(dir, 'hung')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, command), '#!/bin/sh\nexec /bin/sleep 60\n')
  await promisify(execFile)('/bin/chmod', ['+x', join(bin, command)])
  const before = await readFile(store.filePath, 'utf8')
  const started = Date.now()
  const ran = await cli(['status', 'T-1', 'done'], SCRIPT, undefined, bin)
  assert.deepEqual([ran.code, ran.stderr], [1, refused('T-1', BLOCKED)])
  assert.ok(Date.now() - started < 15_000)
  assert.equal(await readFile(store.filePath, 'utf8'), before)
}

test('锁内的 ps 卡住：超时后拒绝', async () => {
  await register()
  await writeFakeRun(dir, { taskId: 't', itemId: 't', code: undefined })
  await expectHungRefused('ps')
})

test('锁内的 git 卡住：超时后拒绝', async () => {
  await register()
  // 旧版记录没有 manual 字段，命令要读清单。
  await writeFakeRun(dir, { taskId: 't', itemId: 't', manual: null })
  await writeFile(join(dir, 'acceptance-runs', 'acc-1', 'repos.json'), JSON.stringify({ q: dir }))
  await expectHungRefused('git')
})

const MINE = { taskId: 't', itemId: 't' }
const OTHER = { taskId: 't9', itemId: 't9' }

for (const [name, runId] of [
  ['更晚', LATER],
  ['同一秒', 'acc-20261222010000-bbbb']
]) {
  test(`别的任务登记相同、记录损坏且时间${name}：不影响本任务`, async () => {
    await register()
    await passedRun(EARLIER, '2026-12-22T01:00:00.000Z')
    await lostRun(runId, '{', PRODUCT_A, OTHER)
    await lostRun(`${runId}-sub`, '{', PRODUCT_A, { taskId: 't', itemId: 's1' })
    await expectDone('T-1')
  })
}

test('别的任务记录损坏时，本任务在跑仍提示还没有结束', async () => {
  await register()
  const runId = 'acc-20261222010000-live'
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', runId], {
    detached: true,
    stdio: 'ignore'
  })
  try {
    await new Promise<void>((resolve) => child.once('spawn', () => resolve()))
    const live = { runId, pid: child.pid, statuses: null, code: undefined }
    await writeFakeRun(dir, { taskId: 't', itemId: 't', ...live })
    await lostRun(LATER, '{', PRODUCT_A, OTHER)
    await expectRefused('T-1', RUNNING)
  } finally {
    child.kill('SIGKILL')
  }
})

test('本任务自己更新的一次记录损坏：仍拒绝', async () => {
  await register()
  await passedRun(EARLIER, '2026-12-22T01:00:00.000Z')
  await lostRun(LATER, '{', PRODUCT_A, MINE)
  await expectRefused('T-1', BLOCKED)
})
