// 表单草稿到请求的写法，以及截图项的类型与丢弃。
import { atom, plugin, update } from 'orca'
import type { ShotInput, TaskInput } from './domain/task-model'
import type { Draft } from './panel-state'

/** 正在处理图片的表单编号；空串 = 没有。不持久化。 */
export const shotBusyAtom = atom('shotBusy', '')
/** 正在保存的表单编号；空串 = 没有。按表单记，上一个没返回的保存不挡新表单。 */
export const savingAtom = atom('draftSaving', '')

/** 表单关了也要让主人看到的话：保存失败、没加上的图。 */
export const saveNoticesAtom = atom<{ id: number; text: string }[]>('saveNotices', [])

let lastNoticeId = 0
export const noticeOf = (text: string): { id: number; text: string } => ({
  id: ++lastNoticeId,
  text
})

export function addSaveNotice(text: string): void {
  update(saveNoticesAtom, (items) => [...items, noticeOf(text)])
}

export const formIdOf = (draft: Draft): string => draft.formId ?? 'restored'

/** 表单里的一张截图：已保存的只记编号，刚上传的带 ImageInput 给的路径。 */
export type DraftShot =
  | { id: string; name: string }
  | { src: string; preview: string; name: string }

export const newFormId = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export const toShotInput = (shot: DraftShot): ShotInput =>
  'src' in shot ? { src: shot.src, preview: shot.preview, name: shot.name } : { id: shot.id }

/** 删掉没保存的上传；删不掉由后台过期清理兜底。 */
export function discardUploads(shots: DraftShot[]): void {
  const uploads = shots.flatMap((shot) => ('src' in shot ? [toShotInput(shot)] : []))
  if (uploads.length > 0) {
    void plugin.request('shots.discard', { uploads }).catch(() => {})
  }
}

export function toInput(draft: Draft): TaskInput {
  return {
    title: draft.title,
    source: draft.source,
    description: draft.description,
    priority: draft.priority,
    status: draft.status,
    planDate: draft.planDate,
    dueDate: draft.dueDate,
    ...(draft.needsRelease === undefined ? {} : { needsRelease: draft.needsRelease })
  }
}
