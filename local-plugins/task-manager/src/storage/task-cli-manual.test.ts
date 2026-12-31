// 人工用例：后台（清单、标记、状态）与命令检查对照。用例仓库与数据目录都是临时的。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { createTask, validateInput } from '../domain/task-rules'
import type { AcceptanceRef } from '../domain/task-model'
import { saveProject } from '../integration/acceptance-projects'
import {
  acceptanceStatus,
  listAcceptanceCases,
  startAcceptance,
  stopAcceptance,
  type AcceptanceTarget
} from '../integration/acceptance-runner'
import { markAcceptance, type MarkRequest } from '../integration/acceptance-marks'
import { RELATIONS_ENV } from '../integration/dispatch-reader'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'
import {
  PRODUCT_A,
  PRODUCT_B,
  writeFakeRun,
  type FakeRun,
  writeFutureReviewSince
} from './task-cli-gate.fixture'

const exec = promisify(execFile)
const SCRIPT = join(dirname(dirname(import.meta.dirname)), 'bin', 'task.mjs')
const PREFIX = '失败：T-1 不能改为「已完成」：'
const NEVER = '当前登记的用例还没有在面板跑过（重新登记后要重新跑）。请主人在面板点「开始验收」'
const NEVER_MARKED = '人工用例还没有标记。请主人在面板的用例页逐条查看并标记'
const CORRUPT = '人工用例的标记读不出来。请主人在面板的用例页重新标记'
const BLOCKED = '最近一次验收没跑成。请主人在面板查看原因后重新验收'
const open = (list: string): string => `还有人工用例没通过：${list}。请主人在面板的用例页查看并标记`

let root = ''
let dir = ''
let store: TaskFileStore

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'task-manager-manual-'))
  dir = join(root, 'data')
  store = createTaskFileStore({ dataDir: dir })
  await mkdir(dir, { recursive: true })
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
  await rm(root, { recursive: true, force: true })
})

async function git(repo: string, ...args: string[]): Promise<string> {
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid']
  return (await exec('git', ['-C', repo, ...identity, ...args])).stdout
}

/** 建用例仓库、项目设置，并把登记写到任务上。 */
async function setup(auto: string[], manual: string[] | undefined): Promise<AcceptanceRef> {
  const qa = join(root, 'qa-repo')
  const runner = join(root, 'runner')
  await mkdir(join(qa, 'cases', 'demo'), { recursive: true })
  await mkdir(join(qa, 'envs'), { recursive: true })
  await mkdir(join(runner, 'qa', 'automation', 'scripts'), { recursive: true })
  await writeFile(join(runner, 'qa', 'automation', 'scripts', 'accept.mjs'), '')
  const tests = auto.map((id) => ({ id, match: `test#${id} x` }))
  await writeFile(
    join(qa, 'cases', 'demo', 'manifest.json'),
    JSON.stringify({
      suites: tests.length > 0 ? [{ framework: 'command', tests }] : [],
      manual: manual?.map((id) => ({ id, scenario: 'S1', title: `看 ${id}` }))
    })
  )
  await writeFile(
    join(qa, 'cases', 'demo', 'acceptance.md'),
    '| 场景 ID | 分类 | 前置条件 | 操作 | 期望结果 | 对应测试 ID |\n|---|---|---|---|---|---|\n| S1 | 界面 | a | b | c | M01 |\n'
  )
  await writeFile(join(qa, 'envs', 'p.json'), '{}')
  for (const repo of [qa, runner]) {
    await git(repo, 'init', '-q')
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-q', '-m', 'x')
  }
  const envFile = join(root, 'e.env')
  await writeFile(envFile, '')
  await saveProject(dir, {
    project: {
      root,
      qaName: 'q',
      qaPath: qa,
      profile: 'p',
      envFile,
      runnerSource: runner,
      runnerSha: (await git(runner, 'rev-parse', 'HEAD')).trim()
    }
  })
  const sha = (await git(qa, 'rev-parse', 'HEAD')).trim()
  const acceptance = { ref: `q@${sha}:cases/demo`, products: [PRODUCT_A], by: '', at: '' }
  await register(acceptance)
  return acceptance
}

async function register(acceptance: AcceptanceRef): Promise<void> {
  await store.transact((d) => ({
    data: { ...d, tasks: [{ ...d.tasks[0], acceptance }] },
    result: null
  }))
}

const currentOf = async (): Promise<AcceptanceRef | null | undefined> =>
  (await store.read()).tasks[0].acceptance

const target = async (): Promise<AcceptanceTarget> => ({
  dataDir: dir,
  taskId: 't',
  itemId: 't',
  acceptance: await currentOf()
})

async function mark(
  acceptance: AcceptanceRef,
  caseId: string,
  extra: Partial<MarkRequest> = {}
): Promise<Awaited<ReturnType<typeof acceptanceStatus>>> {
  const { ref, products } = acceptance
  const request: MarkRequest = { ref, products, caseId, status: 'passed', ...extra }
  await markAcceptance(await target(), request, currentOf)
  return acceptanceStatus(await target())
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'ok'
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : String(error)
  }
}

const fakeRun = (acceptance: AcceptanceRef, extra: Partial<FakeRun> = {}) =>
  writeFakeRun(dir, { taskId: 't', itemId: 't', ref: acceptance.ref, ...extra })

const marksPath = (): string => join(dir, 'acceptance-manual', 't.json')

function done(): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      'node',
      [SCRIPT, 'status', 'T-1', 'done'],
      {
        timeout: 30_000,
        env: {
          ...process.env,
          [DATA_DIR_ENV]: dir,
          [RELATIONS_ENV]: join(root, 'relations.json')
        }
      },
      (error, _stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, stderr })
    )
  })
}

/** 命令的结论；同时核对与后台状态算出的结论一致。 */
async function expectCommand(reason: string | null): Promise<void> {
  const { run, manualIds, manual, marksCorrupt } = await acceptanceStatus(await target())
  const autoPassed = !run || (run.state === 'passed' && run.passed === run.total)
  const panelPasses =
    autoPassed &&
    manualIds !== null &&
    !marksCorrupt &&
    manualIds.every((id) => manual[id]?.status === 'passed')
  if (run) {
    assert.equal(panelPasses, reason === null)
  }
  const ran = await done()
  assert.deepEqual([ran.code, ran.stderr], reason === null ? [0, ''] : [1, `${PREFIX}${reason}\n`])
}

test('清单按自动、人工返回；标记有状态与时间且不改任务文件；拒绝的请求什么都不写', async () => {
  const acceptance = await setup(['T1', 'T2'], ['M01', 'M02'])
  const { cases } = await listAcceptanceCases(await target())
  assert.deepEqual(
    cases.map((c) => [c.id, c.manual, c.scenario?.id ?? null]),
    [
      ['T1', false, null],
      ['T2', false, null],
      ['M01', true, 'S1'],
      ['M02', true, 'S1']
    ]
  )
  const stale = { ...acceptance, products: [PRODUCT_B] }
  assert.equal(await codeOf(mark(stale, 'M01')), 'stale')
  assert.equal(await codeOf(mark(acceptance, 'T1')), 'invalid')
  assert.equal(await codeOf(mark(acceptance, 'M01', { reason: 'x'.repeat(501) })), 'invalid')
  const wrong = JSON.parse('"skipped"')
  assert.equal(await codeOf(mark(acceptance, 'M01', { status: wrong })), 'invalid')
  assert.equal(await codeOf(readFile(marksPath(), 'utf8')), 'ENOENT')

  // 读清单之后、进锁之前登记换了。
  const late = markAcceptance(
    await target(),
    { ref: acceptance.ref, products: acceptance.products, caseId: 'M01', status: 'passed' },
    async () => stale
  )
  assert.equal(await codeOf(late), 'stale')
  assert.equal(await codeOf(readFile(marksPath(), 'utf8')), 'ENOENT')

  const before = await readFile(store.filePath, 'utf8')
  const result = await mark(acceptance, 'M01')
  assert.equal(result.manual.M01.status, 'passed')
  assert.ok(Date.parse(result.manual.M01.at) > 0)
  assert.deepEqual(Object.keys(result.manual), ['M01'])
  assert.deepEqual(result.manualIds, ['M01', 'M02'])
  assert.equal(await readFile(store.filePath, 'utf8'), before)
})

test('自动通过后查人工；改标以最后一次为准；换登记作废、换回有效', async () => {
  const acceptance = await setup(['T1', 'T2'], ['M01', 'M03'])
  await expectCommand(NEVER)
  await mark(acceptance, 'M03', { status: 'failed', reason: '太窄' })
  // 有标记但自动用例没跑过：仍按没跑过。
  await expectCommand(NEVER)
  const manual = ['M01', 'M03']
  await fakeRun(acceptance, { manual })
  await expectCommand(open('M01（没标）、M03（失败）'))
  await mark(acceptance, 'M01')
  await mark(acceptance, 'M03')

  await register({ ...acceptance, products: [PRODUCT_B] })
  assert.deepEqual((await acceptanceStatus(await target())).manual, {})
  await fakeRun(acceptance, { runId: 'acc-b', product: PRODUCT_B, manual })
  await expectCommand(open('M01（没标）、M03（没标）'))

  await register(acceptance)
  await expectCommand(null)
})

test('只有人工用例：不能开始验收；读过清单后没标提示还没有标记；全部通过即可', async () => {
  const acceptance = await setup([], ['M01', 'M02'])
  await expectCommandOnly(NEVER)
  await listAcceptanceCases(await target())
  await expectCommand(NEVER_MARKED)
  const start = startAcceptance(await target(), { pluginDir: dirname(dirname(SCRIPT)) })
  assert.equal(await codeOf(start), 'invalid')
  assert.equal(await codeOf(readdir(join(dir, 'acceptance-runs'))), 'ENOENT')
  await mark(acceptance, 'M01')
  await expectCommand(open('M02（没标）'))
  await mark(acceptance, 'M02')
  await expectCommand(null)
})

test('标记文件损坏：按待执行返回并标明；命令拒绝；再标记时坏文件留底', async () => {
  const acceptance = await setup(['T1'], ['M01'])
  await fakeRun(acceptance, { ids: ['T1'], manual: ['M01'] })
  await mark(acceptance, 'M01')
  for (const bad of ['{', JSON.stringify({ registrations: [{ ref: 'x' }] })]) {
    await writeFile(marksPath(), bad)
    const status = await acceptanceStatus(await target())
    assert.deepEqual([status.manual, status.marksCorrupt], [{}, true])
    await expectCommand(CORRUPT)
  }
  await mark(acceptance, 'M01')
  const names = await readdir(join(dir, 'acceptance-manual'))
  assert.equal(names.filter((name) => name.startsWith('t.json.corrupt-')).length, 1)
  await expectCommand(null)
})

test('旧版记录没有 manual：按登记提交的清单补查；读不出来按没跑成', async () => {
  const acceptance = await setup(['T1'], ['M01'])
  await fakeRun(acceptance, { ids: ['T1'], manual: null })
  const repos = join(dir, 'acceptance-runs', 'acc-1', 'repos.json')
  await expectCommandOnly(BLOCKED)
  await writeFile(repos, JSON.stringify({ q: join(root, 'qa-repo') }))
  await expectCommand(open('M01（没标）'))
  await mark(acceptance, 'M01')
  await expectCommand(null)
})

test('旧版记录、清单没有人工用例：直接成功，不写标记文件；清单读过后不再读 git', async () => {
  const acceptance = await setup(['T1'], undefined)
  await fakeRun(acceptance, { ids: ['T1'], manual: null })
  await writeFile(
    join(dir, 'acceptance-runs', 'acc-1', 'repos.json'),
    JSON.stringify({ q: join(root, 'qa-repo') })
  )
  assert.deepEqual((await acceptanceStatus(await target())).manualIds, [])
  await expectCommand(null)
  await rm(join(root, 'qa-repo'), { recursive: true, force: true })
  assert.deepEqual((await acceptanceStatus(await target())).manualIds, [])
  assert.equal(await codeOf(readdir(join(dir, 'acceptance-manual'))), 'ENOENT')
})

/** 只看命令，不读后台状态（读状态会记下只有人工用例的清单）。 */
async function expectCommandOnly(reason: string): Promise<void> {
  const ran = await done()
  assert.deepEqual([ran.code, ran.stderr], [1, `${PREFIX}${reason}\n`])
}

test('开始验收：执行记录只含自动用例，人工编号另存', async () => {
  await setup(['T1'], ['M01'])
  const run = await startAcceptance(await target(), { pluginDir: dirname(dirname(SCRIPT)) })
  assert.deepEqual([Object.keys(run.cases), run.total], [['T1'], 1])
  const [runId] = await readdir(join(dir, 'acceptance-runs'))
  const record = JSON.parse(await readFile(join(dir, 'acceptance-runs', runId, 'run.json'), 'utf8'))
  assert.deepEqual(
    [record.cases.map((c: { id: string }) => c.id), record.manual],
    [['T1'], ['M01']]
  )
  const request = JSON.parse(
    await readFile(join(dir, 'acceptance-runs', runId, 'request.json'), 'utf8')
  )
  assert.deepEqual([request.taskId, request.itemId], ['t', 't'])
  const files = await readdir(join(dir, 'acceptance-runs', runId))
  assert.equal(
    files.some((name) => name.endsWith('.tmp')),
    false
  )
  await stopAcceptance(await target())
})
