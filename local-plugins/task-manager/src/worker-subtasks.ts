// subtasks.* 处理器。
import { stageRefusal } from '../bin/task-plan-review.mjs'
import { buildSubtaskMessage } from './domain/assign-message'
import {
  addSubtask,
  assignSubtask,
  checkAssignable,
  deleteSubtask,
  findSubtask,
  isDispatchId,
  linkDispatch,
  passSubtask,
  updateSubtask,
  type RuleResult
} from './domain/subtask-rules'
import { LIMITS, OWNER_NAME, type Task } from './domain/task-model'
import { installCli } from './integration/cli-installer'
import { HandoffError, hostCanHandoff } from './integration/orca-host-handoff'
import { readReviewSince } from './storage/plan-review-store'
import { removePlans } from './storage/plan-store'
import { errorCode } from './type-guards'
import {
  assignContext,
  fail,
  findTask,
  handoff,
  mutateTask,
  newId,
  reason,
  syncCli,
  type WorkerContext
} from './worker-shared'
import { removeShotsOf, savingShots, withSubShots } from './worker-shots'

function unwrap(result: RuleResult): Task {
  if (!result.ok) {
    throw fail(result.code, result.message)
  }
  return result.task
}

export function registerSubtaskHandlers(context: WorkerContext): void {
  const { orca } = context
  const inflight = new Set<string>()
  const now = (): string => new Date().toISOString()

  orca.panels.handle('subtasks.create', async ({ taskId, title, description, shots }) => {
    const task = await savingShots(context, (saving) =>
      mutateTask(context, taskId, (current) => {
        const id = newId('s', Date.now())
        const at = now()
        const added = unwrap(
          addSubtask(current, { title, description }, { id, now: at, by: OWNER_NAME })
        )
        return withSubShots(saving, added, id, shots, at)
      })
    )
    await syncCli(context)
    return task
  })

  orca.panels.handle('subtasks.update', async ({ taskId, subId, patch }) => {
    const task = await savingShots(context, (saving) =>
      mutateTask(context, taskId, async (current) => {
        const at = now()
        const sub = findSubtask(current, subId)
        if (sub && patch?.stage && patch.stage !== sub.stage) {
          const since = await readReviewSince(context.store().dataDir)
          const refusal = stageRefusal(sub, since, patch.stage)
          if (refusal) {
            throw fail('plan_unconfirmed', refusal)
          }
        }
        const updated = unwrap(updateSubtask(current, subId, patch ?? {}, at, OWNER_NAME))
        return withSubShots(saving, updated, subId, patch?.shots, at)
      })
    )
    await syncCli(context)
    return task
  })

  orca.panels.handle('subtasks.delete', async ({ taskId, subId }) => {
    let removedKey = ''
    const task = await mutateTask(context, taskId, (current) => {
      removedKey = findSubtask(current, subId)?.key ?? ''
      return unwrap(deleteSubtask(current, subId, now()))
    })
    await removePlans(context.store().dataDir, [subId], (message) => orca.log(message))
    await removeShotsOf(context, [{ id: subId, key: removedKey }])
    return task
  })

  // 只有面板能直接通过；命令没有入口。登记状态在锁内按最新数据检查。
  orca.panels.handle('subtasks.pass', async ({ taskId, subId }) => {
    const task = await mutateTask(context, taskId, (current) =>
      unwrap(passSubtask(current, subId, now(), OWNER_NAME))
    )
    await syncCli(context)
    return task
  })

  orca.panels.handle('subtasks.assign', async ({ taskId, subId, bot }) => {
    const name = typeof bot === 'string' ? bot.trim() : ''
    if (name === '' || name.length > LIMITS.actor * 2) {
      throw fail('invalid', '请选择要指派的 Bot')
    }
    const slot = `${taskId}/${subId}`
    if (inflight.has(slot)) {
      throw fail('busy', '这个子任务正在指派中，请稍候')
    }
    inflight.add(slot)
    try {
      const current = await findTask(context, taskId)
      const checked = checkAssignable(current, subId)
      if (!checked.ok) {
        throw fail(checked.code, checked.message)
      }
      const { sub } = checked
      if (!hostCanHandoff(orca)) {
        const error = new HandoffError('orca_outdated', 'host method bots.handoff is missing')
        orca.log(`指派 ${sub.key} 给 ${name} 失败：${error.detail}`)
        throw fail(error.code, error.message)
      }
      let scriptPath: string
      try {
        scriptPath = await installCli({
          pluginDir: context.deps().pluginDir,
          dataDir: context.store().dataDir
        })
      } catch (error) {
        throw fail(
          'cli_install_failed',
          `准备状态回写命令失败，未发送，任务未改动：${reason(error)}`
        )
      }
      const owner = sub.acceptance ? sub : current
      const assign = await assignContext(context.store().dataDir, name, scriptPath, [owner])
      const message = buildSubtaskMessage(current, sub, assign)
      const { chatId } = await handoff(orca, sub.key, {
        bot: name,
        title: message.subject,
        body: message.body
      })
      try {
        return await mutateTask(context, taskId, (latest) =>
          unwrap(assignSubtask(latest, subId, { bot: name, chatId, now: now(), by: OWNER_NAME }))
        )
      } catch (error) {
        throw fail(
          errorCode(error) ?? 'io',
          `已发给 Bot「${name}」，但记录指派失败：${reason(error)}`
        )
      }
    } finally {
      inflight.delete(slot)
    }
  })

  orca.panels.handle('subtasks.link', async ({ taskId, dispatchId, subId }) => {
    if (!isDispatchId(dispatchId)) {
      throw fail('invalid', '派发编号格式不对（应为 ctx_…）')
    }
    const { task, count } = await context.store().transact((data) => {
      const linked = linkDispatch(data.tasks, { taskId, dispatchId, subId: subId ?? null }, now())
      if (!linked.ok) {
        throw fail(linked.code, linked.message)
      }
      return {
        data: { ...data, tasks: linked.tasks },
        result: { task: linked.task, count: linked.tasks.length }
      }
    })
    context.changed(count)
    return task
  })
}
