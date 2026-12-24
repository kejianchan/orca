// 任务 / 子任务截图：缩略图地址、添加时的提示、打开原图。
import { atom, plugin, read, set, update } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import { MAX_SHOTS, type SubTask, type Task, type TaskShot } from './domain/task-model'
import {
  addSaveNotice,
  discardUploads,
  formIdOf,
  noticeOf,
  savingAtom,
  shotBusyAtom,
  type DraftShot
} from './panel-draft'
import { draftAtom, errorText, patchDraft, tasksAtom, type Draft } from './panel-state'
import type { TaskShotImage } from './protocol'

/** 草稿对应的已保存任务或子任务；新建时没有。 */
export function savedItem(draft: Draft): Task | SubTask | undefined {
  const taskId = draft.sub ? draft.sub.taskId : draft.id
  const task = read(tasksAtom).find((item) => item.id === taskId)
  if (!draft.sub) {
    return task
  }
  return task && draft.sub.subId !== null ? findSubtask(task, draft.sub.subId) : undefined
}

/** 表单里当前要显示的截图清单。 */
export function draftShots(draft: Draft): DraftShot[] {
  return draft.shots ?? (savedItem(draft)?.shots ?? []).map(({ id, name }) => ({ id, name }))
}

/** subId 为 null = 任务本身。 */
export type ShotOwner = { taskId: string; subId: string | null }

export const ownerKey = (owner: ShotOwner): string => owner.subId ?? owner.taskId

export type TaskShotSet = { images: TaskShotImage[]; error: string }
export const taskShotsAtom = atom<Record<string, TaskShotSet>>('taskShotImages', {})
export const taskShotErrorsAtom = atom<Record<string, string>>('taskShotOpenErrors', {})

/** 每个对象最后一次请求的清单；晚到的旧应答丢掉。 */
const requested = new Map<string, string>()

export function resetTaskShots(): void {
  requested.clear()
  set(taskShotsAtom, {})
  set(taskShotErrorsAtom, {})
  // 热重载保留内存 atom，上一次运行的「处理中」不能带过来。
  set(shotBusyAtom, '')
  set(savingAtom, '')
}

/** 清单变了才再请求；返回手头的应答，可以在绘制时调用。 */
export function loadTaskShots(owner: ShotOwner, shots: TaskShot[]): TaskShotSet | undefined {
  const key = ownerKey(owner)
  const sig = JSON.stringify(shots.map((shot) => shot.id))
  if (requested.get(key) !== sig) {
    requested.set(key, sig)
    void fetchShots(owner, sig)
  }
  return read(taskShotsAtom)[key]
}

async function fetchShots(owner: ShotOwner, sig: string): Promise<void> {
  const key = ownerKey(owner)
  let next: TaskShotSet
  try {
    const { images } = await plugin.request('shots.images', owner)
    next = { images, error: '' }
  } catch (error) {
    next = { images: [], error: errorText(error) }
  }
  if (requested.get(key) === sig) {
    update(taskShotsAtom, (map) => ({ ...map, [key]: next }))
  }
}

export async function openTaskShot(owner: ShotOwner, id: string): Promise<void> {
  const key = `${ownerKey(owner)}:${id}`
  const put = (error: string): void =>
    update(taskShotErrorsAtom, (map) => ({ ...map, [key]: error }))
  put('')
  try {
    await plugin.request('shots.open', { ...owner, id })
  } catch (error) {
    put(errorText(error))
  }
}

type ShotNotices = { formId: string; items: { id: number; text: string }[] }
export const shotNoticesAtom = atom<ShotNotices>('shotNotices', {
  formId: '',
  items: []
})

/** 一批开始时清掉旧提示；结束时解除「处理中」。 */
export function setShotBusy(formId: string, busy: boolean): void {
  if (busy) {
    set(shotBusyAtom, formId)
    set(shotNoticesAtom, { formId, items: [] })
  } else if (read(shotBusyAtom) === formId) {
    set(shotBusyAtom, '')
  }
}

export type ShotRejection = { name: string; reason: 'type' | 'size' | 'count' | 'failed' }

function noticeText({ name, reason }: ShotRejection): string {
  if (reason === 'size') {
    return `「${name}」超过 10 MB，没有添加`
  }
  if (reason === 'type') {
    return `「${name}」不是 png / jpg / webp / gif 图片，没有添加`
  }
  if (reason === 'count') {
    return `最多 ${MAX_SHOTS} 张截图，「${name}」没有添加`
  }
  return `「${name}」保存失败，请重试`
}

export function rejectShot(formId: string, rejection: ShotRejection): void {
  const text = noticeText(rejection)
  // 表单马上要关（正在保存）时，提示得留在表单外面。
  if (read(savingAtom) === formId) {
    addSaveNotice(text)
  }
  update(shotNoticesAtom, (before) => ({
    formId,
    items: [...(before.formId === formId ? before.items : []), noticeOf(text)]
  }))
}

export function addShot(
  formId: string,
  shot: { src: string; preview: string; name: string }
): void {
  const draft = read(draftAtom)
  const added: DraftShot = { src: shot.src, preview: shot.preview, name: shot.name }
  if (!draft || formIdOf(draft) !== formId) {
    discardUploads([added])
    addSaveNotice(`「${shot.name}」没有加上：表单已经关闭`)
    return
  }
  const shots = draftShots(draft)
  if (shots.length >= MAX_SHOTS) {
    discardUploads([added])
    rejectShot(formId, { name: shot.name, reason: 'count' })
    return
  }
  patchDraft({ shots: [...shots, added] })
}

export function removeShot(index: number): void {
  const draft = read(draftAtom)
  if (!draft) {
    return
  }
  const shots = draftShots(draft)
  discardUploads(shots.slice(index, index + 1))
  patchDraft({ shots: shots.filter((_, at) => at !== index) })
}
