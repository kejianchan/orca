// 子任务数据的互通与并发：0.3.0 的旧脚本、固定位置的新脚本、worker 侧 store 读写同一个文件。
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { addSubtask } from '../domain/subtask-rules'
import { createTask, validateInput } from '../domain/task-rules'
import { installCli } from '../integration/cli-installer'
import { acquireLock } from './file-lock'
import { DATA_DIR_ENV, createTaskFileStore, type TaskFileStore } from './task-file-store'

const PLUGIN_DIR = dirname(dirname(import.meta.dirname))
/** 0.3.0 的读写逻辑固化在夹具里：已发给 Bot 的旧脚本就是它。 */
const OLD_SCRIPT = join(import.meta.dirname, 'task-0.3.0.fixture.mjs')

let dir = ''
let store: TaskFileStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-sub-'))
  store = createTaskFileStore({ dataDir: dir })
  const input = validateInput({ title: '父任务' })
  assert.ok(input.ok)
  if (input.ok) {
    const now = '2026-12-22T00:00:00.000Z'
    const task = createTask(input.value, { id: 'a', seq: 1, now })
    const added = addSubtask(task, { title: '子' }, { id: 's1', now, by: '主人' })
    assert.ok(added.ok)
    if (added.ok) {
      await store.transact((d) => ({
        data: { ...d, nextSeq: 2, tasks: [added.task] },
        result: null
      }))
    }
  }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: 30_000, env: { ...process.env, [DATA_DIR_ENV]: dir } },
      (error, stdout, stderr) =>
        error ? reject(new Error(stderr || error.message)) : resolve(stdout)
    )
  })
}

test('0.3.0 旧脚本能改带子任务的数据，子任务原样保留', async () => {
  const before = (await store.read()).tasks[0]
  await run('node', [OLD_SCRIPT, store.filePath, 'T-1', 'review'])
  const after = (await store.read()).tasks[0]
  assert.equal(after.status, 'review')
  assert.deepEqual(after.subtasks, before.subtasks)
  assert.equal(after.nextSubSeq, 2)
})

test('固定位置的脚本与 worker 并发写：进展与新子任务都保留，编号不重复', async () => {
  const script = await installCli({ pluginDir: PLUGIN_DIR, dataDir: dir })
  const writes: Promise<unknown>[] = []
  for (let i = 0; i < 6; i += 1) {
    writes.push(run('node', [script, 'progress', 'T-1.1', '--note', `n${i}`]))
    writes.push(run('node', [script, 'add', 'T-1', '--title', `cli${i}`]))
    writes.push(
      store.transact((d) => {
        const added = addSubtask(
          d.tasks[0],
          { title: `w${i}` },
          { id: `w${i}`, now: new Date().toISOString(), by: '主人' }
        )
        assert.ok(added.ok)
        return { data: { ...d, tasks: added.ok ? [added.task] : d.tasks }, result: null }
      })
    )
  }
  await Promise.all(writes)
  const subtasks = (await store.read()).tasks[0].subtasks ?? []
  assert.equal(subtasks.length, 13)
  assert.equal(new Set(subtasks.map((s) => s.key)).size, 13)
  assert.equal(subtasks[0].activity.filter((a) => a.action === 'progress').length, 6)
})

test('多个写入方同时接管同一把过期锁：一条不丢', async () => {
  const script = join(PLUGIN_DIR, 'bin', 'task.mjs')
  for (let round = 0; round < 3; round += 1) {
    await writeFile(
      `${store.filePath}.lock`,
      JSON.stringify({ pid: 99999999, token: `dead${round}`, at: Date.now() }),
      'utf8'
    )
    const writes: Promise<unknown>[] = []
    for (let i = 0; i < 8; i += 1) {
      writes.push(run('node', [script, 'add', 'T-1', '--title', `r${round}-${i}`]))
    }
    // 独立的 store 实例各有自己的队列，相当于另外的进程。
    for (let i = 0; i < 4; i += 1) {
      writes.push(
        createTaskFileStore({ dataDir: dir }).transact((d) => {
          const added = addSubtask(
            d.tasks[0],
            { title: `w${round}-${i}` },
            { id: `w${round}-${i}`, now: new Date().toISOString(), by: '主人' }
          )
          return { data: { ...d, tasks: added.ok ? [added.task] : d.tasks }, result: null }
        })
      )
    }
    await Promise.all(writes)
    assert.equal((await store.read()).tasks[0].subtasks?.length, 1 + (round + 1) * 12)
  }
})

test('标题里的换行与控制字符存成空格', async () => {
  const script = join(PLUGIN_DIR, 'bin', 'task.mjs')
  await run('node', [script, 'add', 'T-1', '--title', '第一行\n第二行\u0007尾'])
  assert.equal((await store.read()).tasks[0].subtasks?.at(-1)?.title, '第一行 第二行 尾')
})

test('子任务字段类型不对按损坏处理，原文件不动', async () => {
  const raw = JSON.parse(await readFile(store.filePath, 'utf8'))
  raw.tasks[0].subtasks[0].dispatches = 'ctx_1'
  const text = JSON.stringify(raw)
  await writeFile(store.filePath, text, 'utf8')
  await assert.rejects(store.read())
  await assert.rejects(
    run('node', [join(PLUGIN_DIR, 'bin', 'task.mjs'), 'add', 'T-1', '--title', 'x'])
  )
  assert.equal(await readFile(store.filePath, 'utf8'), text)
})

test('别人正在接管过期锁时不删它；接管者挂了则由下一个接手', async () => {
  const lock = `${store.filePath}.lock`
  const held = (pid: number): string => JSON.stringify({ pid, token: 'dead', at: Date.now() })
  await writeFile(lock, held(99999999), 'utf8')
  const marker = `${lock}.takeover-dead-0`
  await writeFile(marker, held(1), 'utf8')
  const isAlive = (pid: number): boolean => pid === 1
  await assert.rejects(acquireLock(lock, { waitMs: 100, isAlive }))
  assert.equal(JSON.parse(await readFile(lock, 'utf8')).token, 'dead')
  await writeFile(marker, held(99999999), 'utf8')
  const release = await acquireLock(lock, { waitMs: 1000, isAlive })
  await release()
  await assert.rejects(readFile(lock, 'utf8'))
})
