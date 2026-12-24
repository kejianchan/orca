// 打回修复：按最新数据核对，把这一轮还没打回的失败用例合成一条消息发给负责人，再记录。
import { join } from 'node:path'
import { checkAcceptance } from '../domain/acceptance'
import { registrationId } from '../domain/acceptance-link'
import { sameRegistration } from '../domain/acceptance-manual'
import { classifyDispatches } from '../domain/dispatch-view'
import { sendBackState, sendBackTarget, type SendBackTarget } from '../domain/send-back'
import { buildSendBackMessage } from '../domain/send-back-message'
import { OWNER_NAME, type SendBackRecord, type Task } from '../domain/task-model'
import { errorCode } from '../type-guards'
import {
  fail,
  findTask,
  handoff,
  mutateTask,
  notFound,
  reason,
  type WorkerContext
} from '../worker-shared'
import { cachedCases } from './acceptance-case-loader'
import { acceptanceStatus, watchStarts } from './acceptance-runner'
import { listRuns, runShots } from './acceptance-runs'
import { installCli } from './cli-installer'
import { readRelations } from './dispatch-reader'
import { HandoffError, hostCanHandoff } from './orca-host-handoff'

export type SendBackRequest = {
  taskId: string
  subId: string | null
  /** 以下四项是面板当时显示的登记、执行、待打回编号。 */
  ref: string
  products: string[]
  runId: string | null
  caseIds: string[]
}

const isStrings = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

function checkRequest({ taskId, subId, ref, products, runId, caseIds }: SendBackRequest): void {
  if (
    typeof taskId !== 'string' ||
    (subId !== null && typeof subId !== 'string') ||
    typeof ref !== 'string' ||
    !isStrings(products) ||
    (runId !== null && typeof runId !== 'string') ||
    !isStrings(caseIds)
  ) {
    throw fail('invalid', '打回请求格式不对')
  }
}

const stale = (): Error => fail('stale', '情况已经变了，请刷新后再看')

function locate(task: Task, subId: string | null): SendBackTarget {
  const target = sendBackTarget(task, subId)
  if (!target) {
    throw fail('not_found', '找不到这条子任务，可能已被删除')
  }
  return target
}

function recipient({ closed, bot }: SendBackTarget): string {
  if (closed) {
    throw fail('closed', '任务已完成、待发布或已取消，不能打回')
  }
  if (!bot) {
    throw fail('no_assignee', '还没有负责人，请先指派')
  }
  return bot
}

/** 标题、截图、派发编号：读不到就缺着，不挡打回。 */
async function materials(
  dataDir: string,
  task: Task,
  target: SendBackTarget,
  runId: string | null
) {
  const { acceptance, id } = target.item
  const ref = acceptance ? checkAcceptance(acceptance) : null
  const cases = acceptance && ref ? await cachedCases(dataDir, acceptance, ref) : null
  const record = runId
    ? (await listRuns(dataDir, task.id, id)).find((item) => item.runId === runId)
    : undefined
  const shots = record ? await runShots(dataDir, record).catch(() => null) : null
  const relations = await readRelations().catch(() => [])
  return { titles: new Map(cases?.map((item) => [item.id, item.title])), shots, relations }
}

function dispatchIds(
  task: Task,
  target: SendBackTarget,
  relations: Awaited<ReturnType<typeof readRelations>>
): string[] {
  const subtasks = (task.subtasks ?? []).filter(
    (sub) => target.subId === null || sub.id === target.subId
  )
  const linked = classifyDispatches(task, relations)
    .filter((item) => target.subId === null || item.subIds.includes(target.subId))
    .map((item) => item.relation.dispatchId)
  return [...new Set([...linked, ...subtasks.flatMap((sub) => sub.dispatches)])]
}

type Sent = {
  subId: string | null
  bot: string
  chatId: string
  at: string
  sendBack: SendBackRecord
}

/** 只追加指派历史与操作记录，不改 assignee、status。 */
function record(task: Task, { subId, bot, chatId, at, sendBack }: Sent): Task {
  const entry = {
    at,
    by: OWNER_NAME,
    action: 'assign' as const,
    to: bot,
    note: `打回修复：${sendBack.caseIds.join('、')}`,
    sendBack
  }
  if (subId === null) {
    return {
      ...task,
      assignHistory: [...task.assignHistory, { bot, at, ...(chatId ? { chatId } : {}) }],
      activity: [...task.activity, { ...entry, from: task.assignee }],
      updatedAt: at
    }
  }
  if (!task.subtasks?.some((sub) => sub.id === subId)) {
    throw notFound()
  }
  return {
    ...task,
    subtasks: task.subtasks.map((sub) =>
      sub.id === subId
        ? {
            ...sub,
            assignHistory: [...sub.assignHistory, { bot, at, chatId }],
            activity: [...sub.activity, { ...entry, from: sub.assignee }],
            updatedAt: at
          }
        : sub
    ),
    updatedAt: at
  }
}

const inflight = new Set<string>()
/** 已发出但没记录成功的那次，键同 inflight；只在内存里，插件重启后记不住。 */
const unrecorded = new Map<string, Sent>()

async function save(
  context: WorkerContext,
  taskId: string,
  slot: string,
  sent: Sent
): Promise<Task> {
  try {
    const task = await mutateTask(context, taskId, (current) => record(current, sent))
    unrecorded.delete(slot)
    return task
  } catch (error) {
    unrecorded.set(slot, sent)
    throw fail(
      errorCode(error) ?? 'io',
      `已发给 Bot「${sent.bot}」，但记录失败，请不要重复打回：${reason(error)}`
    )
  }
}

/** 这次请求里有那次已经发出去的用例。 */
function alreadySent({ sendBack }: Sent, request: SendBackRequest): boolean {
  return (
    sendBack.registered === registrationId({ ...request, by: '', at: '' }) &&
    sendBack.runId === request.runId &&
    request.caseIds.some((id) => sendBack.caseIds.includes(id))
  )
}

export async function sendBack(context: WorkerContext, request: SendBackRequest): Promise<Task> {
  checkRequest(request)
  const { orca } = context
  const { dataDir } = context.store()
  const first = await findTask(context, request.taskId)
  const owner = locate(first, request.subId)
  const slot = `${dataDir}\n${owner.item.id}`
  if (inflight.has(slot)) {
    throw fail('busy', '正在发送打回消息，请稍候')
  }
  inflight.add(slot)
  try {
    const missed = unrecorded.get(slot)
    if (missed) {
      // 先补记录：补不上就不发；这次请求的已经发过则到此为止，新的失败下次再发。
      const saved = await save(context, request.taskId, slot, missed)
      if (alreadySent(missed, request)) {
        return saved
      }
    }
    recipient(owner)
    if (!hostCanHandoff(orca)) {
      const error = new HandoffError('orca_outdated', 'host method bots.handoff is missing')
      orca.log(`打回 ${owner.item.key} 失败：${error.detail}`)
      throw fail(error.code, error.message)
    }
    let scriptPath: string
    try {
      scriptPath = await installCli({ pluginDir: context.deps().pluginDir, dataDir })
    } catch (error) {
      throw fail('cli_install_failed', `准备状态回写命令失败，未发送，任务未改动：${reason(error)}`)
    }
    // 慢的读取放在核对之前，核对到发送之间不再读别的。
    const { titles, shots, relations } = await materials(dataDir, first, owner, request.runId)

    const before = locate(await findTask(context, request.taskId), request.subId)
    const { acceptance } = before.item
    if (!acceptance || !sameRegistration(acceptance, request)) {
      throw stale()
    }
    const checked = { dataDir, taskId: request.taskId, itemId: before.item.id, acceptance }
    const startedSince = watchStarts(checked)
    const status = await acceptanceStatus(checked)
    const task = await findTask(context, request.taskId)
    const target = locate(task, request.subId)
    const bot = recipient(target)
    const latest = target.item.acceptance
    if (target.item.id !== owner.item.id || !latest || !sameRegistration(latest, request)) {
      throw stale()
    }
    const state = sendBackState({ activity: target.item.activity, acceptance: latest, ...status })
    const wanted = new Set(request.caseIds)
    // 从这里到发送之间没有 await，启动不会插进来。
    if (
      startedSince() ||
      state.runId !== request.runId ||
      state.pending.length === 0 ||
      wanted.size !== state.pending.length ||
      !state.pending.every((id) => wanted.has(id))
    ) {
      throw stale()
    }
    const cases = state.failed
      .filter((item) => wanted.has(item.id))
      .map(({ id, manual }) => ({
        id,
        manual,
        title: titles.get(id) ?? null,
        reason: (manual ? status.manual[id]?.reason : status.run?.cases[id]?.reason) ?? '',
        shots: manual
          ? []
          : (shots?.byCase[id] ?? []).flatMap((name) => shots?.paths.get(name) ?? [])
      }))
    const message = buildSendBackMessage({
      task,
      sub: task.subtasks?.find((sub) => sub.id === target.subId) ?? null,
      bot,
      scriptPath,
      acceptance: latest,
      cases,
      evidenceDir: status.run?.evidenceDir ?? '',
      marksPath: join(dataDir, 'acceptance-manual', `${target.item.id}.json`),
      dispatches: dispatchIds(task, target, relations)
    })
    const { chatId } = await handoff(orca, target.item.key, {
      bot,
      title: message.subject,
      body: message.body
    })
    const at = new Date().toISOString()
    const reasons = Object.fromEntries(
      cases.filter((item) => item.manual).map((item) => [item.id, item.reason])
    )
    return await save(context, request.taskId, slot, {
      subId: target.subId,
      bot,
      chatId,
      at,
      sendBack: {
        registered: registrationId(latest),
        runId: state.runId,
        caseIds: state.pending,
        reasons
      }
    })
  } finally {
    inflight.delete(slot)
  }
}
