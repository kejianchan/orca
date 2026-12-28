import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import type { Task } from '../domain/task-model'
import { createCancelledMemory, readCancelledSessions } from './cancelled-reader'
import { RELATIONS_ENV } from './dispatch-reader'

const at = '2026-12-01T00:00:00.000Z'
const task: Task = {
  id: 't1',
  key: 'T-1',
  title: '任务',
  source: '',
  description: '',
  priority: 'medium',
  status: 'cancelled',
  planDate: null,
  dueDate: null,
  labels: [],
  assignee: null,
  assignHistory: [{ bot: 'Dev', at, chatId: 'chat-1' }],
  activity: [],
  createdAt: at,
  updatedAt: at
}

test('取消列表的查询限并发 4，编排里查不到的派发记下不再查', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'task-cancelled-'))
  const before = process.env[RELATIONS_ENV]
  process.env[RELATIONS_ENV] = join(dir, 'relations.json')
  const relations = Array.from({ length: 10 }, (_, i) => ({
    dispatchId: `ctx_${i}`,
    recordedAt: i,
    parentOrcaSessionId: 'chat-1'
  }))
  await writeFile(process.env[RELATIONS_ENV], JSON.stringify({ relations }))
  let running = 0
  let peak = 0
  let queries = 0
  // 先扣住全部查询，等名额占满再放行。
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let occupy = (): void => {}
  const occupied = new Promise<void>((resolve) => {
    occupy = resolve
  })
  const runOrca = async (): Promise<string> => {
    queries += 1
    peak = Math.max(peak, (running += 1))
    if (running === 4) {
      occupy()
    }
    await gate
    running -= 1
    return JSON.stringify({ ok: false, error: { code: 'dispatch_not_found' } })
  }
  const memory = createCancelledMemory()
  const read = (): Promise<unknown[]> =>
    readCancelledSessions({
      memory,
      tasks: [task],
      task,
      subId: null,
      runOrca,
      dataDir: dir,
      log: () => {}
    })
  try {
    // 两个请求同时进来，也一共只有 4 个在跑。
    const both = Promise.all([read(), read()])
    await occupied
    release()
    await both
    assert.equal(peak, 4)
    const first = queries
    assert.deepEqual(await read(), [])
    assert.equal(queries, first)
  } finally {
    if (before === undefined) {
      delete process.env[RELATIONS_ENV]
    } else {
      process.env[RELATIONS_ENV] = before
    }
    await rm(dir, { recursive: true, force: true })
  }
})
