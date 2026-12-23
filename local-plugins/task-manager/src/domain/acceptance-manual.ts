// 人工用例的标记文件内容：校验、按登记匹配。纯函数。
// bin/task-gate.mjs 有同样的校验与匹配（改这里时必须同步改那边）。
import type { AcceptanceManualMark, AcceptanceRef } from './task-model'
import { isRecord } from '../type-guards'

export const MANUAL_REASON_MAX = 500

export type StoredMark = AcceptanceManualMark & { by: string }

export type ManualRegistration = {
  ref: string
  products: string[]
  /** 这份登记清单里的人工用例编号。 */
  manual: string[]
  /** 清单只有人工用例时为 true：命令没有执行记录可看，靠它认出来。 */
  manualOnly?: boolean
  marks: Record<string, StoredMark>
}

export type ManualFile = { registrations: ManualRegistration[] }

type Registered = Pick<AcceptanceRef, 'ref' | 'products'>

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

const isMark = (value: unknown): value is StoredMark =>
  isRecord(value) &&
  (value.status === 'passed' || value.status === 'failed') &&
  typeof value.reason === 'string' &&
  typeof value.by === 'string' &&
  typeof value.at === 'string'

const isRegistration = (value: unknown): value is ManualRegistration =>
  isRecord(value) &&
  typeof value.ref === 'string' &&
  isStrings(value.products) &&
  isStrings(value.manual) &&
  (value.manualOnly === undefined || typeof value.manualOnly === 'boolean') &&
  isRecord(value.marks) &&
  Object.values(value.marks).every(isMark)

export function isManualFile(value: unknown): value is ManualFile {
  return (
    isRecord(value) &&
    Array.isArray(value.registrations) &&
    value.registrations.every(isRegistration)
  )
}

/** 引用与产品提交一致（提交不看顺序）。 */
export function sameRegistration(a: Registered, b: Registered): boolean {
  const key = (item: Registered): string => [...item.products].sort().join(' ')
  return a.ref === b.ref && key(a) === key(b)
}

export function findRegistration(
  file: ManualFile,
  acceptance: Registered
): ManualRegistration | undefined {
  return file.registrations.find((entry) => sameRegistration(entry, acceptance))
}

/** 替换同一登记的条目，没有则追加；其他登记的标记保留（换回原内容时仍有效）。 */
export function putRegistration(file: ManualFile, next: ManualRegistration): ManualFile {
  const others = file.registrations.filter((entry) => !sameRegistration(entry, next))
  return { registrations: [...others, next] }
}
