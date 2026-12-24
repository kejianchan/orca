// 后台验收的进程不变量：只有一份在跑；停止只结束本次进程组；启动失败不留残余；历史执行按需读。
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { assert, test } from 'orca/testing'
import { saveProject } from './acceptance-projects'
import { registrationOf, writeFakeRun } from '../storage/task-cli-gate.fixture'
import {
  acceptanceStatus,
  openShot,
  readAcceptanceResult,
  startAcceptance,
  stopAcceptance
} from './acceptance-runner'

const exec = promisify(execFile)

async function makeRepo(dir: string, files: Record<string, string>): Promise<string> {
  const git = async (...args: string[]): Promise<string> =>
    (await exec('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args]))
      .stdout
  await mkdir(dir, { recursive: true })
  await git('init', '-q')
  for (const [file, content] of Object.entries(files)) {
    await mkdir(join(dir, file, '..'), { recursive: true })
    await writeFile(join(dir, file), content)
  }
  await git('add', '-A')
  await git('commit', '-q', '-m', 'x')
  return (await git('rev-parse', 'HEAD')).trim()
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function setup(root: string) {
  const runnerSha = await makeRepo(join(root, 'runner'), {
    'qa/automation/scripts/accept.mjs': 'setTimeout(() => {}, 30000)\n'
  })
  const qaSha = await makeRepo(join(root, 'qa-repo'), {
    'cases/demo/manifest.json': JSON.stringify({
      suites: [{ framework: 'command', tests: [{ id: 'T1', match: 'test#T1 x' }] }]
    }),
    'cases/demo/acceptance.md': '',
    'envs/p.json': '{}'
  })
  const envFile = join(root, 'e.env')
  await writeFile(envFile, '')
  await saveProject(join(root, 'data'), {
    project: {
      root,
      qaName: 'q',
      qaPath: join(root, 'qa-repo'),
      casesDir: 'cases',
      profile: 'p',
      envFile,
      runnerSource: join(root, 'runner'),
      runnerSha
    }
  })
  const target = {
    dataDir: join(root, 'data'),
    taskId: 't',
    itemId: 't',
    acceptance: {
      ref: `q@${qaSha}:cases/demo`,
      products: [`orca=${'a'.repeat(40)}`],
      by: '',
      at: ''
    }
  }
  const pluginDir = join(import.meta.dirname, '..', '..')
  const start = (options: Partial<Parameters<typeof startAcceptance>[1]> = {}) =>
    startAcceptance(target, { pluginDir, ...options })
  return { target, start, runs: join(target.dataDir, 'acceptance-runs') }
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'ok'
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : String(error)
  }
}

test('并发启动只有一份；停止结束本次进程组，进程号被复用时不动别人', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-test-'))
  const bystander = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  try {
    const { target, start, runs } = await setup(root)

    const clicks = await Promise.allSettled([start(), start(), start()])
    assert.deepEqual(clicks.map((c) => c.status).sort(), ['fulfilled', 'rejected', 'rejected'])
    const [runId] = await readdir(runs)
    assert.equal((await readdir(runs)).length, 1)
    const record = join(runs, runId, 'run.json')
    const original = await readFile(record, 'utf8')
    const { pid } = JSON.parse(original)

    // 模拟进程号被无关进程复用。
    await writeFile(record, JSON.stringify({ ...JSON.parse(original), pid: bystander.pid }))
    await stopAcceptance(target)
    assert.equal(alive(bystander.pid!), true)

    await writeFile(record, original)
    assert.equal((await stopAcceptance(target)).run?.state, 'stopped')
    assert.equal(alive(pid), false)
    assert.equal(alive(bystander.pid!), true)
  } finally {
    bystander.kill('SIGKILL')
    await rm(root, { recursive: true, force: true })
  }
})

test('停止完成前不能开始；停止出错而进程还在时不显示已停止，之后仍能停', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-test-'))
  const kill = process.kill
  let started: (() => Promise<unknown>) | undefined
  try {
    const { target, start } = await setup(root)
    started = () => stopAcceptance(target)
    await start()

    // 模拟发信号失败。
    process.kill = (pid, signal) => {
      if (pid < 0) {
        throw new Error('EPERM')
      }
      return kill.call(process, pid, signal)
    }
    const stopped = stopAcceptance(target)
    assert.equal(await codeOf(start()), 'busy')
    assert.match(await codeOf(stopped), /EPERM/)
    assert.equal((await acceptanceStatus(target)).run?.state, 'running')
    assert.equal(await codeOf(start()), 'busy')

    process.kill = kill
    const stopping = stopAcceptance(target)
    assert.equal(await codeOf(start()), 'busy')
    assert.equal((await stopping).run?.state, 'stopped')
  } finally {
    process.kill = kill
    await started?.().catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  }
})

test('启动失败：已起的进程被结束，执行目录与临时克隆都不留', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-test-'))
  try {
    const { start, runs } = await setup(root)
    assert.equal(await codeOf(start({ node: join(root, 'no-node') })), 'start_failed')
    assert.deepEqual(await readdir(runs), [])

    let pid = 0
    let work = ''
    const writeRecord = async (path: string, text: string): Promise<void> => {
      pid = JSON.parse(text).pid
      // 等启动脚本建好临时目录再失败。
      while (!work) {
        work = await readFile(join(path, '..', 'work-dir'), 'utf8').catch(() => '')
      }
      throw new Error('disk full')
    }
    assert.equal(await codeOf(start({ writeRecord })), 'start_failed')
    assert.equal(alive(pid), false)
    assert.deepEqual(await readdir(runs), [])
    assert.equal((await codeOf(readdir(work))) === 'ok', false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('状态与最近结果只读需要的那次执行', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-test-'))
  try {
    const { target, runs } = await setup(root)
    const record = {
      taskId: target.taskId,
      itemId: target.itemId,
      caseName: 'demo',
      ref: target.acceptance.ref,
      products: target.acceptance.products,
      pid: 0
    }
    // 旧执行的用例清单是坏的：一旦去读它的报告就会抛错。
    for (const [runId, startedAt, cases] of [
      ['old', '2026-01-01T00:00:00Z', [null]],
      ['new', '2026-01-02T00:00:00Z', []]
    ] as const) {
      await mkdir(join(runs, runId), { recursive: true })
      await writeFile(
        join(runs, runId, 'run.json'),
        JSON.stringify({ ...record, runId, startedAt, cases })
      )
      await writeFile(join(runs, runId, 'exit.json'), '{"code":2,"at":"2026-01-03T00:00:00Z"}')
    }
    assert.equal((await acceptanceStatus(target)).run?.runId, 'new')
    assert.equal((await readAcceptanceResult(target))?.runId, 'new')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('截图：只认本次执行目录里的普通图片；请求里的越权值打不开任何文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-shot-'))
  try {
    const data = join(root, 'data')
    const run = { taskId: 't', itemId: 't', ids: ['T03', 'T03-2', 'T04', 'T05'] }
    await writeFakeRun(data, { ...run, runId: 'old', startedAt: '2026-01-01T00:00:00Z' })
    await writeFakeRun(data, { ...run, runId: 'new', startedAt: '2026-01-02T00:00:00Z' })
    const raw = join(data, 'acceptance-runs', 'new', 'evidence', 'demo', 'r1', 'raw')
    const shots = join(raw, 'suite-1-command', 'screenshots')
    await mkdir(shots, { recursive: true })
    for (const name of ['T03-10-b.png', 'T03-2-a.png', 'T03.png', 'T030.png', 'T03.gif']) {
      await writeFile(join(shots, name), 'x')
    }
    await writeFile(join(shots, 'T03-big.png'), 'x'.repeat(8 * 1024 * 1024 + 1))
    const outside = join(root, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'T04.png'), 'secret')
    await symlink(join(outside, 'T04.png'), join(shots, 'T03-link.png'))
    // screenshots 目录本身是软链接；上层 suite 目录是软链接。
    await mkdir(join(raw, 'suite-2-command'))
    await symlink(outside, join(raw, 'suite-2-command', 'screenshots'))
    await mkdir(join(root, 'away', 'screenshots'), { recursive: true })
    await writeFile(join(root, 'away', 'screenshots', 'T05.png'), 'secret')
    await symlink(join(root, 'away'), join(raw, 'suite-3-command'))

    const target = { dataDir: data, taskId: 't', itemId: 't', acceptance: registrationOf() }
    const status = await acceptanceStatus(target)
    // T03-2-a.png 同时匹配两个编号，只归给更长的 T03-2。
    assert.deepEqual(status.run?.shots, {
      T03: ['T03-10-b.png', 'T03.png'],
      'T03-2': ['T03-2-a.png']
    })

    const opened: string[] = []
    const open = async (path: string): Promise<void> => {
      opened.push(path)
    }
    const shot = { runId: 'new', caseId: 'T03', name: 'T03.png' }
    for (const bad of [
      { ...shot, name: '../x.png' },
      { ...shot, name: '../screenshots/T03.png' },
      { ...shot, name: 'T030.png' },
      { ...shot, name: 'T03-2-a.png' },
      { ...shot, name: 'T03-link.png' },
      { ...shot, caseId: 'T04', name: 'T04.png' },
      { ...shot, caseId: '__proto__' },
      { ...shot, runId: 'old' },
      { ...shot, runId: '../new' }
    ]) {
      assert.equal(await codeOf(openShot(target, bad, open)), 'not_found')
    }
    assert.deepEqual(opened, [])
    await openShot(target, shot, open)
    assert.equal(opened.length, 1)
    assert.match(opened[0], /suite-1-command\/screenshots\/T03\.png$/)
    const failing = () => Promise.reject(new Error('no viewer'))
    assert.equal(await codeOf(openShot(target, shot, failing)), 'open_failed')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
