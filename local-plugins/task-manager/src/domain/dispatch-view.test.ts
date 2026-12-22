// 派发归类与状态判定。
import { assert, test } from 'orca/testing'
import { classifyDispatches, dispatchState, type Relation } from './dispatch-view'
import type { SubTask, Task } from './task-model'

const relation = (dispatchId: string, over: Partial<Relation> = {}): Relation => ({
  dispatchId,
  recordedAt: 1,
  parentOrcaSessionId: '',
  childWorkspaceId: '',
  followUpDispatchId: '',
  accepted: false,
  finalState: null,
  ...over
})

const sub = (id: string, chatId: string, dispatches: string[] = []): SubTask => ({
  id,
  key: `T-1.${id}`,
  title: id,
  description: '',
  status: 'doing',
  stage: null,
  assignee: 'A',
  assignHistory: [{ bot: 'A', at: '', chatId }],
  progress: null,
  dispatches,
  acceptance: null,
  activity: [],
  createdAt: '',
  updatedAt: ''
})

test('归类：手动关联优先，续派沿用上一条，空会话编号不匹配', () => {
  const task: Task = {
    id: 't',
    key: 'T-1',
    title: 't',
    source: '',
    description: '',
    priority: 'medium',
    status: 'doing',
    planDate: null,
    dueDate: null,
    labels: [],
    assignee: 'A',
    assignHistory: [{ bot: 'A', at: '', chatId: 'parent' }],
    activity: [],
    createdAt: '',
    updatedAt: '',
    subtasks: [sub('1', 'chat1'), sub('2', '', ['ctx_manual'])]
  }
  const shown = classifyDispatches(task, [
    relation('ctx_manual', { parentOrcaSessionId: 'chat1', followUpDispatchId: 'ctx_next' }),
    relation('ctx_next', { parentOrcaSessionId: 'parent' }),
    relation('ctx_parent', { parentOrcaSessionId: 'parent' }),
    relation('ctx_empty'),
    relation('ctx_other', { parentOrcaSessionId: 'someone' })
  ])
  assert.deepEqual(
    Object.fromEntries(shown.map((s) => [s.relation.dispatchId, [s.subId, s.linked]])),
    { ctx_manual: ['2', true], ctx_next: ['2', true], ctx_parent: [null, false] }
  )
})

test('状态：结束记录优先；缺任务信息时不把已结束当成不等主人', () => {
  const final = (awaiting: 'review' | null): Relation['finalState'] => ({
    status: 'completed',
    failureReason: '',
    endedAt: 2,
    awaiting
  })
  const state = (r: Relation, facts = {}): string => dispatchState(r, facts).state
  assert.equal(state(relation('a', { finalState: final('review') })), 'review')
  assert.equal(
    state(relation('a', { finalState: final('review'), followUpDispatchId: 'b' })),
    'handed_on'
  )
  assert.equal(state(relation('a', { finalState: final(null) }), { workerState: 'ready' }), 'done')
  assert.equal(state(relation('a'), { workerState: 'succeeded' }), 'unknown')
  assert.equal(state(relation('a'), { workerState: 'succeeded', awaiting: 'reply' }), 'reply')
  assert.equal(state(relation('a'), { workerState: 'ready' }), 'running')
  assert.equal(state(relation('a'), {}), 'unknown')
})
