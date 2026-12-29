// 项目设置：认项目的目录边界、并发写与损坏保护、坏值拒绝、旧配置建议。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { assert, test } from 'orca/testing'
import { readProjects } from '../storage/acceptance-project-store'
import { buildAssignMessage, buildSubtaskMessage } from '../domain/assign-message'
import { evidenceLines } from '../domain/evidence-note'
import { buildSendBackMessage } from '../domain/send-back-message'
import type { SubTask, Task } from '../domain/task-model'
import { evidenceDirOf, evidencePlaces, findProject, saveProject } from './acceptance-projects'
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

test('证据目录：旧设置读成空串且不改写；去空白存绝对路径；相对、控制字符、不是目录被拒', async () => {
  const { root, dataDir, draft, save } = await setup()
  try {
    const made = await save('a')
    const { id, evidenceDir } = made
    assert.equal(evidenceDir, '')
    // 默认位置只在用时算出，跟着项目根目录走。
    assert.equal(evidenceDirOf(made), join(root, 'a', '.qa', 'evidence'))
    assert.equal(evidenceDirOf({ ...made, root: '/moved' }), '/moved/.qa/evidence')
    assert.equal(evidenceDirOf({ ...made, evidenceDir: '/filled' }), '/filled')
    const file = join(dataDir, 'acceptance-projects.json')
    const old = (await readFile(file, 'utf8')).replace(/,\s*"evidenceDir": ""/, '')
    assert.ok(!old.includes('evidenceDir'))
    await writeFile(file, old)
    assert.equal((await readProjects(dataDir))[0].evidenceDir, '')
    assert.equal(await readFile(file, 'utf8'), old)

    const set = (value: string) =>
      saveProject(dataDir, { id, project: { ...draft, root: join(root, 'a'), evidenceDir: value } })
    assert.equal((await set(`\n ~/证据 甲 \n`)).evidenceDir, join(homedir(), '证据 甲'))
    assert.equal((await set(join(root, 'not', 'yet'))).evidenceDir, join(root, 'not', 'yet'))
    const before = await readFile(file, 'utf8')
    for (const bad of ['qa/evidence', '~bob/x', `${root}/a\tb`, draft.envFile]) {
      assert.equal(await codeOf(set(bad)), 'invalid', JSON.stringify(bad))
    }
    assert.equal(await readFile(file, 'utf8'), before)
    assert.equal((await set('  ')).evidenceDir, '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('过程文件位置：认得出只写这个项目，认不出列出全部有效目录，没有项目或设置损坏时三种消息不变', async () => {
  const { root, dataDir, draft } = await setup()
  try {
    const none = await evidencePlaces(dataDir, [])
    const add = async (name: string, evidenceDir: string) => {
      await mkdir(join(root, name), { recursive: true })
      const project = { ...draft, root: join(root, name), evidenceDir }
      return saveProject(dataDir, { project })
    }
    const acceptance = (name: string) => ({
      ref: `q@${'c'.repeat(40)}:cases/demo`,
      products: [`orca=${'a'.repeat(40)}`],
      workdir: join(root, name),
      by: '',
      at: ''
    })
    const dir = join(root, "证据 甲's")
    await add('mine', dir)
    await add('blank', '')
    await add('other', join(root, 'evidence-2'))

    const known = await evidencePlaces(dataDir, [acceptance('mine'), acceptance('mine'), null])
    assert.deepEqual([known.list, known.projects.map((p) => p.evidenceDir)], [false, [dir]])
    const knownText = evidenceLines(known).join('\n')
    assert.ok(knownText.includes(`${dir}/<用例名>/work/，不要提交`))
    assert.ok(knownText.endsWith(`--evidence-root '${dir.replace("'", "'\\''")}'`))

    for (const unrecognized of [[], [acceptance('nowhere')]]) {
      const all = await evidencePlaces(dataDir, unrecognized)
      assert.equal(all.list, true)
      assert.equal(all.projects.length, 3)
      const text = evidenceLines(all).join('\n')
      assert.ok(text.includes(`- ${join(root, 'other')} → '${join(root, 'evidence-2')}'`))
      const blank = join(root, 'blank')
      assert.ok(text.includes(`- ${blank} → '${join(blank, '.qa', 'evidence')}'`))
    }
    const several = await evidencePlaces(dataDir, [acceptance('mine'), acceptance('other')])
    assert.deepEqual([several.list, several.projects.length], [true, 2])

    const task: Task = {
      id: 't',
      key: 'T-1',
      title: 't',
      source: '',
      description: '',
      priority: 'medium',
      status: 'todo',
      planDate: null,
      dueDate: null,
      labels: [],
      assignee: null,
      assignHistory: [],
      activity: [],
      createdAt: '',
      updatedAt: ''
    }
    const sub: SubTask = {
      id: 's',
      key: 'T-1.1',
      title: 's',
      description: '',
      status: 'todo',
      stage: 'plan',
      assignee: null,
      assignHistory: [],
      activity: [],
      progress: null,
      dispatches: [],
      acceptance: null,
      createdAt: '',
      updatedAt: ''
    }
    const bodies = (evidence?: Awaited<ReturnType<typeof evidencePlaces>>) => {
      const context = { bot: 'b', scriptPath: '/s', evidence }
      return [
        buildAssignMessage(task, context).body,
        buildSubtaskMessage(task, sub, context).body,
        buildSendBackMessage({
          task,
          sub: null,
          ...context,
          acceptance: acceptance('mine'),
          cases: [],
          evidenceDir: '',
          marksPath: '',
          dispatches: []
        }).body
      ]
    }
    const plain = bodies()
    bodies(known).forEach((body, index) => {
      assert.equal(body, `${plain[index]}\n${knownText}`)
    })
    const unset = await evidencePlaces(dataDir, [acceptance('blank')])
    assert.deepEqual(
      [unset.list, unset.projects.map((p) => p.evidenceDir)],
      [false, [join(root, 'blank', '.qa', 'evidence')]]
    )
    assert.deepEqual(bodies(none), plain)

    await writeFile(join(dataDir, 'acceptance-projects.json'), '{ broken')
    assert.deepEqual(bodies(await evidencePlaces(dataDir, [acceptance('mine')])), plain)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
