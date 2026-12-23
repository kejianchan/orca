// acceptance.* 处理器。
import { findSubtask } from './domain/subtask-rules'
import { AcceptanceError } from './integration/acceptance-error'
import { removeProject, saveProject } from './integration/acceptance-projects'
import {
  acceptanceStatus,
  listAcceptanceCases,
  registration,
  startAcceptance,
  stopAcceptance,
  type AcceptanceTarget
} from './integration/acceptance-runner'
import {
  detectFromRegistration,
  detectFromRoot,
  listProjects
} from './integration/acceptance-suggest'
import { fail, findTask, syncCli, type WorkerContext } from './worker-shared'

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
  panels.handle('acceptance.status', (input) => run(input, acceptanceStatus))
  panels.handle('acceptance.stop', (input) => run(input, stopAcceptance))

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
