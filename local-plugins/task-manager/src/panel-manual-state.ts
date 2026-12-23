// 人工用例的标记：进行中与出错状态、失败原因草稿、提交。
import { atom, plugin, read, set, update } from 'orca'
import {
  codeOf,
  idOf,
  nextGeneration,
  putRun,
  reloadCases,
  type AcceptanceTarget
} from './panel-acceptance-reads'
import { registrationKey } from './panel-progress-state'
import { errorText, refresh } from './panel-state'
import type { AcceptanceRef } from './protocol'

/** 每个对象最近一次标记；stale = 登记已换，原因要显示在页面上而不是原来那一行。 */
export type MarkState = { caseId: string; busy: boolean; error: string; stale: boolean }
export const markStateAtom = atom<Record<string, MarkState>>('acceptanceMarks', {})
/** 正在填失败原因的用例（键同展开状态）；没有这一项 = 没打开输入框。与表单草稿一样重开面板仍在。 */
export const failDraftAtom = atom<Record<string, string>>(
  'acceptanceFailDrafts',
  {},
  { persist: 'plugin' }
)

/** 上次的报错不带过来；还没返回的标记继续占着按钮。 */
export function resetMarkErrors(): void {
  update(markStateAtom, (map) =>
    Object.fromEntries(Object.entries(map).filter(([, state]) => state.busy))
  )
}

/** 进入用例页时：没提交的原因也不带过来。 */
export function resetMarks(): void {
  resetMarkErrors()
  set(failDraftAtom, {})
}

export function setFailDraft(key: string, reason: string | undefined): void {
  update(failDraftAtom, (map) => {
    // 持久化的值里不能留 undefined：关掉输入框要把键去掉。
    const rest = Object.fromEntries(Object.entries(map).filter(([other]) => other !== key))
    return reason === undefined ? rest : { ...rest, [key]: reason }
  })
}

/** ref 是面板当时显示的那份登记：登记已换时由后台拒绝。 */
export async function markCase(
  target: AcceptanceTarget,
  ref: AcceptanceRef,
  { caseId, status, reason }: { caseId: string; status: 'passed' | 'failed'; reason?: string }
): Promise<void> {
  const id = idOf(target)
  if (read(markStateAtom)[id]?.busy) {
    return
  }
  const put = (state: Partial<MarkState>): void =>
    update(markStateAtom, (map) => ({
      ...map,
      [id]: { caseId, busy: false, error: '', stale: false, ...state }
    }))
  nextGeneration(id)
  put({ busy: true })
  const draftKey = `${id}:${caseId}`
  try {
    const answer = await plugin.request('acceptance.mark', {
      ...target,
      ref: ref.ref,
      products: ref.products,
      caseId,
      status,
      ...(reason ? { reason } : {})
    })
    nextGeneration(id)
    putRun(id, registrationKey(ref), answer.run, answer)
    setFailDraft(draftKey, undefined)
    put({})
  } catch (error) {
    const stale = codeOf(error) === 'stale'
    put({ error: errorText(error), stale })
    if (stale) {
      setFailDraft(draftKey, undefined)
      await refresh()
      await reloadCases(target)
    }
  }
}
