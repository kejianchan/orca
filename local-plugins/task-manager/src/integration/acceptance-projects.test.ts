// 项目设置：认项目的目录边界、并发写与损坏保护、坏值拒绝、旧配置建议。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { assert, test } from 'orca/testing'
import { readProjects } from '../storage/acceptance-project-store'
import { findProject, saveProject } from './acceptance-projects'
import { QA_DIR_ENV, detectFromRegistration, listProjects } from './acceptance-suggest'

const exec = promisify(execFile)

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'acc-proj-'))
  const repo = join(root, 'repo')
  await mkdir(join(repo, 'envs'), { recursive: true })
  await writeFile(join(repo, 'envs', 'p.json'), '{}')
  await mkdir(join(repo, 'cases'))
  await writeFile(join(repo, 'cases', 'keep'), '')
  const git = async (...args: string[]): Promise<string> =>
    (await exec('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args]))
      .stdout
  await git('init', '-q')
  await git('add', '-A')
  await git('commit', '-q', '-m', 'x')
  const envFile = join(root, 'e.env')
  await writeFile(envFile, 'SECRET=1\n')
  const dataDir = join(root, 'data')
  const draft = {
    root,
    qaName: 'q',
    qaPath: repo,
    casesDir: 'cases',
    profile: 'p',
    envFile,
    runnerSource: repo,
    runnerSha: (await git('rev-parse', 'HEAD')).trim()
  }
  const save = async (dir: string, qaName = 'q') => {
    await mkdir(join(root, dir), { recursive: true })
    return saveProject(dataDir, { project: { ...draft, root: join(root, dir), qaName } })
  }
  return { root, dataDir, draft, save }
}

const registration = (workdir?: string) => ({ ref: '', products: [], workdir, by: '', at: '' })

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'ok'
  } catch (error) {
    return error instanceof Error && 'code' in error ? String(error.code) : String(error)
  }
}

test('认项目：取最深根目录，前缀相似不算，软链接先解析，同名仓库的旧登记不猜', async () => {
  const { root, dataDir, save } = await setup()
  try {
    const outer = await save('a/b')
    const inner = await save('a/b/c', 'other')
    const find = (workdir: string | undefined, qaName = 'q') =>
      findProject(dataDir, registration(workdir), qaName)

    // 工作目录可能已经删掉。
    assert.equal((await find(join(root, 'a/b/gone'))).id, outer.id)
    assert.equal((await find(join(root, 'a/b/c/d'), 'other')).id, inner.id)
    assert.equal(await codeOf(find(join(root, 'a/b/c'))), 'project_mismatch')
    assert.equal(await codeOf(find(join(root, 'a/bc'))), 'project_unset')
    await symlink(join(root, 'a/b'), join(root, 'link'))
    assert.equal((await find(join(root, 'link'))).id, outer.id)
    assert.equal((await find(undefined)).id, outer.id)
    await save('z')
    assert.equal(await codeOf(find(undefined)), 'project_unset')
    await symlink(join(root, 'z'), join(root, 'z2'))
    assert.equal(await codeOf(save('z2')), 'invalid')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('设置文件：并发保存不丢；损坏时拒绝写入且原文件不动；坏值不落盘', async () => {
  const { root, dataDir, draft, save } = await setup()
  try {
    await Promise.all(['p1', 'p2', 'p3', 'p4', 'p5'].map((dir) => save(dir)))
    assert.equal((await readProjects(dataDir)).length, 5)

    const file = join(dataDir, 'acceptance-projects.json')
    const before = await readFile(file, 'utf8')
    assert.ok(!before.includes('SECRET'))
    for (const bad of [
      { profile: '../x' },
      { profile: 'missing' },
      { qaName: 'Q' },
      { envFile: `${draft.envFile}\n` },
      { envFile: 'relative.env' },
      { qaPath: join(draft.qaPath, 'envs') },
      { runnerSha: 'a'.repeat(40) },
      { runnerSha: 'HEAD' },
      { runnerSource: 'ext::sh -c id' }
    ]) {
      const code = await codeOf(saveProject(dataDir, { project: { ...draft, ...bad } }))
      assert.equal(code, 'invalid', JSON.stringify(bad))
    }
    assert.equal(await readFile(file, 'utf8'), before)

    await writeFile(file, '{ broken')
    assert.equal(await codeOf(save('p6')), 'projects_corrupt')
    assert.equal(await readFile(file, 'utf8'), '{ broken')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('旧配置建议只列 qaRepos 里的仓库；没有 workdir 的登记与之一致', async () => {
  const { root, dataDir, draft } = await setup()
  const saved = process.env[QA_DIR_ENV]
  try {
    const qaPath = join(root, 'proj', '.qa')
    await exec('git', ['clone', '-q', draft.qaPath, qaPath])
    const legacy = join(root, 'legacy')
    await mkdir(legacy)
    await writeFile(join(legacy, 'repos.json'), JSON.stringify({ q: qaPath, extra: draft.qaPath }))
    await writeFile(
      join(legacy, 'runner.json'),
      JSON.stringify({ qaRepos: { q: { profile: 'p', envFile: draft.envFile } } })
    )
    process.env[QA_DIR_ENV] = legacy

    const { suggestions } = await listProjects(dataDir)
    assert.deepEqual(
      suggestions.map((item) => [item.qaName, item.root, item.qaPath]),
      [['q', join(root, 'proj'), qaPath]]
    )
    assert.deepEqual(await detectFromRegistration(dataDir, undefined, 'q'), suggestions[0])
  } finally {
    if (saved === undefined) {
      delete process.env[QA_DIR_ENV]
    } else {
      process.env[QA_DIR_ENV] = saved
    }
    await rm(root, { recursive: true, force: true })
  }
})
