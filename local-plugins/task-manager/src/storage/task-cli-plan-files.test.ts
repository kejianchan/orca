// 子任务多文件方案：真实起命令进程，再经 worker 读回与打开（打开只记录路径）。目录一律是临时的。
import { execFile } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, assert, beforeEach, mountWorker, test, type TestWorker } from 'orca/testing'
import { addSubtask } from '../domain/subtask-rules'
import { createTask, validateInput } from '../domain/task-rules'
import type { SubPlan } from '../domain/task-model'
import { errorCode } from '../type-guards'
import * as main from '../worker'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'

const PLUGIN_DIR = dirname(dirname(import.meta.dirname))
const SCRIPT = join(PLUGIN_DIR, 'bin', 'task.mjs')
/** 0.13.0 的发布提交。 */
const OLD_COMMIT = 'f8e4f9270'
/** 1×1 png 的文件头与 IHDR。 */
const PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137
])

let dir = ''
let files = ''
let store: TaskFileStore
let worker: TestWorker
let opened: string[] = []
let savedDataDir: string | undefined

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'task-manager-plan-')))
  files = join(dir, 'files')
  await mkdir(files)
  savedDataDir = process.env[DATA_DIR_ENV]
  process.env[DATA_DIR_ENV] = dir
  store = createTaskFileStore({ dataDir: dir })
  const input = validateInput({ title: '父' })
  assert.ok(input.ok)
  if (input.ok) {
    let task = createTask(input.value, { id: 't', seq: 1, now: '' })
    for (const id of ['s1', 's2']) {
      const added = addSubtask(task, { title: id }, { id, now: '', by: '主人' })
      task = added.ok ? added.task : task
    }
    await store.transact((d) => ({ data: { ...d, nextSeq: 2, tasks: [task] }, result: null }))
  }
  opened = []
  main.setWorkerDeps({
    pluginDir: PLUGIN_DIR,
    openFile: async (path) => {
      opened.push(path)
    }
  })
  worker = await mountWorker(main)
})
afterEach(async () => {
  main.setWorkerDeps(null)
  await worker.deactivate()
  if (savedDataDir === undefined) {
    delete process.env[DATA_DIR_ENV]
  } else {
    process.env[DATA_DIR_ENV] = savedDataDir
  }
  await rm(dir, { recursive: true, force: true })
})

type Ran = { code: number; stdout: string; stderr: string }

function run(command: string, args: string[]): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 30_000 }, (error, stdout, stderr) =>
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout,
        stderr
      })
    )
  })
}
const cli = (...args: string[]): Promise<Ran> => run('node', [SCRIPT, ...args])

async function put(name: string, content: string | Uint8Array): Promise<string> {
  const path = join(files, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  return path
}
const planOf = async (index = 0): Promise<SubPlan | null | undefined> =>
  (await store.read()).tasks[0].subtasks?.[index].plan
const pathsOf = async (index = 0): Promise<string[]> =>
  (await planOf(index))?.files?.map((f) => f.path) ?? []
const idOf = async (path: string): Promise<string> =>
  (await planOf())?.files?.find((f) => f.path === path)?.id ?? 'none'
const request = async (fileId: string, kind: 'planFile' | 'openPlanFile') =>
  worker.request(`subtasks.${kind}`, { taskId: 't', subId: 's1', fileId })
const contentOf = async (path: string): Promise<string> => {
  const read = await worker.request('subtasks.planFile', {
    taskId: 't',
    subId: 's1',
    fileId: await idOf(path)
  })
  return read.kind === 'text' ? read.content : ''
}
const rejects = (promise: Promise<unknown>, code: string): Promise<void> =>
  assert.rejects(promise, (e: unknown) => errorCode(e) === code)

/** 数据目录里除原文件外的全部内容，用来核对「一字不变、不留临时文件」。 */
async function snapshot(folder = dir): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (/^(?:files$|acceptance-link|dispatch-accept)|\.bak$/.test(entry.name)) {
      continue
    }
    if (entry.isDirectory()) {
      out.push(`${path}/`, ...(await snapshot(path)))
    } else {
      out.push(`${path}:${(await readFile(path)).join()}`)
    }
  }
  return out.sort()
}

test('追加、更新保序；目录展开跳过隐藏项与软链接；按路径与目录移除', async () => {
  const a = await put('a.md', 'A1')
  const b = await put('b.md', 'B')
  const png = await put('ui/list.PNG', PNG)
  assert.equal((await cli('plan', 'T-1.1', '--file', a, b, a)).code, 0)
  assert.equal((await cli('plan', 'T-1.1', '--file', png, '--file', b)).code, 0)
  await put('a.md', 'A2')
  assert.equal((await cli('plan', 'T-1.1', '--file', join(files, 'ui', '..', 'a.md'))).code, 0)
  assert.deepEqual(await pathsOf(), [a, b, png])
  assert.equal(await contentOf(a), 'A2')
  assert.equal(await readFile(join(dir, 'plans', 's1.md'), 'utf8'), 'A2')

  await put('.plan/z.md', 'Z')
  await put('.plan/sub/y.md', 'Y')
  await put('.plan/.hidden.md', 'h')
  await put('.plan/node_modules/n.md', 'n')
  await put('.plan/doc.pdf', '%PDF-1.4')
  await symlink(a, join(files, '.plan/link.md'))
  const ran = await cli('plan', 'T-1.2', '--file', join(files, '.plan'))
  assert.equal(ran.code, 0, ran.stderr)
  assert.ok(ran.stdout.includes('doc.pdf'), ran.stdout)
  assert.deepEqual(await pathsOf(1), [join(files, '.plan/sub/y.md'), join(files, '.plan/z.md')])

  await rm(b)
  await cli('plan', 'T-1.1', '--remove', '--file', b, join(files, 'never.md'))
  await cli('plan', 'T-1.1', '--remove', '--file', join(files, 'ui'))
  assert.deepEqual(await pathsOf(), [a])
  assert.equal((await readdir(join(dir, 'plans', 's1'))).length, 1)
  const before = await snapshot()
  assert.equal((await cli('plan', 'T-1.1', '--remove', '--file', b)).code, 0)
  assert.deepEqual(await snapshot(), before)
  await cli('plan', 'T-1.1', '--remove', '--file', a)
  assert.equal(await planOf(), null)
})

test('任一项不合格或超限全部不登记；--text 只有路径时拒绝', async () => {
  const good = await put('good.md', 'g')
  await cli('plan', 'T-1.1', '--text', '说明')
  const before = await snapshot()
  const oversized = new Uint8Array(8_388_609)
  oversized.set(PNG)
  const bad = [
    await put('empty.md', ''),
    await put('doc.pdf', '%PDF-1.4'),
    await put('fake.png', 'not an image'),
    await put('binary.md', new Uint8Array([0x61, 0xff])),
    await put('big.md', 'a'.repeat(1_048_577)),
    await put('big.png', oversized),
    join(files, 'none.md')
  ]
  for (const path of bad) {
    const ran = await cli('plan', 'T-1.1', '--file', good, path)
    assert.equal(ran.code, 2, `${path} ${ran.stderr}`)
  }
  const many = await Promise.all(Array.from({ length: 50 }, (_, i) => put(`many/${i}.md`, 'x')))
  assert.equal((await cli('plan', 'T-1.1', '--file', ...many)).code, 2)
  for (const text of ['/a/b.md', ' ~/a \n\n ./b \r\n../c ', 'file:///a', 'C:\\a\\b.md']) {
    const ran = await cli('plan', 'T-1.1', '--text', text)
    assert.deepEqual([ran.code, ran.stderr.includes('--file')], [2, true], text)
  }
  assert.deepEqual(await snapshot(), before)
  assert.equal((await cli('plan', 'T-1.1', '--text', '参考 /Users/a/spec.md')).code, 0)
  assert.equal((await planOf())?.files?.length, 1)
})

test('目录超过 50 个可登记文件立即失败且数据不变，50 个可登记', async () => {
  const folder = join(files, 'full')
  await Promise.all(Array.from({ length: 50 }, (_, i) => put(`full/${i + 10}.md`, 'x')))
  const extra = await put('full/99.md', 'x')
  // 排在超限之后的坏文件不该被读到。
  await put('full/zz.pdf', '%PDF-1.4')
  const before = await snapshot()
  const ran = await cli('plan', 'T-1.1', '--file', folder)
  assert.equal(ran.code, 2, ran.stderr)
  assert.ok(ran.stderr.includes('50') && ran.stderr.includes(folder), ran.stderr)
  assert.ok(!ran.stderr.includes('zz.pdf'), ran.stderr)
  assert.deepEqual(await snapshot(), before)
  await rm(extra)
  const full = await cli('plan', 'T-1.1', '--file', folder, join(folder, '10.md'))
  assert.equal(full.code, 0, full.stderr)
  assert.equal((await planOf())?.files?.length, 50)
})

test('聊天临时目录里的文件整条拒收，已有登记和存档不变；旧登记可移除', async () => {
  const spec = await put('spec.md', 'S')
  await cli('plan', 'T-1.1', '--file', spec)
  const chat = `chat-scratch/${'0123456789abcdef'.repeat(2)}`
  const temp = await put(`${chat}/guide.md`, 'G')
  const fresh = await put('fresh.md', 'F')
  const out = join(files, 'out.md')
  await symlink(temp, out)
  const back = join(files, chat, 'back.md')
  await symlink(spec, back)
  const linkedDir = join(files, 'linked-dir')
  await symlink(join(files, chat), linkedDir)
  const before = await snapshot()
  for (const given of [
    [temp],
    [fresh, temp],
    [join(files, chat)],
    [join(files, 'chat-scratch')],
    [files],
    [out],
    [back],
    [linkedDir]
  ]) {
    const ran = await cli('plan', 'T-1.1', '--file', ...given)
    assert.equal(ran.code, 2, `${given.join('、')} ${ran.stderr}`)
    assert.ok(
      ran.stderr.includes(
        '：这是聊天临时目录里的文件，不是正式方案。请登记按项目规范写的 spec 和原型；给主人看的导读、汇报留在消息里'
      ),
      ran.stderr
    )
    assert.deepEqual(await snapshot(), before, given.join('、'))
  }

  // 旧版登记过的：直接改数据里的路径造出来。
  const data = await readFile(store.filePath, 'utf8')
  await writeFile(store.filePath, data.replaceAll(JSON.stringify(spec), JSON.stringify(temp)))
  await rm(temp)
  assert.equal((await cli('plan', 'T-1.1', '--remove', '--file', temp)).code, 0)
  assert.equal(await planOf(), null)

  const plain = await put('chat-scratch/notes/spec.md', 'N')
  const ran = await cli('plan', 'T-1.1', '--file', plain, spec)
  assert.equal(ran.code, 0, ran.stderr)
  assert.deepEqual(await pathsOf(), [plain, spec])
})

test('--text 带空白的行只有磁盘上确实存在才算路径', async () => {
  const spaced = await put('my spec.md', 'x')
  for (const text of [spaced, `${spaced}\n/a/b.md`, `file://${spaced.replaceAll(' ', '%20')}`]) {
    assert.equal((await cli('plan', 'T-1.1', '--text', text)).code, 2, text)
  }
  for (const text of [
    '/review 请重做',
    '/usr/local/bin 下的脚本要改',
    '~/没有 这个',
    '/a/b.md\n/x y'
  ]) {
    const ran = await cli('plan', 'T-1.1', '--text', text)
    assert.equal(ran.code, 0, `${text} ${ran.stderr}`)
  }
})

test('目录里跳过的文件最多逐个列 50 条，其余只报数量', async () => {
  const folder = join(files, 'bin')
  await Promise.all(Array.from({ length: 53 }, (_, i) => put(`bin/${i + 10}.pdf`, '%PDF-')))
  const failed = await cli('plan', 'T-1.1', '--file', folder)
  await put('bin/ok.md', 'x')
  const done = await cli('plan', 'T-1.1', '--file', folder)
  assert.deepEqual([failed.code, done.code], [2, 0])
  for (const output of [failed.stderr, done.stdout]) {
    assert.equal(output.split('.pdf（').length - 1, 50, output)
    assert.ok(output.includes('另有 3 个文件也跳过了'), output)
  }
})

test('写失败时追加、更新、移除、删除都保持原样且不留临时文件', async () => {
  const a = await put('a.md', 'A1')
  await cli('plan', 'T-1.1', '--file', a, await put('b.md', 'B'))
  await put('a.md', 'A2')
  const c = await put('c.md', 'C')
  const before = await snapshot()

  // 备份位置被目录占住：tasks.json 写不进去。
  const bak = `${store.filePath}.bak`
  await rm(bak, { force: true })
  await mkdir(bak)
  for (const args of [['--file', c], ['--file', a], ['--remove', '--file', a], ['--remove']]) {
    assert.equal((await cli('plan', 'T-1.1', ...args)).code, 1, args.join(' '))
    assert.deepEqual(await snapshot(), before, args.join(' '))
  }
  await rejects(worker.request('subtasks.delete', { taskId: 't', subId: 's1' }), 'io')
  assert.deepEqual(await snapshot(), before)
  await rm(bak, { recursive: true })

  // 旧版镜像落位失败：数据退回，新版本存档撤掉。
  const mirror = join(dir, 'plans', 's1.md')
  await rm(mirror)
  await mkdir(mirror)
  const blocked = await snapshot()
  for (const args of [
    ['--file', c],
    ['--file', a],
    ['--remove', '--file', a]
  ]) {
    assert.equal((await cli('plan', 'T-1.1', ...args)).code, 1, args.join(' '))
    assert.deepEqual(await snapshot(), blocked, args.join(' '))
  }
})

test('打开只按编号：原文件、软链接与目录改开存档，脚本和文字说明拒绝', async () => {
  const spec = await put('sub/spec.md', 'v1')
  const script = await put('run.sh', 'echo')
  const linkTarget = await put('other.md', 'other')
  const linked = join(files, 'linked.md')
  await symlink(linkTarget, linked)
  await cli('plan', 'T-1.1', '--file', spec, script, linked)
  await cli('plan', 'T-1.1', '--text', '说明')
  const specId = await idOf(spec)

  await request(specId, 'openPlanFile')
  assert.equal(opened.at(-1), spec)
  const openedArchive = async (fileId: string, content: string): Promise<void> => {
    await request(fileId, 'openPlanFile')
    const target = opened.at(-1) ?? ''
    assert.ok(target.startsWith(join(dir, 'plans', 's1')) && target.endsWith('.md'), target)
    assert.equal(await readFile(target, 'utf8'), content)
  }
  await openedArchive(await idOf(linked), 'other')
  await rm(spec)
  await openedArchive(specId, 'v1')
  await symlink(linkTarget, spec)
  await openedArchive(specId, 'v1')
  await rm(spec)
  await mkdir(spec)
  await openedArchive(specId, 'v1')
  // 上级目录换成软链接。
  await rm(join(files, 'sub'), { recursive: true })
  await put('elsewhere/spec.md', 'evil')
  await symlink(join(files, 'elsewhere'), join(files, 'sub'))
  await openedArchive(specId, 'v1')

  const count = opened.length
  for (const fileId of ['nope', linkTarget, '../s1', 'legacy']) {
    await rejects(request(fileId, 'openPlanFile'), 'not_found')
  }
  await rejects(request(await idOf(script), 'openPlanFile'), 'unsupported')
  await rejects(request(await idOf(''), 'openPlanFile'), 'unsupported')
  assert.equal(opened.length, count)

  main.setWorkerDeps({ pluginDir: PLUGIN_DIR, openFile: () => Promise.reject(new Error('x')) })
  await rejects(request(specId, 'openPlanFile'), 'open_failed')
})

test('删除子任务与父任务清掉全部存档，原文件不动', async () => {
  const a = await put('a.md', 'A')
  const png = await put('x.png', PNG)
  await cli('plan', 'T-1.1', '--file', a, png)
  await cli('plan', 'T-1.2', '--file', a, png)
  await worker.request('subtasks.delete', { taskId: 't', subId: 's1' })
  assert.deepEqual(await readdir(join(dir, 'plans')), ['s2', 's2.md'])
  await worker.request('tasks.delete', { id: 't' })
  assert.deepEqual(await readdir(join(dir, 'plans')), [])
  assert.deepEqual([await readFile(a, 'utf8'), (await readFile(png)).join()], ['A', PNG.join()])
})

test('图片复制到宿主图片目录；gif 与旧宿主给原因；移除时连副本删掉', async () => {
  const png = await put('x.png', PNG)
  const gif = await put('y.gif', 'GIF89a\u0001\u0000')
  await cli('plan', 'T-1.1', '--file', png, gif)
  const images = join(dir, 'images')
  const mount = async (has: boolean): Promise<void> => {
    await worker.deactivate()
    worker = await mountWorker({
      ...main,
      default: (orca: Parameters<typeof main.default>[0]) =>
        main.default({
          ...orca,
          host: {
            ...orca.host,
            has: (name: string) => (name === 'storage.imagesDir' ? has : orca.host.has(name)),
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only stand-in for a host method newer than the generated types.
            call: (async () => ({ path: images })) as unknown as typeof orca.host.call
          }
        })
    })
  }
  const view = async (path: string) => request(await idOf(path), 'planFile')
  await mount(false)
  const old = await view(png)
  assert.ok(old && 'reason' in old && old.reason.includes('Orca'))
  await mount(true)
  const shown = await view(png)
  assert.ok(shown && 'src' in shown)
  if (shown && 'src' in shown) {
    assert.equal((await readFile(join(images, shown.src))).join(), PNG.join())
  }
  const animated = await view(gif)
  assert.ok(animated && 'reason' in animated)
  await cli('plan', 'T-1.1', '--remove', '--file', png)
  assert.deepEqual(await readdir(join(images, 'plans', 's1')), [])
})

test('0.13.0 的真实命令读写新数据：不判损坏，改状态保留多文件，重登与取消按旧版结果', async () => {
  const old = join(dir, 'old-bin')
  await mkdir(old)
  for (const name of ['task.mjs', 'task-data.mjs', 'task-gate.mjs']) {
    const spec = `${OLD_COMMIT}:local-plugins/task-manager/bin/${name}`
    const shown = await run('git', ['-C', PLUGIN_DIR, 'show', spec])
    assert.equal(shown.code, 0, shown.stderr)
    await writeFile(join(old, name), shown.stdout)
  }
  const oldCli = async (...args: string[]): Promise<void> => {
    const ran = await run('node', [join(old, 'task.mjs'), ...args])
    assert.equal(ran.code, 0, ran.stderr)
  }
  const a = await put('a.md', 'A')
  const png = await put('x.png', PNG)
  await cli('plan', 'T-1.1', '--file', a, png)
  await cli('plan', 'T-1.2', '--file', png)
  assert.ok((await readFile(join(dir, 'plans', 's2.md'), 'utf8')).includes(png))

  await oldCli('show', 'T-1')
  await oldCli('status', 'T-1.1', 'doing')
  assert.deepEqual(await pathsOf(), [a, png])

  const next = await put('new.md', 'NEW')
  await oldCli('plan', 'T-1.1', '--file', next)
  const listed = await worker.request('subtasks.plan', { taskId: 't', subId: 's1' })
  assert.deepEqual(
    listed.plan?.files.map((f) => [f.id, f.path]),
    [['legacy', next]]
  )
  await cli('plan', 'T-1.1', '--file', a)
  assert.deepEqual(await pathsOf(), [next, a])
  assert.equal(await contentOf(next), 'NEW')
  assert.equal((await readdir(join(dir, 'plans', 's1'))).length, 2)

  await oldCli('plan', 'T-1.2', '--remove')
  assert.equal(await planOf(1), null)
  assert.equal((await store.read()).schemaVersion, 2)
})

test('files 类型写坏或编号越界：两端都按损坏处理且不覆盖', async () => {
  await cli('plan', 'T-1.1', '--text', 'p')
  const good = await readFile(store.filePath, 'utf8')
  const item = { id: 'a', kind: 'text', path: '', by: '', at: '' }
  for (const bad of [{}, [{ ...item, kind: 'x' }], [{ ...item, id: '../x' }], [item, item]]) {
    const data = JSON.parse(good)
    data.tasks[0].subtasks[0].plan.files = bad
    const text = JSON.stringify(data)
    await writeFile(store.filePath, text)
    await assert.rejects(store.read())
    assert.equal((await cli('plan', 'T-1.1', '--text', 'q')).code, 1)
    assert.equal(await readFile(store.filePath, 'utf8'), text)
  }
})
