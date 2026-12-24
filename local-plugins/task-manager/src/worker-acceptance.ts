// acceptance.* 处理器。
import { taskChangedAt } from './domain/acceptance-link'
import { findSubtask } from './domain/subtask-rules'
import { registration } from './integration/acceptance-case-loader'
import { AcceptanceError } from './integration/acceptance-error'
import { ensureLinkSince } from './integration/acceptance-link'
import { markAcceptance } from './integration/acceptance-marks'
import { removeProject, saveProject } from './integration/acceptance-projects'
import {
  acceptanceStatus,
  listAcceptanceCases,
  openShot,
  shotImages,
  startAcceptance,
  stopAcceptance,
  type AcceptanceTarget
} from './integration/acceptance-runner'
import {
  detectFromRegistration,
  detectFromRoot,
  listProjects
} from './integration/acceptance-suggest'
import { sendBack } from './integration/send-back'
import { isRecord } from './type-guards'
import { fail, findTask, reason, syncCli, type WorkerContext } from './worker-shared'

type Input = { taskId: string; subId: string | null }

/** 业务失败带上给面板的 code。 */
async function reported<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof AcceptanceError) {
      throw fail(error.code, error.message)
    }
    throw error
  }
}

const UNSUPPORTED = '当前 Orca 版本不支持在面板里显示截图，请更新 Orca'

/** 插件的图片目录由宿主给；旧版 Orca 没有这个方法。 */
async function imagesDir({ orca }: WorkerContext): Promise<string> {
  if (!orca.host.has('storage.imagesDir')) {
    throw new AcceptanceError('unsupported', UNSUPPORTED)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 本机生成的类型还没有这个方法；返回值下面逐项核对。
  const host = orca.host as unknown as { call: (method: string, params: object) => unknown }
  const answer: unknown = await host.call('storage.imagesDir', {})
  if (!isRecord(answer) || typeof answer.path !== 'string') {
    throw new AcceptanceError('unsupported', UNSUPPORTED)
  }
  return answer.path
}

export function registerAcceptanceHandlers(context: WorkerContext): void {
  const run = async <T>(
    { taskId, subId }: Input,
    action: (target: AcceptanceTarget) => Promise<T>
  ): Promise<T> => {
    const task = await findTask(context, taskId)
    const item = subId ? findSubtask(task, subId) : task
    if (!item) {
      throw fail('not_found', '找不到这条子任务，可能已被删除')
    }
    return reported(() =>
      action({
        dataDir: context.store().dataDir,
        taskId,
        itemId: item.id,
        acceptance: item.acceptance
      })
    )
  }
  const { panels } = context.orca

  panels.handle('acceptance.cases', (input) => run(input, listAcceptanceCases))
  panels.handle('acceptance.start', (input) =>
    run(input, (target) => startAcceptance(target, { pluginDir: context.deps().pluginDir }))
  )
  panels.handle('acceptance.status', async (input) => {
    const status = await run(input, acceptanceStatus)
    // 执行结束由读状态发现；后台联动，不拖慢每秒一次的读取。
    if (status.run?.state !== 'running') {
      context.link()
    }
    return status
  })
  panels.handle('acceptance.stop', (input) => run(input, stopAcceptance))
  panels.handle('acceptance.openShot', async (input) => {
    await run(input, (target) => openShot(target, input, context.deps().openFile))
    return { ok: true as const }
  })
  panels.handle('acceptance.shotImages', (input) =>
    run(input, (target) => shotImages(target, input, () => imagesDir(context)))
  )
  // 只有面板能标人工用例；命令没有入口。
  panels.handle('acceptance.mark', async (input) => {
    const result = await run(input, async (target) => {
      // 启用时间要早于这次标记；记不下来不能挡住标记。
      await ensureLinkSince(target.dataDir).catch((error: unknown) => {
        context.orca.log(`记录验收联动启用时间失败：${reason(error)}`)
      })
      await markAcceptance(
        target,
        input,
        async () => {
          const task = await findTask(context, input.taskId)
          return (input.subId ? findSubtask(task, input.subId) : task)?.acceptance
        },
        async () => taskChangedAt(await findTask(context, input.taskId))
      )
      return acceptanceStatus(target)
    })
    // 任务数据文件没改，监听不到：直接推送让其他面板刷新。
    context.changed((await context.store().read()).tasks.length)
    return result
  })

  panels.handle('acceptance.sendBack', (input) => sendBack(context, input))

  const dataDir = (): string => context.store().dataDir
  panels.handle('acceptance.projects', () => listProjects(dataDir()))
  panels.handle('acceptance.detect', (input) =>
    'root' in input
      ? reported(() => detectFromRoot(dataDir(), input.root))
      : run(input, async (target) => {
          const { acceptance, ref } = registration(target)
          return detectFromRegistration(target.dataDir, acceptance.workdir, ref.repo)
        })
  )
  panels.handle('acceptance.saveProject', async (input) => {
    const saved = await reported(() => saveProject(dataDir(), input))
    await syncCli(context)
    return saved
  })
  panels.handle('acceptance.removeProject', ({ id }) =>
    reported(() => removeProject(dataDir(), id))
  )
}
