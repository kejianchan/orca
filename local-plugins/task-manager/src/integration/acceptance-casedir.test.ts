// 用例目录：旧设置文件、保存检查、读清单与执行的实际路径、长短引用在面板与命令两边的比对。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { createTask, validateInput } from '../domain/task-rules'
import { readProjects } from '../storage/acceptance-project-store'
import { DATA_DIR_ENV, createTaskFileStore } from '../storage/task-file-store'
import { cachedCases, registration } from './acceptance-case-loader'
import { saveProject } from './acceptance-projects'
import {
  acceptanceStatus,
  listAcceptanceCases,
  readAcceptanceResult,
  startAcceptance
} from './acceptance-runner'
import { EVIDENCE_DIR_ENV } from './acceptance-result-files'
import { writeFutureReviewSince } from '../storage/task-cli-gate.fixture'
import { detectFromRegistration, detectFromRoot, listProjects } from './acceptance-suggest'

const exec = promisify(execFile)
const PLUGIN_DIR = join(import.meta.dirname, '..', '..')
const PRODUCT = `orca=${'a'.repeat(40)}`
const DIR = 'qa/automation/cases'

// 假验收脚本：按收到的引用原样写 result.json。
const RUNNER = `
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const arg = (name) => process.argv[process.argv.indexOf(name) + 1]
const ref = arg('--acceptance-ref')
const [repo, sha] = arg('--product').split('=')
const id = ref.split('/').at(-1) + '-20261229000000-000001'
const out = join(arg('--evidence-root'), ref.split('/').at(-1), id)
console.log('run_id=' + id)
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'result.json'), JSON.stringify({
  acceptance_ref: ref,
  product_commits: [{ repo, sha }],
  outcome: 'PASS',
  final_status: 'PASS',
  suites: [{ tests: [{ id: 'T1', status: 'passed' }] }]
}))
`

async function makeRepo(dir: string, files: Record<string, string>): Promise<string> {
  const git = async (...args: string[]): Promise<string> =>
    (await exec('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args]))
      .stdout
  await mkdir(dir, { recursive: true })
  await git('init', '-q')
  for (const [file, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true })
    await writeFile(join(dir, file), content)
  }
  await git('add', '-A')
  await git('commit', '-q', '-m', 'x')
  return (await git('rev-parse', 'HEAD')).trim()
}

const manifest = (id: string): string =>
  JSON.stringify({ suites: [{ framework: 'command', tests: [{ id, match: `t#${id} x` }] }] })

let root = ''
let dataDir = ''
let qaSha = ''
let runnerSha = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'acc-dir-'))
  dataDir = join(root, 'data')
  // 默认目录与深层目录各一份，编号不同，读错目录看得出来。
  qaSha = await makeRepo(join(root, 'qa'), {
    'cases/demo/manifest.json': manifest('T9'),
    'cases/demo/acceptance.md': '',
    'envs/p.json': '{}',
    [`${DIR}/demo/manifest.json`]: manifest('T1'),
    [`${DIR}/demo/acceptance.md`]: '',
    'qa/automation/envs/deep.json': '{}',
    'file/cases': ''
  })
  runnerSha = await makeRepo(join(root, 'runner'), {
    'qa/automation/scripts/accept.mjs': RUNNER,
    'qa/automation/scripts/envs/test.json': '{}'
  })
  await writeFile(join(root, 'e.env'), '')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const draft = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  root,
  qaName: 'q',
  qaPath: join(root, 'qa'),
  casesDir: 'cases',
  profile: 'p',
  envFile: join(root, 'e.env'),
  runnerSource: join(root, 'runner'),
  runnerSha,
  ...over
})
const erp = (over: Record<string, unknown> = {}): Record<string, unknown> =>
  draft({ qaName: 'erp-docs', casesDir: DIR, profile: 'test', ...over })

const save = (project: Record<string, unknown>, id?: string) =>
  saveProject(dataDir, id === undefined ? { project } : { id, project })

async function refusal(project: Record<string, unknown>): Promise<string> {
  try {
    await save(project)
    return 'ok'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

const targetOf = (repo: string) => ({
  dataDir,
  taskId: 't',
  itemId: 't',
  acceptance: { ref: `${repo}@${qaSha}:cases/demo`, products: [PRODUCT], by: '', at: '' }
})

test('旧设置文件没有用例目录：按 cases 读出、不改写文件；类型或写法不对才算损坏', async () => {
  const file = join(dataDir, 'acceptance-projects.json')
  const { casesDir: _, ...old } = draft()
  const stored = (extra: object): string =>
    JSON.stringify({
      schemaVersion: 1,
      projects: [{ id: 'proj-1', updatedAt: '2026-12-01', ...old, ...extra }]
    })
  await mkdir(dataDir)
  await writeFile(file, stored({}))
  const listed = await listProjects(dataDir)
  assert.equal(listed.error, undefined)
  assert.deepEqual(
    listed.projects.map((project) => project.casesDir),
    ['cases']
  )
  assert.equal(await readFile(file, 'utf8'), stored({}))
  assert.deepEqual(
    (await listAcceptanceCases(targetOf('q'))).cases.map((item) => item.id),
    ['T9']
  )
  // 旧的 erp-docs 项目也不能因为默认目录不合 erp-docs 规定而判损坏。
  await writeFile(file, stored({ qaName: 'erp-docs' }))
  assert.equal((await readProjects(dataDir))[0].casesDir, 'cases')
  for (const casesDir of [1, null, '', 'cases/', '../cases', 'a/b']) {
    await writeFile(file, stored({ casesDir }))
    assert.ok((await listProjects(dataDir)).error?.includes('项目内容格式不对'), String(casesDir))
  }
})

test('保存检查：按顺序逐条报；末尾斜杠、空白与留空会整理', async () => {
  const relative = '用例目录：只能填用例仓库里的相对目录，不能以 / 或 ~ 开头，也不能包含 ..'
  const chars = '用例目录：只能用小写字母、数字、.、_、-，各级用 / 分隔'
  const last = '用例目录：最后一级须为 cases，例如 qa/automation/cases'
  const erpOnly = '用例目录：erp-docs 的用例目录须为 qa/automation/cases（验收脚本的规定）'
  const missing = (dir: string): string => `用例目录：用例仓库当前提交里没有 ${dir} 这个目录`
  for (const [casesDir, expected] of [
    ['/cases', relative],
    ['/', relative],
    ['~/cases', relative],
    ['A/../cases', relative],
    ['./cases', relative],
    ['a//cases', relative],
    ['QA/case', chars],
    ['用例/cases', chars],
    ['a b/cases', chars],
    ['qa/automation/case', last],
    ['qa/automations/cases', missing('qa/automations/cases')],
    ['file/cases', missing('file/cases')]
  ]) {
    assert.equal(await refusal(draft({ casesDir })), expected, casesDir)
  }
  // 第 4 条在第 5 条之前。
  assert.equal(await refusal(erp({ casesDir: 'cases' })), erpOnly)
  assert.equal(await refusal(erp({ casesDir: 'no/cases' })), erpOnly)
  assert.equal(await refusal(draft({ casesDir: 3 })), '用例目录：请填写')

  const saved = await save(draft({ casesDir: `  ${DIR}//  `, profile: 'deep' }))
  assert.equal(saved.casesDir, DIR)
  assert.equal((await save(draft({ casesDir: '  ' }), saved.id)).casesDir, 'cases')
  const { casesDir: _, ...without } = draft()
  assert.equal((await save(without, saved.id)).casesDir, 'cases')
})

test('环境配置：一般仓库看用例目录上一级的 envs；erp-docs 看验收脚本里的', async () => {
  assert.equal(
    await refusal(draft({ profile: 'no' })),
    '环境配置名：用例仓库当前提交里没有 envs/no.json'
  )
  assert.equal(
    await refusal(draft({ casesDir: DIR })),
    '环境配置名：用例仓库当前提交里没有 qa/automation/envs/p.json'
  )
  assert.equal(
    await refusal(erp({ profile: 'no' })),
    '环境配置名：验收脚本里没有 qa/automation/scripts/envs/no.json'
  )
  assert.equal(
    await refusal(erp({ profile: 'no', runnerSha: 'b'.repeat(40) })),
    '验收脚本版本：验收脚本仓库里没有这个提交'
  )
  assert.equal(
    await refusal(erp({ profile: 'no', runnerSource: join(root, 'data-none') })),
    '验收脚本仓库：不是 git 仓库'
  )
  assert.equal(await refusal(erp({ profile: 'no', runnerSource: 'https://x.invalid/r.git' })), 'ok')
})

test('erp-docs：保存、读清单、执行用完整写法；结果在面板、终端与命令三处都认', async () => {
  await save(erp())
  const target = targetOf('erp-docs')
  assert.deepEqual(
    (await listAcceptanceCases(target)).cases.map((item) => item.id),
    ['T1']
  )

  const store = createTaskFileStore({ dataDir })
  const input = validateInput({ title: '父' })
  assert.ok(input.ok)
  if (!input.ok) {
    return
  }
  const task = createTask(input.value, { id: 't', seq: 1, now: '2026-12-01T00:00:00.000Z' })
  await mkdir(dataDir, { recursive: true })
  await writeFutureReviewSince(dataDir)
  await store.transact((d) => ({
    data: { ...d, nextSeq: 2, tasks: [{ ...task, acceptance: target.acceptance }] },
    result: null
  }))

  const started = await startAcceptance(target, { pluginDir: PLUGIN_DIR })
  const runDir = join(dataDir, 'acceptance-runs', started.runId)
  const json = async (name: string) => JSON.parse(await readFile(join(runDir, name), 'utf8'))
  const full = `erp-docs@${qaSha}:${DIR}/demo`
  assert.equal((await json('request.json')).ref, full)
  assert.equal((await json('run.json')).ref, target.acceptance.ref)
  let state = 'running'
  for (let i = 0; i < 200 && state === 'running'; i++) {
    await delay(50)
    state = (await acceptanceStatus(target)).run?.state ?? 'none'
  }
  assert.equal(state, 'passed')
  // 没填证据目录：写在项目根目录下的 .qa/evidence。
  const id = 'demo-20261229000000-000001'
  const evidence = join(root, '.qa', 'evidence', 'demo', id, 'result.json')
  assert.equal(JSON.parse(await readFile(evidence, 'utf8')).acceptance_ref, full)

  // 终端跑出的结果同一口径。
  const saved = process.env[EVIDENCE_DIR_ENV]
  const shared = join(root, 'shared')
  process.env[EVIDENCE_DIR_ENV] = shared
  try {
    await mkdir(join(shared, 'demo', 'r9'), { recursive: true })
    await writeFile(
      join(shared, 'demo', 'r9', 'result.json'),
      JSON.stringify({
        acceptance_ref: full,
        product_commits: [{ repo: 'orca', sha: 'a'.repeat(40) }],
        final_status: 'FAIL',
        finished_at: '2999-01-01T00:00:00Z'
      })
    )
    const result = await readAcceptanceResult(target)
    assert.deepEqual([result?.status, result?.ref], ['FAIL', target.acceptance.ref])
  } finally {
    if (saved === undefined) {
      delete process.env[EVIDENCE_DIR_ENV]
    } else {
      process.env[EVIDENCE_DIR_ENV] = saved
    }
  }

  const cli = (...args: string[]): Promise<string> =>
    new Promise((resolve, reject) => {
      execFile(
        'node',
        [join(PLUGIN_DIR, 'bin', 'task.mjs'), ...args],
        { env: { ...process.env, [DATA_DIR_ENV]: dataDir } },
        (error, stdout, stderr) => (error ? reject(new Error(stderr)) : resolve(stdout))
      )
    })
  // run.json 丢了时靠 request.json（完整写法）认出这次执行，不能当成没跑过。
  const record = await readFile(join(runDir, 'run.json'), 'utf8')
  await writeFile(join(runDir, 'run.json'), '{')
  await assert.rejects(cli('status', 'T-1', 'done'), /最近一次验收没跑成/)
  await writeFile(join(runDir, 'run.json'), record)
  assert.ok((await cli('status', 'T-1', 'done')).includes('→ 已完成'))
  assert.equal((await readdir(join(dataDir, 'acceptance-runs'))).length, 1)

  await assert.rejects(
    cli('acceptance', 'T-1', '--ref', full, '--product', PRODUCT),
    /cases\/ 前面不要带目录.*用例目录在任务面板「验收设置」里填/
  )
})

test('改了用例目录：缓存的清单立即换新；读不到时提示实际位置与当前目录', async () => {
  const saved = await save(draft())
  const target = targetOf('q')
  const { acceptance, ref } = registration(target)
  const ids = async () => (await cachedCases(dataDir, acceptance, ref))?.map((item) => item.id)
  assert.deepEqual(await ids(), ['T9'])
  await save(draft({ casesDir: DIR, profile: 'deep' }), saved.id)
  assert.deepEqual(await ids(), ['T1'])

  const gone = { ...acceptance, ref: `q@${qaSha}:cases/gone` }
  await assert.rejects(
    listAcceptanceCases({ ...target, acceptance: gone }),
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      error.code === 'cases_unavailable' &&
      error.message ===
        `读不到验收用例：用例仓库 ${join(root, 'qa')} 里读不到登记提交的 ${DIR}/gone/manifest.json。请核对「验收设置」里的用例目录（现在是 ${DIR}）`
  )
})

test('识别建议：erp-docs 给 qa/automation/cases，其他给 cases', async () => {
  assert.equal((await detectFromRegistration(dataDir, root, 'erp-docs')).casesDir, DIR)
  assert.equal((await detectFromRegistration(dataDir, undefined, 'q')).casesDir, 'cases')
  assert.equal((await detectFromRoot(dataDir, root)).casesDir, 'cases')
})
