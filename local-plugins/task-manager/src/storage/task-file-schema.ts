// 子任务与验收登记字段的校验：缺省合法，类型不对按文件损坏处理。bin/task.mjs 有同样的实现。
import { PLAN_MAX_FILES, isSubStage, isTaskStatus } from '../domain/task-model'
import { isRecord } from '../type-guards'

type Fields = Record<string, unknown>

const isString = (value: unknown): value is string => typeof value === 'string'
const allStrings = (record: Fields, names: readonly string[]): boolean =>
  names.every((name) => isString(record[name]))

export function isListOf(value: unknown, check: (item: Fields) => boolean): boolean {
  return Array.isArray(value) && value.every((item) => isRecord(item) && check(item))
}

function isAcceptance(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) &&
      allStrings(value, ['ref', 'by', 'at']) &&
      (value.workdir === undefined || isString(value.workdir)) &&
      Array.isArray(value.products) &&
      value.products.every(isString))
  )
}

function isAcceptedAs(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (isRecord(value) &&
      allStrings(value, ['ref', 'at']) &&
      Array.isArray(value.products) &&
      value.products.every(isString))
  )
}

const PLAN_FILE_ID = /^[A-Za-z0-9_-]{1,100}$/

function isPlanFiles(value: unknown): boolean {
  if (value === undefined) {
    return true
  }
  const ids = new Set<unknown>()
  return (
    Array.isArray(value) &&
    value.length <= PLAN_MAX_FILES &&
    isListOf(value, (f) => {
      ids.add(f.id)
      return (
        allStrings(f, ['id', 'kind', 'path', 'by', 'at']) &&
        PLAN_FILE_ID.test(String(f.id)) &&
        (f.kind === 'text' || f.kind === 'image')
      )
    }) &&
    ids.size === value.length
  )
}

function isPlan(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (isRecord(value) && allStrings(value, ['path', 'by', 'at']) && isPlanFiles(value.files))
  )
}

/** 只查形状；编号、文件名能不能用在读写时另查（domain/shot-names.ts）。 */
function isShots(value: unknown): boolean {
  return value === undefined || isListOf(value, (s) => allStrings(s, ['id', 'name', 'file', 'at']))
}

function isSubActivity(r: Fields): boolean {
  return (
    allStrings(r, ['at', 'by', 'to', 'note']) &&
    ['create', 'assign', 'status', 'progress'].some((action) => action === r.action) &&
    (r.from === null || isString(r.from))
  )
}

function isSubTask(s: Fields): boolean {
  return (
    allStrings(s, ['id', 'key', 'title', 'description', 'createdAt', 'updatedAt']) &&
    isTaskStatus(s.status) &&
    (s.stage === null || isSubStage(s.stage)) &&
    (s.assignee === null || isString(s.assignee)) &&
    isListOf(s.assignHistory, (r) => allStrings(r, ['bot', 'at', 'chatId'])) &&
    (s.progress === null ||
      (isRecord(s.progress) && allStrings(s.progress, ['note', 'by', 'at']))) &&
    Array.isArray(s.dispatches) &&
    s.dispatches.every(isString) &&
    isAcceptance(s.acceptance) &&
    isAcceptedAs(s.acceptedAs) &&
    isPlan(s.plan) &&
    isShots(s.shots) &&
    isListOf(s.activity, isSubActivity)
  )
}

export function hasValidSubtaskFields(task: Fields): boolean {
  return (
    (task.nextSubSeq === undefined || typeof task.nextSubSeq === 'number') &&
    (task.subtasks === undefined || isListOf(task.subtasks, isSubTask)) &&
    (task.acceptance === undefined || isAcceptance(task.acceptance)) &&
    isAcceptedAs(task.acceptedAs) &&
    isShots(task.shots)
  )
}
