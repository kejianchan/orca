// 子任务规则：增删改、指派、父子联动、手动关联派发。纯函数。
import {
  LIMITS,
  MAX_SUBTASKS,
  isClosed,
  isSubStage,
  isTaskStatus,
  singleLine,
  type SubActivity,
  type SubTask,
  type Task
} from './task-model'
import { withNotice } from './pass-notice'
import { stampAccepted } from './registration-change'
import { subtaskDeleteRefusal } from './task-delete'
import { isReleased } from './task-release'
import type { SubTaskPatch } from '../protocol'

export type RuleFailure = {
  ok: false
  code: 'invalid' | 'closed' | 'not_found' | 'started' | 'has_cases'
  message: string
}
export type RuleResult = { ok: true; task: Task } | RuleFailure

const failure = (code: RuleFailure['code'], message: string): RuleFailure => ({
  ok: false,
  code,
  message
})

const SUB_NOT_FOUND = '找不到这条子任务，可能已被删除'
const TASK_CLOSED = '任务已完成或已取消，请先改回进行中'
const SUB_CLOSED = '子任务已完成或已取消，请先改回进行中'

export function findSubtask(task: Task, subId: string): SubTask | undefined {
  return (task.subtasks ?? []).find((sub) => sub.id === subId)
}

/** 这条任务不能建子任务的原因；能建返回 null。与 bin/task-gate.mjs 一致。 */
export function subtaskAddRefusal(task: Task): string | null {
  if (task.status === 'cancelled') {
    return '任务已取消，请先改回进行中'
  }
  return isReleased(task) ? '任务已发布，不能再建子任务，请新建任务' : null
}

/** nextSubSeq 偏小时按已有编号修正。 */
export function nextSubSeq(task: Task): number {
  const max = (task.subtasks ?? []).reduce(
    (seq, sub) => Math.max(seq, Number(/\.(\d+)$/.exec(sub.key)?.[1] ?? 0)),
    0
  )
  return Math.max(task.nextSubSeq ?? 1, max + 1)
}

function checkText(title: string, description: string): RuleFailure | null {
  if (title === '') {
    return failure('invalid', '请填写标题')
  }
  if (title.length > LIMITS.title) {
    return failure('invalid', `标题不能超过 ${LIMITS.title} 字`)
  }
  if (description.length > LIMITS.description) {
    return failure('invalid', `描述不能超过 ${LIMITS.description} 字`)
  }
  return null
}

export function addSubtask(
  task: Task,
  input: { title: unknown; description?: unknown },
  context: { id: string; now: string; by: string }
): RuleResult {
  const refusal = subtaskAddRefusal(task)
  if (refusal) {
    return failure('closed', refusal)
  }
  const title = typeof input.title === 'string' ? singleLine(input.title).trim() : ''
  const description = typeof input.description === 'string' ? input.description : ''
  const invalid = checkText(title, description)
  if (invalid) {
    return invalid
  }
  const subtasks = task.subtasks ?? []
  if (subtasks.length >= MAX_SUBTASKS) {
    return failure('invalid', `一条任务最多 ${MAX_SUBTASKS} 个子任务`)
  }
  const seq = nextSubSeq(task)
  const { id, now, by } = context
  const sub: SubTask = {
    id,
    key: `${task.key}.${seq}`,
    title,
    description,
    status: 'todo',
    stage: null,
    assignee: null,
    assignHistory: [],
    progress: null,
    dispatches: [],
    acceptance: null,
    activity: [{ at: now, by, action: 'create', from: null, to: 'todo', note: '' }],
    createdAt: now,
    updatedAt: now
  }
  const next: Task = { ...task, nextSubSeq: seq + 1, subtasks: [...subtasks, sub], updatedAt: now }
  if (task.status === 'done' || task.status === 'release') {
    const note = `新建子任务 ${sub.key}，自动改为进行中`
    next.status = 'doing'
    next.activity = [
      ...task.activity,
      { at: now, by, action: 'status', from: task.status, to: 'doing', note }
    ]
  }
  return { ok: true, task: next }
}

/** 写回一个子任务；它这次变为 doing 且父任务待处理时，父任务一并开工。 */
function replaceSubtask(task: Task, before: SubTask, after: SubTask, by: string): Task {
  const now = after.updatedAt
  const next: Task = {
    ...task,
    subtasks: (task.subtasks ?? []).map((sub) => (sub.id === after.id ? after : sub)),
    updatedAt: now
  }
  if (before.status !== 'doing' && after.status === 'doing' && task.status === 'todo') {
    next.status = 'doing'
    next.activity = [
      ...task.activity,
      { at: now, by, action: 'status', from: 'todo', to: 'doing', note: `${after.key} 开工` }
    ]
  }
  return next
}

export function updateSubtask(
  task: Task,
  subId: string,
  patch: SubTaskPatch,
  now: string,
  by: string
): RuleResult {
  const sub = findSubtask(task, subId)
  if (!sub) {
    return failure('not_found', SUB_NOT_FOUND)
  }
  const title = patch.title === undefined ? sub.title : singleLine(String(patch.title)).trim()
  const description = patch.description === undefined ? sub.description : String(patch.description)
  const invalid = checkText(title, description)
  if (invalid) {
    return invalid
  }
  const status = patch.status ?? sub.status
  // 子任务没有「待发布」。只拦传入值：数据文件里已是它时，改别的内容照常。
  if (!isTaskStatus(status) || patch.status === 'release') {
    return failure('invalid', '状态不正确')
  }
  const stage = patch.stage === undefined ? sub.stage : patch.stage
  if (stage !== null && !isSubStage(stage)) {
    return failure('invalid', '阶段不正确')
  }
  const changes: SubActivity[] = []
  if (status !== sub.status) {
    changes.push({ at: now, by, action: 'status', from: sub.status, to: status, note: '' })
  }
  if (stage !== sub.stage) {
    changes.push({ at: now, by, action: 'progress', from: sub.stage, to: stage ?? '', note: '' })
  }
  if (changes.length === 0 && title === sub.title && description === sub.description) {
    return { ok: true, task }
  }
  const after: SubTask = {
    ...sub,
    title,
    description,
    status,
    stage,
    activity: [...sub.activity, ...changes],
    updatedAt: now
  }
  return { ok: true, task: replaceSubtask(task, sub, stampAccepted(sub.status, after, now), by) }
}

export function deleteSubtask(task: Task, subId: string, now: string): RuleResult {
  const sub = findSubtask(task, subId)
  if (!sub) {
    return failure('not_found', SUB_NOT_FOUND)
  }
  const refusal = subtaskDeleteRefusal(sub)
  if (refusal) {
    return failure('started', refusal)
  }
  return {
    ok: true,
    task: {
      ...task,
      // 删除前先固定序号，删掉最后一个也不回收。
      nextSubSeq: nextSubSeq(task),
      subtasks: (task.subtasks ?? []).filter((sub) => sub.id !== subId),
      updatedAt: now
    }
  }
}

const hasCases = (task: Task, sub: SubTask): boolean =>
  Boolean(task.acceptance) || Boolean(sub.acceptance)

/** 子任务和父任务都没登记用例、且子任务未关闭时，主人可以直接通过。 */
export function canPassDirectly(task: Task, sub: SubTask): boolean {
  return !isClosed(sub.status) && !hasCases(task, sub)
}

export function passSubtask(task: Task, subId: string, now: string, by: string): RuleResult {
  const sub = findSubtask(task, subId)
  if (!sub) {
    return failure('not_found', SUB_NOT_FOUND)
  }
  if (isClosed(sub.status)) {
    return failure('closed', SUB_CLOSED)
  }
  if (hasCases(task, sub)) {
    return failure('has_cases', '已登记验收用例，请在用例页验收')
  }
  const note = '没有验收用例，主人直接通过'
  const after: SubTask = {
    ...sub,
    status: 'done',
    activity: [
      ...sub.activity,
      { at: now, by, action: 'status', from: sub.status, to: 'done', note }
    ],
    updatedAt: now
  }
  const passed = withNotice(stampAccepted(sub.status, after, now), {
    registration: null,
    cases: null,
    parentBot: task.assignee
  })
  return { ok: true, task: replaceSubtask(task, sub, passed, by) }
}

/** 发消息前的检查。 */
export function checkAssignable(
  task: Task,
  subId: string
): { ok: true; sub: SubTask } | RuleFailure {
  const sub = findSubtask(task, subId)
  if (!sub) {
    return failure('not_found', SUB_NOT_FOUND)
  }
  if (isClosed(task.status)) {
    return failure('closed', TASK_CLOSED)
  }
  return isClosed(sub.status) ? failure('closed', SUB_CLOSED) : { ok: true, sub }
}

/** 消息发出后记录指派；父任务的 assignee 不动。 */
export function assignSubtask(
  task: Task,
  subId: string,
  assignment: { bot: string; chatId: string; now: string; by: string }
): RuleResult {
  const sub = findSubtask(task, subId)
  if (!sub) {
    return failure('not_found', SUB_NOT_FOUND)
  }
  const { bot, chatId, now, by } = assignment
  const started = sub.status === 'todo'
  const after: SubTask = {
    ...sub,
    status: started ? 'doing' : sub.status,
    assignee: bot,
    assignHistory: [...sub.assignHistory, { bot, at: now, chatId }],
    activity: [
      ...sub.activity,
      {
        at: now,
        by,
        action: 'assign',
        from: sub.assignee,
        to: bot,
        note: started ? '状态由「待处理」自动转为「进行中」' : ''
      }
    ],
    updatedAt: now
  }
  return { ok: true, task: replaceSubtask(task, sub, after, by) }
}

/** 把派发加到目标子任务，不动其他子任务；subId 为 null 则从所有子任务移除。 */
export function linkDispatch(
  tasks: readonly Task[],
  target: { taskId: string; dispatchId: string; subId: string | null },
  now: string
): { ok: true; tasks: Task[]; task: Task } | RuleFailure {
  const { taskId, dispatchId, subId } = target
  const owner = tasks.find((task) => task.id === taskId)
  if (!owner) {
    return failure('not_found', '找不到这条任务，可能已被删除')
  }
  if (subId !== null && !findSubtask(owner, subId)) {
    return failure('not_found', SUB_NOT_FOUND)
  }
  const next = tasks.map((task) => {
    let changed = false
    const subtasks = task.subtasks?.map((sub) => {
      const has = sub.dispatches.includes(dispatchId)
      const wanted = subId !== null && (has || (task.id === taskId && sub.id === subId))
      if (has === wanted) {
        return sub
      }
      changed = true
      const dispatches = wanted
        ? [...sub.dispatches, dispatchId]
        : sub.dispatches.filter((id) => id !== dispatchId)
      return { ...sub, dispatches, updatedAt: now }
    })
    return changed ? { ...task, subtasks, updatedAt: now } : task
  })
  return { ok: true, tasks: next, task: next.find((task) => task.id === taskId) ?? owner }
}

export function isDispatchId(value: unknown): value is string {
  return typeof value === 'string' && /^ctx_[A-Za-z0-9_-]{1,100}$/.test(value)
}
