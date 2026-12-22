// worker 处理器：数据目录用环境变量指向临时目录，绝不写真实用户文件。
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, mountWorker, test, type TestWorker } from 'orca/testing'
import * as main from './worker'
import { DATA_DIR_ENV } from './storage/task-file-store'

let dir = ''
let worker: TestWorker | undefined
let previous: string | undefined

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-worker-'))
  previous = process.env[DATA_DIR_ENV]
  process.env[DATA_DIR_ENV] = dir
  worker = await mountWorker(main)
})
afterEach(async () => {
  await worker?.deactivate()
  if (previous === undefined) {
    delete process.env[DATA_DIR_ENV]
  } else {
    process.env[DATA_DIR_ENV] = previous
  }
  await rm(dir, { recursive: true, force: true })
})

function w(): TestWorker {
  if (!worker) {
    throw new Error('worker not mounted')
  }
  return worker
}

test('空数据：列表为空，不创建文件', async () => {
  assert.deepEqual(await w().request('tasks.list'), { tasks: [] })
  await assert.rejects(readFile(join(dir, 'tasks.json'), 'utf8'))
})

test('新建：默认中 / 待处理，key 递增，推送 tasks.changed，写入文件', async () => {
  const a = await w().request('tasks.create', {
    title: '订单导出',
    source: '张三',
    priority: 'high',
    dueDate: '2026-12-30'
  })
  assert.equal(a.key, 'T-1')
  assert.equal(a.status, 'todo')
  assert.equal(a.priority, 'high')
  assert.equal(a.createdAt, a.updatedAt)
  const b = await w().request('tasks.create', { title: '报表合计' })
  assert.equal(b.key, 'T-2')
  assert.equal(b.priority, 'medium')
  assert.deepEqual(
    w().posts.map((p) => p.event),
    ['tasks.changed', 'tasks.changed']
  )
  assert.deepEqual(w().posts[1].payload, { count: 2 })
  const onDisk = JSON.parse(await readFile(join(dir, 'tasks.json'), 'utf8'))
  assert.equal(onDisk.tasks.length, 2)
  assert.equal(onDisk.nextSeq, 3)
  assert.equal((await w().request('tasks.list')).tasks.length, 2)
})

test('校验失败：code invalid + 中文提示，不写盘', async () => {
  await assert.rejects(w().request('tasks.create', { title: '' }), (e: unknown) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    const err = e as { code?: string; message: string }
    return err.code === 'invalid' && err.message.includes('请填写标题')
  })
  await assert.rejects(
    w().request('tasks.create', { title: 'x', dueDate: '2026-13-40' }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'invalid'
  )
  await assert.rejects(
    w().request('tasks.create', { title: 'x', planDate: '2026-12-26', dueDate: '2026-12-25' }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'invalid'
  )
  await assert.rejects(readFile(join(dir, 'tasks.json'), 'utf8'))
  assert.deepEqual(w().posts, [])
})

test('更新：刷新 updatedAt，createdAt 不变；不存在的 id 报 not_found', async () => {
  const t = await w().request('tasks.create', { title: '订单导出', source: '张三' })
  await new Promise((r) => setTimeout(r, 5))
  const u = await w().request('tasks.update', {
    id: t.id,
    patch: { source: '李四', description: '补充说明' }
  })
  assert.equal(u.source, '李四')
  assert.equal(u.description, '补充说明')
  assert.equal(u.createdAt, t.createdAt)
  assert.notEqual(u.updatedAt, t.updatedAt)
  assert.equal(u.title, '订单导出')
  await assert.rejects(
    w().request('tasks.update', { id: 'nope', patch: { title: 'x' } }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'not_found'
  )
  await assert.rejects(
    w().request('tasks.update', { id: t.id, patch: { title: ' ' } }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'invalid'
  )
})

test('改状态与删除', async () => {
  const t = await w().request('tasks.create', { title: 'A' })
  const s = await w().request('tasks.setStatus', { id: t.id, status: 'doing' })
  assert.equal(s.status, 'doing')
  assert.notEqual(s.updatedAt, undefined)
  await assert.rejects(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    w().request('tasks.setStatus', { id: t.id, status: 'x' as never }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'invalid'
  )
  assert.deepEqual(await w().request('tasks.delete', { id: t.id }), { ok: true })
  assert.deepEqual((await w().request('tasks.list')).tasks, [])
  await assert.rejects(
    w().request('tasks.delete', { id: t.id }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'not_found'
  )
  const next = await w().request('tasks.create', { title: 'B' })
  assert.equal(next.key, 'T-2')
})

test('数据文件损坏：list 返回错误提示，写操作被拒绝且文件不变', async () => {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(join(dir, 'tasks.json'), 'garbage', 'utf8')
  const listed = await w().request('tasks.list')
  assert.deepEqual(listed.tasks, [])
  assert.ok(listed.error?.includes('损坏'))
  await assert.rejects(
    w().request('tasks.create', { title: 'x' }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'corrupt'
  )
  assert.equal(await readFile(join(dir, 'tasks.json'), 'utf8'), 'garbage')
})

test('没有被宿主拒绝的调用', async () => {
  await w().request('tasks.create', { title: 'x' })
  assert.deepEqual(w().refusals, [])
})
