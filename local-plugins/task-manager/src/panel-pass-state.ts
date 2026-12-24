// 没有验收用例时主人直接通过：就地确认与提交。
import { atom, plugin, read, set } from 'orca'
import { actionErrorAtom, errorText, refresh } from './panel-state'

/** 打开着确认的子任务；不持久化。 */
export const passArmAtom = atom<{ subId: string; busy: boolean } | null>('passArm', null)

/** 能不能过由后台在锁内重新检查。 */
export async function confirmPass(taskId: string, subId: string): Promise<void> {
  const arm = read(passArmAtom)
  if (arm?.subId !== subId || arm.busy) {
    return
  }
  set(passArmAtom, { subId, busy: true })
  try {
    await plugin.request('subtasks.pass', { taskId, subId })
    set(actionErrorAtom, '')
  } catch (error) {
    set(actionErrorAtom, errorText(error))
  }
  set(passArmAtom, null)
  await refresh()
}
