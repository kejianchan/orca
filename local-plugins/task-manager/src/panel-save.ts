// 保存表单。保存期间主人可能取消、另开表单或又拖进图：结果只回到发起它的那张表单。
import { plugin, read, set, update } from 'orca'
import type { TaskInput } from './domain/task-model'
import { validateInput } from './domain/task-rules'
import {
  addSaveNotice,
  discardUploads,
  formIdOf,
  savingAtom,
  shotBusyAtom,
  toInput,
  toShotInput
} from './panel-draft'
import { watchCancelled } from './panel-cancelled-state'
import { askReleaseSkip, needsSkipConfirm } from './panel-release-skip'
import { draftAtom, errorText, refresh, tasksAtom, type Draft } from './panel-state'

function sendDraft(draft: Draft, base: TaskInput): Promise<unknown> {
  const shots = draft.shots ? { shots: draft.shots.map(toShotInput) } : {}
  const input = { ...base, ...shots }
  if (!draft.sub) {
    return draft.id === null
      ? plugin.request('tasks.create', input)
      : plugin.request('tasks.update', { id: draft.id, patch: input })
  }
  const { taskId, subId } = draft.sub
  const { title, description } = draft
  return subId === null
    ? plugin.request('subtasks.create', { taskId, title, description, ...shots })
    : plugin.request('subtasks.update', {
        taskId,
        subId,
        patch: { title, description, ...shots }
      })
}

/** 当前打开的还是这张表单时返回它。 */
function stillOpen(formId: string): Draft | null {
  const current = read(draftAtom)
  return current && formIdOf(current) === formId ? current : null
}

/** 保存请求发出后才到的图没进任务：等它处理完，逐张说明并丢掉上传。 */
async function reportLateShots(sent: Draft, formId: string): Promise<void> {
  while (read(shotBusyAtom) === formId && stillOpen(formId)) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const included = new Set((sent.shots ?? []).flatMap((s) => ('src' in s ? [s.src] : [])))
  const late = (stillOpen(formId)?.shots ?? []).filter((s) => 'src' in s && !included.has(s.src))
  for (const shot of late) {
    addSaveNotice(`「${shot.name}」没有加上：拖进来时任务已经在保存`)
  }
  discardUploads(late)
}

export async function saveDraft(): Promise<void> {
  const draft = read(draftAtom)
  if (!draft) {
    return
  }
  const formId = formIdOf(draft)
  if (read(savingAtom) === formId) {
    return
  }
  // 拖入、粘贴后立刻点保存时按钮可能还没变灰，但「处理中」事件一定先到。
  if (read(shotBusyAtom) === formId) {
    set(draftAtom, { ...draft, error: '图片还在添加，添加完再点「保存」' })
    return
  }
  const input = toInput(draft)
  const checked = validateInput(input)
  if (!checked.ok) {
    set(draftAtom, { ...draft, error: checked.message })
    return
  }
  // 要先确认的「已完成」不随表单提交：其他改动照常保存，状态留给卡片里确认。
  const before = draft.sub ? undefined : read(tasksAtom).find((t) => t.id === draft.id)
  const ask =
    before !== undefined &&
    needsSkipConfirm(before, draft.status, draft.needsRelease ?? before.needsRelease)
  set(savingAtom, formId)
  try {
    await sendDraft(draft, ask ? { ...input, status: before.status } : input)
    await reportLateShots(draft, formId)
  } catch (error) {
    if (stillOpen(formId)) {
      // 保留保存途中新加的图。
      update(draftAtom, (current) => current && { ...current, error: errorText(error) })
    } else {
      addSaveNotice(`「${draft.title}」保存失败：${errorText(error)}`)
      discardUploads(draft.shots ?? [])
    }
    return
  } finally {
    if (read(savingAtom) === formId) {
      set(savingAtom, '')
    }
  }
  if (stillOpen(formId)) {
    set(draftAtom, null)
  }
  await refresh()
  const after = read(tasksAtom).find((t) => t.id === before?.id)
  if (ask && after) {
    askReleaseSkip(after)
  } else if (after?.status === 'cancelled' && before?.status !== 'cancelled') {
    watchCancelled(after.id, null)
  }
}
