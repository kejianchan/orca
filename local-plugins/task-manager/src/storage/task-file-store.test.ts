import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { createTask, validateInput } from '../domain/task-rules'
import { LOCK_SUFFIX } from './file-lock'
import {
  DATA_DIR_ENV,
  StoreError,
  createTaskFileStore,
  resolveDataDir,
  type TaskFileStore
} from './task-file-store'
import type { TaskFile } from '../domain/task-model'

let dir = ''
let store: TaskFileStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-test-'))
  store = createTaskFileStore({ dataDir: join(dir, 'data') })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function add(data: TaskFile, title: string): { data: TaskFile; result: string } {
  const v = validateInput({ title })
  if (!v.ok) {
    throw new Error(v.message)
  }
  const t = createTask(v.value, {
    id: `id${data.nextSeq}`,
    seq: data.nextSeq,
    now: '2026-12-22T00:00:00.000Z'
  })
  return { data: { ...data, nextSeq: data.nextSeq + 1, tasks: [...data.tasks, t] }, result: t.key }
}

test('文件不存在时返回空数据，且不创建文件', async () => {
  const data = await store.read()
  assert.deepEqual(data, { schemaVersion: 2, nextSeq: 1, tasks: [] })
  await assert.rejects(readFile(store.filePath, 'utf8'))
})

test('写入后可读回，缩进 JSON，目录自动创建，无遗留 .tmp', async () => {
  assert.equal(await store.transact((d) => add(d, '第一条')), 'T-1')
  assert.equal(await store.transact((d) => add(d, '第二条')), 'T-2')
  const data = await store.read()
  assert.equal(data.tasks.length, 2)
  assert.equal(data.nextSeq, 3)
  const raw = JSON.parse(await readFile(store.filePath, 'utf8'))
  assert.equal(raw.schemaVersion, 2)
  assert.equal(raw.tasks[1].key, 'T-2')
  const files = await readdir(store.dataDir)
  assert.ok(!files.includes('tasks.json.tmp'))
})

test('每次写前把旧文件复制为 .bak（保留 1 份）', async () => {
  await store.transact((d) => add(d, 'A'))
  assert.ok(!(await readdir(store.dataDir)).includes('tasks.json.bak'))
  await store.transact((d) => add(d, 'B'))
  const bak = JSON.parse(await readFile(`${store.filePath}.bak`, 'utf8'))
  assert.equal(bak.tasks.length, 1)
  await store.transact((d) => add(d, 'C'))
  const bak2 = JSON.parse(await readFile(`${store.filePath}.bak`, 'utf8'))
  assert.equal(bak2.tasks.length, 2)
})

test('删除不回收 key：nextSeq 只增不减', async () => {
  await store.transact((d) => add(d, 'A'))
  await store.transact((d) => ({ data: { ...d, tasks: [] }, result: null }))
  assert.equal(await store.transact((d) => add(d, 'B')), 'T-2')
})

test('损坏的 JSON：读取报 corrupt，写入被拒绝且不覆盖原文件', async () => {
  await mkdir(store.dataDir, { recursive: true })
  await writeFile(store.filePath, '{ not json', 'utf8')
  await assert.rejects(
    store.read(),
    (e: unknown) => e instanceof StoreError && e.code === 'corrupt'
  )
  await assert.rejects(
    store.transact((d) => add(d, 'X')),
    (e: unknown) => e instanceof StoreError && e.code === 'corrupt'
  )
  assert.equal(await readFile(store.filePath, 'utf8'), '{ not json')
  assert.ok(!(await readdir(store.dataDir)).includes('tasks.json.bak'))
})

test('结构不对（任务缺字段）同样按损坏处理', async () => {
  await mkdir(store.dataDir, { recursive: true })
  await writeFile(
    store.filePath,
    JSON.stringify({ schemaVersion: 1, nextSeq: 2, tasks: [{ id: 1 }] }),
    'utf8'
  )
  await assert.rejects(
    store.read(),
    (e: unknown) => e instanceof StoreError && e.code === 'corrupt'
  )
})

test('schemaVersion 比插件新：拒绝读写', async () => {
  await mkdir(store.dataDir, { recursive: true })
  await writeFile(
    store.filePath,
    JSON.stringify({ schemaVersion: 99, nextSeq: 1, tasks: [] }),
    'utf8'
  )
  await assert.rejects(
    store.read(),
    (e: unknown) => e instanceof StoreError && e.code === 'unsupported'
  )
})

test('transact 回调抛错时不写盘', async () => {
  await store.transact((d) => add(d, 'A'))
  const before = await readFile(store.filePath, 'utf8')
  await assert.rejects(
    store.transact(() => {
      throw new Error('boom')
    })
  )
  assert.equal(await readFile(store.filePath, 'utf8'), before)
})

test('并发写入被串行化，不丢任务、key 不重复', async () => {
  const keys = await Promise.all([1, 2, 3, 4, 5].map((n) => store.transact((d) => add(d, `t${n}`))))
  assert.equal(new Set(keys).size, 5)
  assert.equal((await store.read()).tasks.length, 5)
})

test('nextSeq 偏小时按已有 key 修正', async () => {
  await mkdir(store.dataDir, { recursive: true })
  const v = validateInput({ title: 'x' })
  assert.ok(v.ok)
  if (v.ok) {
    const t = createTask(v.value, { id: 'a', seq: 7, now: '2026-12-22T00:00:00.000Z' })
    await writeFile(
      store.filePath,
      JSON.stringify({ schemaVersion: 1, nextSeq: 2, tasks: [t] }),
      'utf8'
    )
  }
  assert.equal((await store.read()).nextSeq, 8)
})

test('数据目录：各平台默认路径与环境变量覆盖', () => {
  assert.equal(
    resolveDataDir({ env: {}, platform: 'darwin', home: '/Users/me' }),
    '/Users/me/Library/Application Support/orca/task-manager'
  )
  assert.equal(
    resolveDataDir({ env: { APPDATA: '/AppData' }, platform: 'win32', home: '/h' }),
    '/AppData/orca/task-manager'
  )
  assert.equal(
    resolveDataDir({ env: { XDG_CONFIG_HOME: '/xdg' }, platform: 'linux', home: '/h' }),
    '/xdg/orca/task-manager'
  )
  assert.equal(
    resolveDataDir({ env: {}, platform: 'linux', home: '/h' }),
    '/h/.config/orca/task-manager'
  )
  assert.equal(
    resolveDataDir({ env: { [DATA_DIR_ENV]: '/tmp/x' }, platform: 'darwin', home: '/h' }),
    '/tmp/x'
  )
})

const V1_TASK = {
  id: 'a',
  key: 'T-1',
  title: '旧任务',
  source: '张三',
  description: 'd',
  priority: 'high',
  status: 'doing',
  planDate: null,
  dueDate: '2026-12-30',
  labels: ['x'],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z'
}

test('v1 数据迁移：补 assignee / assignHistory / activity 默认值，旧字段不丢，写回后是 v2', async () => {
  await mkdir(store.dataDir, { recursive: true })
  await writeFile(
    store.filePath,
    JSON.stringify({
      schemaVersion: 1,
      nextSeq: 2,
      tasks: [V1_TASK, { ...V1_TASK, id: 'b', key: 'T-2' }]
    }),
    'utf8'
  )
  const data = await store.read()
  assert.equal(data.schemaVersion, 2)
  for (const t of data.tasks) {
    assert.equal(t.assignee, null)
    assert.deepEqual(t.assignHistory, [])
    assert.deepEqual(t.activity, [])
  }
  assert.equal(data.tasks[0].title, '旧任务')
  assert.deepEqual(data.tasks[0].labels, ['x'])
  assert.equal(data.tasks[0].dueDate, '2026-12-30')
  await store.transact((d) => ({ data: d, result: null }))
  const onDisk = JSON.parse(await readFile(store.filePath, 'utf8'))
  assert.equal(onDisk.schemaVersion, 2)
  assert.equal(onDisk.tasks[1].assignee, null)
})

test('v2 数据里 assignee 等字段类型不对按损坏处理', async () => {
  await mkdir(store.dataDir, { recursive: true })
  await writeFile(
    store.filePath,
    JSON.stringify({
      schemaVersion: 2,
      nextSeq: 2,
      tasks: [{ ...V1_TASK, assignee: 5, assignHistory: [], activity: [] }]
    }),
    'utf8'
  )
  await assert.rejects(
    store.read(),
    (e: unknown) => e instanceof StoreError && e.code === 'corrupt'
  )
})

test('残留的过期锁（持锁进程已不存在）会被接管', async () => {
  await mkdir(store.dataDir, { recursive: true })
  const lock = `${store.filePath}${LOCK_SUFFIX}`
  await writeFile(lock, JSON.stringify({ pid: 99999999, token: 'dead', at: Date.now() }), 'utf8')
  assert.equal(await store.transact((d) => add(d, 'A')), 'T-1')
  assert.ok(!(await readdir(store.dataDir)).includes('tasks.json.lock'))
})

test('残留的过期锁（锁龄超限、内容不完整）会被接管', async () => {
  await mkdir(store.dataDir, { recursive: true })
  const lock = `${store.filePath}${LOCK_SUFFIX}`
  const old = createTaskFileStore({ dataDir: store.dataDir, lock: { staleMs: 50 } })
  await writeFile(lock, JSON.stringify({ pid: 1, token: 'old', at: Date.now() - 60_000 }), 'utf8')
  assert.equal(await old.transact((d) => add(d, 'A')), 'T-1')
  await writeFile(lock, '{', 'utf8')
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(await old.transact((d) => add(d, 'B')), 'T-2')
})

test('锁被活着的进程持有：等待超时报错，不写盘', async () => {
  await mkdir(store.dataDir, { recursive: true })
  const lock = `${store.filePath}${LOCK_SUFFIX}`
  await writeFile(lock, JSON.stringify({ pid: 1, token: 'live', at: Date.now() }), 'utf8')
  const impatient = createTaskFileStore({
    dataDir: store.dataDir,
    lock: { waitMs: 150, isAlive: () => true }
  })
  await assert.rejects(
    impatient.transact((d) => add(d, 'A')),
    (e: unknown) => e instanceof StoreError && e.code === 'io' && e.message.includes('占用')
  )
  await assert.rejects(readFile(store.filePath, 'utf8'))
  assert.ok((await readdir(store.dataDir)).includes('tasks.json.lock'))
})
