// 续派归类：派发文件还没回填 followUpDispatchId 时，靠 worker-show 的续派信息归类。
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { addSubtask, linkDispatch } from '../domain/subtask-rules'
import { createTask, validateInput } from '../domain/task-rules'
import type { Task } from '../domain/task-model'
import { RELATIONS_ENV, readDispatchProgress } from './dispatch-reader'

let dir = ''
let previous: string | undefined

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-dispatch-'))
  previous = process.env[RELATIONS_ENV]
  process.env[RELATIONS_ENV] = join(dir, 'session-relations.json')
})
afterEach(async () => {
  if (previous === undefined) {
    delete process.env[RELATIONS_ENV]
  } else {
    process.env[RELATIONS_ENV] = previous
  }
  await rm(dir, { recursive: true, force: true })
})

/** 两个子任务；ctx_a 手动归到第一个，ctx_other 手动归到第二个。 */
function linkedTask(): Task {
  const input = validateInput({ title: 't' })
  assert.ok(input.ok)
  if (!input.ok) {
    throw new Error('标题校验失败')
  }
  let task = createTask(input.value, { id: 't', seq: 1, now: '' })
  for (const id of ['s1', 's2']) {
    const added = addSubtask(task, { title: id }, { id, now: '', by: '' })
    task = added.ok ? added.task : task
  }
  for (const [dispatchId, subId] of [
    ['ctx_a', 's1'],
    ['ctx_other', 's2']
  ]) {
    const linked = linkDispatch([task], { taskId: 't', dispatchId, subId }, '')
    task = linked.ok ? linked.task : task
  }
  return task
}

test('已结束并缓存过的派发后来有了续派，续派立刻归过去；已归到别处的不被带走', async () => {
  const ended = { status: 'completed', endedAt: 2, awaiting: 'reply' }
  const relations = ['ctx_a', 'ctx_b', 'ctx_other'].map((dispatchId, index) => ({
    dispatchId,
    recordedAt: index + 1,
    ...(dispatchId === 'ctx_a' ? { finalState: ended } : {})
  }))
  await writeFile(join(dir, 'session-relations.json'), JSON.stringify({ relations }), 'utf8')
  let followedUp = false
  let clock = 0
  const calls: string[] = []
  const read = () =>
    readDispatchProgress({
      task: linkedTask(),
      dataDir: dir,
      now: () => clock,
      log: () => undefined,
      runOrca: async (args) => {
        const id = args[3]
        calls.push(id)
        const handedOnTo = followedUp && id === 'ctx_a' ? 'ctx_b' : undefined
        return JSON.stringify({ ok: true, result: { state: 'succeeded', handedOnTo } })
      }
    })
  const ids = async () => {
    const out = await read()
    return Object.values(out.subtasks).map((list) => list.map((d) => d.dispatchId))
  }
  assert.deepEqual(await ids(), [['ctx_a'], ['ctx_other']])
  followedUp = true
  // 一分钟内不复查，已知状态不退回未知。
  calls.length = 0
  clock = 59_000
  const throttled = await read()
  assert.ok(!calls.includes('ctx_a'), calls.join())
  assert.equal(throttled.subtasks.s1[0].state, 'reply')
  clock = 60_000
  assert.deepEqual(await ids(), [['ctx_b', 'ctx_a'], ['ctx_other']])
})
