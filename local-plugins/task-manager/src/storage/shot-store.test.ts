// 截图存储：路径越界、写失败回滚、删除不误伤。数据目录与图片目录都是临时目录。
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  afterEach,
  assert,
  beforeEach,
  mockHost,
  mountWorker,
  test,
  type TestWorker
} from 'orca/testing'
import * as main from '../worker'
import { errorCode } from '../type-guards'
import { DATA_DIR_ENV } from './task-file-store'

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  ),
  (character) => character.charCodeAt(0)
)

let root = ''
let data = ''
let images = ''
let worker: TestWorker
let previous: string | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'task-manager-shots-'))
  data = join(root, 'data')
  images = join(root, 'images')
  await mkdir(join(images, 'uploads'), { recursive: true })
  previous = process.env[DATA_DIR_ENV]
  process.env[DATA_DIR_ENV] = data
  main.setWorkerDeps({
    pluginDir: dirname(dirname(import.meta.dirname)),
    runOrca: async () => {
      throw new Error('不该执行 orca')
    }
  })
  worker = await mountWorker(main, {
    host: mockHost({ results: { 'storage.imagesDir': { path: images } } })
  })
})
afterEach(async () => {
  main.setWorkerDeps(null)
  await worker.deactivate()
  if (previous === undefined) {
    delete process.env[DATA_DIR_ENV]
  } else {
    process.env[DATA_DIR_ENV] = previous
  }
  await rm(root, { recursive: true, force: true })
})

async function upload(name: string): Promise<{ src: string; preview: string; name: string }> {
  await writeFile(join(images, 'uploads', name), PNG)
  return { src: `uploads/${name}`, preview: `uploads/${name}`, name }
}
const code = (expected: string) => (error: unknown) => errorCode(error) === expected
const list = (...path: string[]) => readdir(join(data, 'screenshots', ...path))
const saved = () => readFile(join(data, 'tasks.json'), 'utf8')

test('只收 uploads 下的普通图片文件', async () => {
  const task = await worker.request('tasks.create', { title: 'A', shots: [await upload('a.png')] })
  const before = await saved()
  const files = await list('T-1')
  await writeFile(join(root, 'outside.png'), PNG)
  await writeFile(join(images, 'x.png'), PNG)
  await writeFile(join(images, 'uploads', 'text.png'), 'not a picture')
  await symlink(join(root, 'outside.png'), join(images, 'uploads', 'link.png'))
  const kept = { id: task.shots?.[0]?.id ?? '' }
  const accepted: string[] = []
  for (const src of [
    '../x.png',
    'uploads/../x.png',
    join(root, 'outside.png'),
    'uploads/link.png',
    'uploads/text.png'
  ]) {
    const shots = [kept, await upload('b.png'), { src, preview: src, name: 'x' }]
    await worker.request('tasks.update', { id: task.id, patch: { shots } }).then(
      () => accepted.push(src),
      (error: unknown) => assert.equal(errorCode(error), 'invalid', src)
    )
  }
  assert.deepEqual(accepted, [])
  await assert.rejects(
    worker.request('tasks.update', { id: task.id, patch: { shots: [{ id: 'other' }] } }),
    code('invalid')
  )
  assert.equal(await saved(), before)
  assert.deepEqual(await list('T-1'), files)
})

test('任务数据写失败：已有截图与上传都在，不多出任何文件', async () => {
  const task = await worker.request('tasks.create', { title: 'A', shots: [await upload('a.png')] })
  const before = await saved()
  const files = await list('T-1')
  // 备份位置被目录占住：写 tasks.json 必然失败。
  await rm(join(data, 'tasks.json.bak'), { force: true })
  await mkdir(join(data, 'tasks.json.bak'))
  const added = await upload('b.png')
  await assert.rejects(worker.request('tasks.update', { id: task.id, patch: { shots: [added] } }))
  await assert.rejects(worker.request('tasks.create', { title: 'B', shots: [added] }))

  assert.equal(await saved(), before)
  assert.deepEqual(await list(), ['T-1'])
  assert.deepEqual(await list('T-1'), files)
  assert.deepEqual(await readdir(join(images, 'uploads')), ['b.png'])
})

test('删除任务：只删它和子任务的文件夹与副本，不跟链接', async () => {
  const create = async (title: string) =>
    worker.request('tasks.create', { title, shots: [await upload(`${title}.png`)] })
  const first = await create('t1')
  for (let seq = 2; seq <= 9; seq += 1) {
    await worker.request('tasks.create', { title: `filler${seq}` })
  }
  const tenth = await create('t10')
  const withSub = await worker.request('subtasks.create', {
    taskId: first.id,
    title: 's',
    shots: [await upload('s.png')]
  })
  const subId = withSub.subtasks?.[0]?.id ?? ''
  for (const [taskId, sub] of [
    [first.id, null],
    [first.id, subId],
    [tenth.id, null]
  ] as const) {
    await worker.request('shots.images', { taskId, subId: sub })
  }
  assert.deepEqual((await list()).sort(), ['T-1', 'T-1.1', 'T-10'])

  await worker.request('tasks.delete', { id: first.id })

  assert.deepEqual(await list(), ['T-10'])
  assert.deepEqual(await readdir(join(images, 'task-shots')), [tenth.id])

  // screenshots 整个换成链接：读、开、删都不碰链接指向的文件。
  const outside = join(root, 'outside')
  await mkdir(join(outside, 'T-10'), { recursive: true })
  const file = tenth.shots?.[0]?.file ?? ''
  await writeFile(join(outside, 'T-10', file), PNG)
  await rm(join(data, 'screenshots'), { recursive: true })
  await symlink(outside, join(data, 'screenshots'), 'junction')
  const id = tenth.shots?.[0]?.id ?? ''
  await assert.rejects(
    worker.request('shots.open', { taskId: tenth.id, subId: null, id }),
    code('shot_missing')
  )
  await worker.request('tasks.delete', { id: tenth.id })
  assert.deepEqual(await readdir(join(outside, 'T-10')), [file])
})
