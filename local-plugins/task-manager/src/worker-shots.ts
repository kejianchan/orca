// shots.* 处理器，以及四个保存请求共用的「先存图、再写数据、最后删旧图」。
import { findSubtask } from './domain/subtask-rules'
import { safeShots } from './domain/shot-names'
import type { Task, TaskShot } from './domain/task-model'
import { originalShot, shotImages } from './storage/shot-display'
import type { ShotOwner } from './storage/shot-files'
import {
  createShotSave,
  discardUploads,
  removeShotFolders,
  removeStaleUploads,
  type ShotSave
} from './storage/shot-store'
import { fail, findTask, imagesDir, reason, type WorkerContext } from './worker-shared'

function save(context: WorkerContext): ShotSave {
  return createShotSave({
    dataDir: context.store().dataDir,
    imagesDir: () => imagesDir(context.orca),
    log: (message) => context.orca.log(message)
  })
}

/** 上一次带图保存（含回滚、清理）结束的时刻。 */
let lastSave: Promise<unknown> = Promise.resolve()

/**
 * `write` 里要写任务数据；它抛错时撤掉本次写的图，成功后清掉移除的图和用过的上传。
 * 一次做完再做下一次：回滚在数据锁外删空目录，不能和下一次建目录交错。
 */
export function savingShots<T>(
  context: WorkerContext,
  write: (shots: ShotSave) => Promise<T>
): Promise<T> {
  const next = lastSave.then(() => saveOnce(context, write))
  lastSave = next.catch(() => undefined)
  return next
}

async function saveOnce<T>(
  context: WorkerContext,
  write: (shots: ShotSave) => Promise<T>
): Promise<T> {
  const shots = save(context)
  let result: T
  try {
    result = await write(shots)
  } catch (error) {
    await shots.rollback()
    throw error
  }
  await shots.commit()
  return result
}

/** 带上保存后的清单；`inputs` 为 undefined 表示不动。清单有变化时刷新更新时间。 */
export async function withShots<T extends { shots?: TaskShot[]; updatedAt: string }>(
  shots: ShotSave,
  owner: ShotOwner,
  item: T,
  inputs: unknown,
  now: string
): Promise<T> {
  if (inputs === undefined) {
    return item
  }
  const current = item.shots ?? []
  const next = await shots.stage(owner, current, inputs)
  if (next.length === current.length && next.every((shot, index) => shot === current[index])) {
    return item
  }
  const changed: T = { ...item, updatedAt: now }
  if (next.length > 0) {
    changed.shots = next
  } else {
    delete changed.shots
  }
  return changed
}

/** 给 `task` 里的一个子任务换清单；子任务和父任务的更新时间一起变。 */
export async function withSubShots(
  shots: ShotSave,
  task: Task,
  subId: string,
  inputs: unknown,
  now: string
): Promise<Task> {
  const sub = findSubtask(task, subId)
  if (!sub) {
    return task
  }
  const next = await withShots(shots, sub, sub, inputs, now)
  return next === sub
    ? task
    : {
        ...task,
        subtasks: (task.subtasks ?? []).map((item) => (item.id === subId ? next : item)),
        updatedAt: now
      }
}

export async function removeShotsOf(
  context: WorkerContext,
  owners: readonly ShotOwner[]
): Promise<void> {
  const log = (message: string): void => context.orca.log(message)
  const images = await imagesDir(context.orca).catch((error: unknown) => {
    log(`删除截图显示副本失败：${reason(error)}`)
    return null
  })
  await removeShotFolders(context.store().dataDir, images, owners, log)
}

/** 启动后第一次读列表时清一次残留上传。 */
export async function cleanStaleUploads(context: WorkerContext): Promise<void> {
  try {
    const images = await imagesDir(context.orca)
    if (images) {
      await removeStaleUploads(images)
    }
  } catch (error) {
    context.orca.log(`清理过期的截图上传失败：${reason(error)}`)
  }
}

async function findOwner(context: WorkerContext, taskId: string, subId: string | null) {
  const task = await findTask(context, taskId)
  const item = subId === null ? task : findSubtask(task, subId)
  if (!item) {
    throw fail('not_found', '找不到这条子任务，可能已被删除')
  }
  return item
}

export function registerShotHandlers(context: WorkerContext): void {
  context.orca.panels.handle('shots.images', async ({ taskId, subId }) => {
    const item = await findOwner(context, taskId, subId ?? null)
    const shots = item.shots ?? []
    if (shots.length === 0) {
      return { images: [] }
    }
    const images = await imagesDir(context.orca)
    if (!images) {
      throw fail('unsupported', '当前 Orca 版本不能显示图片，请更新 Orca')
    }
    return {
      images: await shotImages({ dataDir: context.store().dataDir, imagesDir: images }, item, shots)
    }
  })

  context.orca.panels.handle('shots.open', async ({ taskId, subId, id }) => {
    const item = await findOwner(context, taskId, subId ?? null)
    const shot = safeShots(item.key, item.shots).find((entry) => entry.id === id)
    if (!shot) {
      throw fail('not_found', '找不到这张截图')
    }
    const path = await originalShot(context.store().dataDir, item.key, shot)
    if (!path) {
      throw fail('shot_missing', '原图不在了')
    }
    try {
      await context.deps().openFile(path)
    } catch (error) {
      throw fail('open_failed', `打不开这张图片：${reason(error)}`)
    }
    return { ok: true as const }
  })

  context.orca.panels.handle('shots.discard', async ({ uploads }) => {
    const images = await imagesDir(context.orca)
    if (images) {
      await discardUploads(images, uploads)
    }
    return { ok: true as const }
  })
}
