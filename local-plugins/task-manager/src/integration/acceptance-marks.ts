// 人工用例的标记：读当前登记的标记、按面板请求写入。
import type { ParsedRef } from '../domain/acceptance'
import type { ListedCase } from '../domain/acceptance-cases'
import {
  MANUAL_REASON_MAX,
  findRegistration,
  putRegistration,
  sameRegistration,
  type ManualRegistration,
  type StoredMark
} from '../domain/acceptance-manual'
import type {
  AcceptanceManualMark,
  AcceptanceManualStatus,
  AcceptanceRef
} from '../domain/task-model'
import {
  cachedCases,
  manualIdsOf,
  readCases,
  registration,
  type AcceptanceTarget
} from './acceptance-case-loader'
import { AcceptanceError } from './acceptance-error'
import { readManual, withTasksLock, writeManual } from './acceptance-manual-store'

const newRegistration = (
  acceptance: AcceptanceRef,
  cases: readonly ListedCase[]
): ManualRegistration => ({
  ref: acceptance.ref,
  products: [...acceptance.products],
  manual: manualIdsOf(cases),
  ...(cases.every((item) => item.manual) ? { manualOnly: true } : {}),
  marks: {}
})

/** 只有人工用例的清单没有执行记录：面板读到时记下编号，命令才能区分「没标」与「没跑过」。 */
export async function rememberManualOnly(
  { dataDir, itemId }: AcceptanceTarget,
  acceptance: AcceptanceRef,
  cases: readonly ListedCase[]
): Promise<void> {
  if (!cases.every((item) => item.manual)) {
    return
  }
  const known = async (): Promise<boolean> => {
    const { file, corrupt } = await readManual(dataDir, itemId)
    // 坏文件留给下一次标记处理。
    return corrupt || Boolean(findRegistration(file, acceptance))
  }
  if (await known()) {
    return
  }
  await withTasksLock(dataDir, async () => {
    if (!(await known())) {
      await writeManual(dataDir, itemId, (file) =>
        putRegistration(file, newRegistration(acceptance, cases))
      )
    }
  })
}

export type ManualView = {
  /** 当前登记清单里的人工用例编号；清单读不出来为 null。 */
  manualIds: string[] | null
  manual: Record<string, AcceptanceManualMark>
  /** 标记文件读不出来：人工用例都按待执行。 */
  marksCorrupt: boolean
}

export async function manualView(
  target: AcceptanceTarget,
  acceptance: AcceptanceRef,
  ref: ParsedRef
): Promise<ManualView> {
  const cases = await cachedCases(target.dataDir, acceptance, ref)
  const manualIds = cases && manualIdsOf(cases)
  if (!cases || !manualIds || manualIds.length === 0) {
    return { manualIds, manual: {}, marksCorrupt: false }
  }
  await rememberManualOnly(target, acceptance, cases)
  const { file, corrupt } = await readManual(target.dataDir, target.itemId)
  const marks = findRegistration(file, acceptance)?.marks ?? {}
  const manual = Object.fromEntries(
    manualIds
      .filter((id) => Object.hasOwn(marks, id))
      .map((id) => {
        const { status, reason, at } = marks[id]
        return [id, { status, reason, at }]
      })
  )
  return { manualIds, manual, marksCorrupt: corrupt }
}

export type MarkRequest = {
  ref: string
  products: string[]
  caseId: string
  status: AcceptanceManualStatus
  reason?: string
}

function checkMark({ ref, products, caseId, status, reason }: MarkRequest): void {
  const invalid = (message: string): AcceptanceError => new AcceptanceError('invalid', message)
  if (
    typeof ref !== 'string' ||
    !Array.isArray(products) ||
    !products.every((product) => typeof product === 'string') ||
    typeof caseId !== 'string'
  ) {
    throw invalid('标记请求格式不对')
  }
  if (status !== 'passed' && status !== 'failed') {
    throw invalid('标记状态只能是通过或失败')
  }
  if (reason !== undefined && typeof reason !== 'string') {
    throw invalid('标记请求格式不对')
  }
  if (reason !== undefined && reason.length > MANUAL_REASON_MAX) {
    throw invalid(`原因不能超过 ${MANUAL_REASON_MAX} 字`)
  }
}

/**
 * current 在锁内重读此刻的登记：面板停在旧登记时拒绝，什么都不写。
 * lastChanged = 最后一次状态变更的时间；恰与标记同一毫秒时标记记晚 1 毫秒，让联动认得出先后。
 */
export async function markAcceptance(
  target: AcceptanceTarget,
  request: MarkRequest,
  current: () => Promise<AcceptanceRef | null | undefined>,
  lastChanged: () => Promise<number> = async () => 0
): Promise<void> {
  checkMark(request)
  const stale = (): AcceptanceError =>
    new AcceptanceError('stale', '用例已重新登记，请刷新后重新看')
  if (!target.acceptance || !sameRegistration(target.acceptance, request)) {
    throw stale()
  }
  const { acceptance, ref } = registration(target)
  // 读 git 放在锁外。
  const cases =
    (await cachedCases(target.dataDir, acceptance, ref)) ??
    (await readCases(target.dataDir, acceptance, ref)).cases
  const { caseId, status } = request
  if (!manualIdsOf(cases).includes(caseId)) {
    throw new AcceptanceError('invalid', `${caseId} 不是人工用例`)
  }
  await withTasksLock(target.dataDir, async () => {
    const latest = await current()
    if (!latest || !sameRegistration(latest, request)) {
      throw stale()
    }
    const now = Date.now()
    const tied = (await lastChanged()) === now
    const mark: StoredMark = {
      status,
      reason: status === 'failed' ? (request.reason ?? '') : '',
      by: '主人',
      at: new Date(tied ? now + 1 : now).toISOString()
    }
    await writeManual(target.dataDir, target.itemId, (file) => {
      const entry = findRegistration(file, acceptance) ?? newRegistration(acceptance, cases)
      return putRegistration(file, { ...entry, marks: { ...entry.marks, [caseId]: mark } })
    })
  })
}
