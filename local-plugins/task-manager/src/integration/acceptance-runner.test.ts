// 后台验收的进程不变量：并发只启动一份；停止只结束本次执行的进程组。
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { assert, test } from 'orca/testing'
import { saveProject } from './acceptance-projects'
import { startAcceptance, stopAcceptance } from './acceptance-runner'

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

test('并发启动只有一份；停止结束本次进程组，进程号被复用时不动别人', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-test-'))
  const bystander = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  try {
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
    const start = () =>
      startAcceptance(target, { pluginDir: join(import.meta.dirname, '..', '..') })

    const clicks = await Promise.allSettled([start(), start(), start()])
    assert.deepEqual(clicks.map((c) => c.status).sort(), ['fulfilled', 'rejected', 'rejected'])
    const runs = join(target.dataDir, 'acceptance-runs')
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
