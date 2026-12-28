// 派发归类与状态判定。
import { assert, test } from 'orca/testing'
import { classifyDispatches, dispatchState, withOpenReviews, type Relation } from './dispatch-view'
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

test('归类：手动关联、指派会话、续派取并集，空会话编号不匹配', () => {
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
    Object.fromEntries(shown.map((s) => [s.relation.dispatchId, [s.subIds, s.linked]])),
    { ctx_manual: [['2', '1'], true], ctx_next: [['2', '1'], true], ctx_parent: [[], false] }
  )
  // 多个归属：续派继承上一条的全部子任务，自己另有关联时也不丢。
  const multi: Task = {
    ...task,
    subtasks: [sub('1', '', ['ctx_a']), sub('2', '', ['ctx_a']), sub('3', '', ['ctx_b'])]
  }
  const relations = [
    relation('ctx_a', { followUpDispatchId: 'ctx_b' }),
    relation('ctx_b', { followUpDispatchId: 'ctx_c' }),
    relation('ctx_c', { parentOrcaSessionId: 'parent' })
  ]
  assert.deepEqual(
    Object.fromEntries(
      classifyDispatches(multi, relations).map((s) => [s.relation.dispatchId, s.subIds])
    ),
    { ctx_a: ['1', '2'], ctx_b: ['3', '1', '2'], ctx_c: ['3', '1', '2'] }
  )
  // 指派会话发起的派发又关联到别处：原子任务下仍要显示。
  const both = classifyDispatches(
    {
      ...task,
      subtasks: [sub('1', 'chat1'), sub('2', '', ['ctx_d']), sub('3', 'chat3')]
    },
    [relation('ctx_d', { parentOrcaSessionId: 'chat1' })]
  )
  assert.deepEqual(
    both.map((s) => s.subIds),
    [['2', '1']]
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

test('续派时主人还没表态：没有更新的交付时仍在等，有了才算已转交', () => {
  const delivery = (dispatchId: string, followUpDispatchId: string): Relation =>
    relation(dispatchId, {
      followUpDispatchId,
      finalState: { status: 'completed', failureReason: '', endedAt: 2, awaiting: 'review' }
    })
  const first: Relation = { ...delivery('ctx_1', 'ctx_2'), reviewDecision: 'undecided' }
  const running: Relation = { ...delivery('ctx_2', ''), finalState: null }
  const state = (next: Relation, from = first): string =>
    dispatchState(withOpenReviews([from, next], {})[0], {}).state
  assert.equal(state(running), 'review')
  assert.equal(state(delivery('ctx_2', '')), 'handed_on')
  assert.equal(state(running, { ...first, reviewDecision: 'changes' }), 'handed_on')
  // 旧的等验收、新的只是提问：旧的继续等验收；两条都是提问则新的取代。
  const asks = (dispatchId: string): Relation =>
    relation(dispatchId, {
      finalState: { status: 'completed', failureReason: '', endedAt: 3, awaiting: 'reply' }
    })
  assert.equal(state(asks('ctx_2')), 'review')
  const asked: Relation = {
    ...asks('ctx_1'),
    followUpDispatchId: 'ctx_2',
    reviewDecision: 'undecided'
  }
  assert.equal(state(asks('ctx_2'), asked), 'handed_on')
  // 后续都失败或停止：没表态记录也保持等待；说过「要修改」的不变。
  const failed = relation('ctx_2', {
    finalState: { status: 'failed', failureReason: 'stopped', endedAt: 3, awaiting: null }
  })
  const plainFirst = delivery('ctx_1', 'ctx_2')
  assert.equal(state(failed, plainFirst), 'review')
  assert.equal(state(running, plainFirst), 'handed_on')
  assert.equal(state(failed, { ...first, reviewDecision: 'changes' }), 'handed_on')
  // 续派没有自己的记录：记了 followUpFailed 才保持等待；查得到续派状态时以查到的为准。
  const alone = (from: Relation, workerState = ''): string =>
    dispatchState(withOpenReviews([from], { ctx_2: { workerState } })[0], {}).state
  const marked: Relation = { ...plainFirst, followUpFailed: true }
  assert.equal(alone(plainFirst), 'handed_on')
  assert.equal(alone(marked), 'review')
  assert.equal(alone(marked, 'ready'), 'handed_on')
  assert.equal(state(running, marked), 'review')
  assert.equal(state(delivery('ctx_2', ''), marked), 'handed_on')
  assert.equal(alone(first), 'review')
})
