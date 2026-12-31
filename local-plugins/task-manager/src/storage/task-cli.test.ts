// bin/task.mjs 回写命令：用系统 node 真实起进程，数据目录一律是临时目录。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { createTask, validateInput } from '../domain/task-rules'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'
import { writeFutureReviewSince } from './task-cli-gate.fixture'
import { LOCK_SUFFIX } from './file-lock'
import { registrationOf, writeFakeRun } from './task-cli-gate.fixture'
import type { TaskFile } from '../domain/task-model'

const SCRIPT = join(dirname(dirname(import.meta.dirname)), 'bin', 'task.mjs')

let dir = ''
let store: TaskFileStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-cli-'))
  store = createTaskFileStore({ dataDir: dir })
  await writeFutureReviewSince(dir)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

type Ran = { code: number; stdout: string; stderr: string }

function cli(args: string[]): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      'node',
      [SCRIPT, ...args],
      { timeout: 30_000, env: { ...process.env, [DATA_DIR_ENV]: dir } },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          stderr
        })
      }
    )
  })
}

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

test('status：改状态并记录回写人 / 时间 / 旧新状态 / 说明，刷新 updatedAt', async () => {
  await store.transact((d) => add(d, '订单导出'))
  const before = (await store.read()).tasks[0]
  const r = await cli(['status', 'T-1', 'review', '--note', '已交付', '--by', 'A'])
  assert.equal(r.code, 0)
  assert.ok(r.stdout.includes('已更新 T-1「订单导出」：待处理 → 待验收'), r.stdout)
  assert.ok(r.stdout.includes('回写人：A'), r.stdout)
  const t = (await store.read()).tasks[0]
  assert.equal(t.status, 'review')
  assert.notEqual(t.updatedAt, before.updatedAt)
  assert.equal(t.activity.length, 1)
  const log = t.activity[0]
  assert.equal(log.by, 'A')
  assert.equal(log.action, 'status')
  assert.equal(log.from, 'todo')
  assert.equal(log.to, 'review')
  assert.equal(log.note, '已交付')
  assert.ok(!Number.isNaN(Date.parse(log.at)))
  assert.equal(t.updatedAt, log.at)
})

test('status：缺省回写人为「命令行」；编号不分大小写；状态相同不改动', async () => {
  await store.transact((d) => add(d, 'x'))
  const r = await cli(['status', 't-1', 'doing'])
  assert.equal(r.code, 0)
  assert.equal((await store.read()).tasks[0].activity[0].by, '命令行')
  const same = await cli(['status', 'T-1', 'doing'])
  assert.equal(same.code, 0)
  assert.ok(same.stdout.includes('无需更新'))
  assert.equal((await store.read()).tasks[0].activity.length, 1)
})

test('status：不存在的编号 / 非法状态 / 缺参数返回非 0 与中文错误，且不改文件', async () => {
  await store.transact((d) => add(d, 'x'))
  const before = await readFile(store.filePath, 'utf8')
  const missing = await cli(['status', 'T-99', 'done'])
  assert.equal(missing.code, 1)
  assert.ok(missing.stderr.includes('找不到任务 T-99'), missing.stderr)
  const bad = await cli(['status', 'T-1', 'finished'])
  assert.equal(bad.code, 2)
  assert.ok(bad.stderr.includes('状态不正确'), bad.stderr)
  const badKey = await cli(['status', 'abc', 'done'])
  assert.equal(badKey.code, 2)
  const few = await cli(['status', 'T-1'])
  assert.equal(few.code, 2)
  assert.ok(few.stderr.includes('用法'))
  const unknown = await cli(['remove', 'T-1'])
  assert.equal(unknown.code, 2)
  assert.equal(await readFile(store.filePath, 'utf8'), before)
})

test('--help 输出中文用法，退出码 0', async () => {
  const r = await cli(['--help'])
  assert.equal(r.code, 0)
  assert.ok(r.stdout.includes('用法') && r.stdout.includes('--note'))
})

test('数据文件损坏：报错且不覆盖；没有数据文件：提示先创建', async () => {
  const none = await cli(['status', 'T-1', 'done'])
  assert.equal(none.code, 1)
  assert.ok(none.stderr.includes('还没有任务数据文件'))
  await writeFile(store.filePath, 'garbage', 'utf8')
  const r = await cli(['status', 'T-1', 'done'])
  assert.equal(r.code, 1)
  assert.ok(r.stderr.includes('已损坏'), r.stderr)
  assert.equal(await readFile(store.filePath, 'utf8'), 'garbage')
})

test('schemaVersion 比插件新：拒绝写入', async () => {
  const text = JSON.stringify({ schemaVersion: 99, nextSeq: 1, tasks: [] })
  await writeFile(store.filePath, text, 'utf8')
  const r = await cli(['status', 'T-1', 'done'])
  assert.equal(r.code, 1)
  assert.ok(r.stderr.includes('更新版本'), r.stderr)
  assert.equal(await readFile(store.filePath, 'utf8'), text)
})

test('v1 数据文件：命令迁移后写回 v2，旧任务不丢', async () => {
  const v1 = {
    schemaVersion: 1,
    nextSeq: 3,
    tasks: ['T-1', 'T-2'].map((key) => ({
      id: key,
      key,
      title: `任务${key}`,
      source: '',
      description: '',
      priority: 'medium',
      status: 'todo',
      planDate: null,
      dueDate: null,
      labels: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    }))
  }
  await writeFile(store.filePath, JSON.stringify(v1), 'utf8')
  assert.equal((await cli(['status', 'T-2', 'doing', '--by', 'A'])).code, 0)
  const onDisk = JSON.parse(await readFile(store.filePath, 'utf8'))
  assert.equal(onDisk.schemaVersion, 2)
  assert.equal(onDisk.tasks[0].assignee, null)
  assert.deepEqual(onDisk.tasks[0].activity, [])
  assert.equal(onDisk.tasks[1].status, 'doing')
  assert.equal(onDisk.tasks[1].activity[0].by, 'A')
})

test('并发：worker 写与命令行写交错不丢更新', async () => {
  await store.transact((d) => add(d, 'seed'))
  const cliRuns: Promise<Ran>[] = []
  const writes: Promise<unknown>[] = []
  for (let i = 0; i < 8; i += 1) {
    cliRuns.push(cli(['status', 'T-1', i % 2 === 0 ? 'doing' : 'review', '--by', `bot${i}`]))
    writes.push(store.transact((d) => add(d, `w${i}`)))
  }
  const [results] = await Promise.all([Promise.all(cliRuns), Promise.all(writes)])
  let updated = 0
  for (const ran of results) {
    assert.equal(ran.code, 0, ran.stderr)
    // 交错顺序不定：恰好与上一次相同的状态会是「无需更新」，不记操作记录。
    if (ran.stdout.includes('已更新')) {
      updated += 1
    }
  }
  const data = await store.read()
  assert.equal(data.tasks.length, 9)
  assert.equal(new Set(data.tasks.map((t) => t.key)).size, 9)
  assert.equal(data.tasks[0].activity.length, updated)
  assert.ok(updated >= 1)
})

test('命令行遇到残留的过期锁：接管后成功', async () => {
  await store.transact((d) => add(d, 'x'))
  await mkdir(dir, { recursive: true })
  await writeFile(
    `${store.filePath}${LOCK_SUFFIX}`,
    JSON.stringify({ pid: 99999999, token: 'dead', at: Date.now() }),
    'utf8'
  )
  // 改为已完成须有通过的面板验收。
  await store.transact((d) => ({
    data: { ...d, tasks: d.tasks.map((t) => ({ ...t, acceptance: registrationOf() })) },
    result: null
  }))
  await writeFakeRun(dir, { taskId: 'id1', itemId: 'id1' })
  const r = await cli(['status', 'T-1', 'done'])
  assert.equal(r.code, 0, r.stderr)
  assert.equal((await store.read()).tasks[0].status, 'done')
})
