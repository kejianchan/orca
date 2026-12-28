// 指派消息带截图后不超过宿主正文上限。
import { assert, test } from 'orca/testing'
import { buildAssignMessage, buildSubtaskMessage } from './assign-message'
import type { SubTask, Task, TaskShot } from './task-model'
import { addSubtask } from './subtask-rules'
import { createTask } from './task-rules'

const at = '2026-12-24T00:00:00.000Z'
const shots: TaskShot[] = Array.from({ length: 20 }, (_, index) => ({
  id: `s${index}`,
  name: 'n'.repeat(255),
  file: `s${index}.png`,
  at
}))

function taskWithShots(subtasks: number): Task {
  let task = createTask(
    {
      title: 't',
      source: '',
      description: 'd'.repeat(5000),
      priority: 'medium',
      status: 'todo',
      planDate: null,
      dueDate: null
    },
    { id: 't1', seq: 1, now: at }
  )
  for (let index = 0; index < subtasks; index += 1) {
    const added = addSubtask(task, { title: 's' }, { id: `s${index}`, now: at, by: 'x' })
    assert.ok(added.ok)
    task = added.task
  }
  return { ...task, shots, subtasks: task.subtasks?.map((sub): SubTask => ({ ...sub, shots })) }
}

/** 列出的张数加上「另有 N 张」里的张数。 */
function counted(body: string): { listed: number; total: number } {
  const listed = body.match(/\/s\d+\.png（/g)?.length ?? 0
  const rest = [...body.matchAll(/另有 (\d+) 张/g)].reduce((sum, m) => sum + Number(m[1]), 0)
  return { listed, total: listed + rest }
}

const context = (dir: string) => ({
  bot: 'b',
  scriptPath: '/s',
  shotPath: (key: string, file?: string) => `${dir}/${key}/${file ?? ''}`
})

test('超过上限时少列几张并写明所在文件夹', () => {
  const long = context(`/${'p'.repeat(1500)}`)
  const task = taskWithShots(6)
  const sub = task.subtasks?.[0]
  assert.ok(sub)
  for (const [body, total] of [
    [buildAssignMessage(task, long).body, 140],
    [buildSubtaskMessage(task, sub, long).body, 40]
  ] as const) {
    assert.ok(body.length <= 65_536)
    assert.equal(counted(body).total, total)
    assert.ok(counted(body).listed > 0)
  }
  // 没超限时仍列满 100 张。
  assert.deepEqual(counted(buildAssignMessage(task, context('/d')).body), {
    listed: 100,
    total: 140
  })
})

test('子任务指派消息不列其他子任务，父任务指派消息仍列全部', () => {
  let task = taskWithShots(0)
  for (const [index, title] of ['甲项', '乙项', '丙项', '丁项'].entries()) {
    const added = addSubtask(task, { title }, { id: `s${index}`, now: at, by: 'x' })
    assert.ok(added.ok)
    task = added.task
  }
  const [first, sub, ...rest] = task.subtasks ?? []
  assert.ok(first && sub)

  const { body } = buildSubtaskMessage(task, sub, context('/d'))
  const scope = body.split('—— 范围 ——\n')[1]?.split('\n\n—— 状态回写方法 ——')[0]
  assert.deepEqual(scope?.split('\n'), [
    `只做子任务 ${sub.key}。其他子任务由各自负责人处理，需要配合时先查看：`,
    `node '/s' show ${task.key}`
  ])
  for (const other of [first, ...rest]) {
    assert.ok(!body.includes(other.key))
    assert.ok(!body.includes(other.title))
  }

  const only = buildSubtaskMessage({ ...task, subtasks: [sub] }, sub, context('/d')).body
  assert.equal(only, body)

  const parent = buildAssignMessage(task, context('/d')).body
  for (const item of task.subtasks ?? []) {
    assert.ok(parent.includes(`- ${item.key} [`))
    assert.ok(parent.includes(item.title))
  }
})
