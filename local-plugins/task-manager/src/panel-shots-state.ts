// 截图的「查看」：后台用系统看图软件打开，打不开的原因就地记下。
import { atom, plugin, set, update } from 'orca'
import type { AcceptanceTarget } from './panel-acceptance-reads'
import { errorText } from './panel-state'

/** 键带执行编号：重新验收或重新登记后旧原因自然对不上。 */
export const shotErrorsAtom = atom<Record<string, string>>('acceptanceShotErrors', {})

export const shotKey = (runId: string, caseId: string, name: string): string =>
  `${runId}:${caseId}:${name}`

export function resetShotErrors(): void {
  set(shotErrorsAtom, {})
}

export async function openShot(
  target: AcceptanceTarget,
  shot: { runId: string; caseId: string; name: string }
): Promise<void> {
  const key = shotKey(shot.runId, shot.caseId, shot.name)
  const put = (error: string): void => update(shotErrorsAtom, (map) => ({ ...map, [key]: error }))
  put('')
  try {
    await plugin.request('acceptance.openShot', { ...target, ...shot })
  } catch (error) {
    put(errorText(error))
  }
}
