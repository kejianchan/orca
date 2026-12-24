// subtasks.plan / planFile / openPlanFile 处理器。
import { readFile } from 'node:fs/promises'
import { inspectImage } from './domain/image-header'
import { isOpenablePlanPath, planItems } from './domain/plan-files'
import { findSubtask } from './domain/subtask-rules'
import type { SubPlanFileContent, SubTask } from './domain/task-model'
import { copyPlanImage, findArchive, isOriginalInPlace, readPlanText } from './storage/plan-store'
import { fail, findTask, imagesDir, reason, type WorkerContext } from './worker-shared'

const MISSING = '方案内容读不到，请让 Bot 重新登记'

export function registerPlanHandlers(context: WorkerContext): void {
  const { orca } = context

  const findSub = async (taskId: string, subId: string): Promise<SubTask> => {
    const sub = findSubtask(await findTask(context, taskId), subId)
    if (!sub) {
      throw fail('not_found', '找不到这条子任务，可能已被删除')
    }
    return sub
  }

  /** 面板只给编号：路径永远按最新登记取。 */
  const findItem = async (taskId: string, subId: string, fileId: string) => {
    const sub = await findSub(taskId, subId)
    const plan = sub.plan
    const item = plan ? planItems(plan).find((f) => f.id === fileId) : undefined
    if (!plan || !item) {
      throw fail('not_found', '找不到这个方案文件，可能已被移除')
    }
    const archive = await findArchive(context.store().dataDir, sub.id, plan, item)
    return { sub, item, archive }
  }

  orca.panels.handle('subtasks.plan', async ({ taskId, subId }) => {
    const { plan } = await findSub(taskId, subId)
    if (!plan) {
      return { plan: null }
    }
    const files = planItems(plan).map((f) => ({ ...f, openable: isOpenablePlanPath(f.path) }))
    return { plan: { path: plan.path, by: plan.by, at: plan.at, files } }
  })

  orca.panels.handle(
    'subtasks.planFile',
    async ({ taskId, subId, fileId }): Promise<SubPlanFileContent> => {
      const { sub, item, archive } = await findItem(taskId, subId, fileId)
      if (!archive) {
        throw fail('plan_missing', MISSING)
      }
      if (item.kind === 'text') {
        const text = await readPlanText(archive)
        if (!text) {
          throw fail('plan_missing', MISSING)
        }
        return { kind: 'text', ...text }
      }
      let bytes: Uint8Array
      try {
        bytes = await readFile(archive.path)
      } catch {
        throw fail('plan_missing', MISSING)
      }
      const hint = isOpenablePlanPath(item.path) ? '，请点「打开」查看' : ''
      const info = inspectImage(bytes)
      if ('error' in info) {
        return { kind: 'image', reason: `${info.error}${hint}` }
      }
      const images = await imagesDir(orca)
      if (!images) {
        return { kind: 'image', reason: `当前 Orca 版本不支持在面板里显示图片${hint}` }
      }
      try {
        const target = {
          dataDir: context.store().dataDir,
          imagesDir: images,
          subId: sub.id,
          fileId: item.id
        }
        return { kind: 'image', src: await copyPlanImage(target, bytes, info.extension) }
      } catch (error) {
        return { kind: 'image', reason: `图片显示不了：${reason(error)}${hint}` }
      }
    }
  )

  orca.panels.handle('subtasks.openPlanFile', async ({ taskId, subId, fileId }) => {
    const { item, archive } = await findItem(taskId, subId, fileId)
    if (!isOpenablePlanPath(item.path)) {
      throw fail(
        'unsupported',
        item.path === '' ? '文字说明没有可打开的文件' : '这种文件只能在面板里查看，不能直接打开'
      )
    }
    // 原文件还在原处就开原文件（最新内容），否则开存档。
    const original = await isOriginalInPlace(item.path, archive?.location ?? '0')
    const target = original ? item.path : archive?.path
    if (!target) {
      throw fail('plan_missing', MISSING)
    }
    try {
      await context.deps().openFile(target)
    } catch (error) {
      throw fail('open_failed', `系统打不开这个文件：${reason(error)}`)
    }
    return { ok: true as const }
  })
}
