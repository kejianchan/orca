// 打回修复：把这一轮还没打回的失败用例合成一条消息，发到负责人当初指派的会话（没有就发主会话），
// 再记录。先查 Bot 和会话，再按最新数据核对，然后发送；与验收通过通知共用定位和发送。
import { join } from 'node:path'
import { checkAcceptance } from '../domain/acceptance'
import { registrationId } from '../domain/acceptance-link'
import { sameRegistration } from '../domain/acceptance-manual'
import { dispatchIdsFor } from '../domain/dispatch-view'
import { assignedChat } from '../domain/pass-notice'
import { sendBackState, sendBackTarget, type SendBackTarget } from '../domain/send-back'
import { buildSendBackMessage } from '../domain/send-back-message'
import { OWNER_NAME, type SendBackRecord, type Task } from '../domain/task-model'
import { errorCode } from '../type-guards'
import { fail, findTask, mutateTask, notFound, reason, type WorkerContext } from '../worker-shared'
import { cachedCases } from './acceptance-case-loader'
import { acceptanceStatus, watchStarts } from './acceptance-runner'
import { listRuns, runShots } from './acceptance-runs'
import { installCli } from './cli-installer'
import { readRelations } from './dispatch-reader'
import type { RunOrca } from './orca-cli'
import { deliver, locate as locateChat, reasonOf, type Place } from './pass-notify-send'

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

/** 从收到请求起，这么久之内一定给出结论；面板等得比它长（见 panel-send-back-state）。 */
const DEADLINE_MS = 27_000
/** 查 Bot 和会话合计最多用这么久，剩下的都留给发送。 */
const LOOKUP_MS = 10_000
/** 只剩这么点时间就不发了：发出去多半等不到答复。 */
const SEND_MIN_MS = 5_000

const stale = (): Error => fail('stale', '情况已经变了，请刷新后再看')
const notSent = (why: string): Error => fail('not_sent', `没发出去：${why}`)

/** 每条命令只给到 until 为止的时间（真实命令到点结束子进程），到点即抛错，迟到的答复不再理会。 */
function boundedOrca(context: WorkerContext, until: number): RunOrca {
  return (args) => {
    const timeoutMs = until - Date.now()
    const late = (): Error => new Error('orca 命令超时没有答复')
    if (timeoutMs <= 0) {
      return Promise.reject(late())
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(late()), timeoutMs)
    })
    return Promise.race([context.deps({ timeoutMs }).runOrca(args), expired]).finally(() =>
      clearTimeout(timer)
    )
  }
}

/** 子任务单独指派过的看子任务，跟随父任务（含借用父任务用例）的看父任务。 */
const originChat = (task: Task, subId: string | null): string | null =>
  assignedChat(task, task.subtasks?.find((sub) => sub.id === subId) ?? null)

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

type Sent = {
  subId: string | null
  bot: string
  at: string
  sendBack: SendBackRecord
}

/**
 * 只追加操作记录，不改 assignee、status。不追加指派历史：它表示「指派新开的会话」，派发按它归类。
 */
function record(task: Task, { subId, bot, at, sendBack }: Sent): Task {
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
        ? { ...sub, activity: [...sub.activity, { ...entry, from: sub.assignee }], updatedAt: at }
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
    sendBack.registered === registrationId(request) &&
    sendBack.runId === request.runId &&
    request.caseIds.some((id) => sendBack.caseIds.includes(id))
  )
}

export async function sendBack(context: WorkerContext, request: SendBackRequest): Promise<Task> {
  const deadline = Date.now() + DEADLINE_MS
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
    const addressee = recipient(owner)
    const chat = originChat(first, owner.subId)
    let scriptPath: string
    try {
      scriptPath = await installCli({ pluginDir: context.deps().pluginDir, dataDir })
    } catch (error) {
      throw fail('cli_install_failed', `准备状态回写命令失败，未发送，任务未改动：${reason(error)}`)
    }
    // 慢的读取放在核对之前，核对到发送之间不再读别的。
    const { titles, shots, relations } = await materials(dataDir, first, owner, request.runId)
    const note = (what: string, error: unknown): void =>
      orca.log(`打回 ${owner.item.key} 给 ${addressee} ${what}：${reasonOf(error)}`)
    let place: Place
    try {
      const lookup = boundedOrca(context, Math.min(Date.now() + LOOKUP_MS, deadline))
      place = await locateChat(lookup, { bot: addressee, chat })
    } catch (error) {
      note('没发出去', error)
      throw notSent(reasonOf(error))
    }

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
    if (
      target.item.id !== owner.item.id ||
      !latest ||
      !sameRegistration(latest, request) ||
      bot !== addressee ||
      originChat(task, target.subId) !== chat
    ) {
      throw stale()
    }
    const state = sendBackState({ activity: target.item.activity, acceptance: latest, ...status })
    const wanted = new Set(request.caseIds)
    // 从这里到发起发送命令之间没有 await：启动插不进来，也不再读别的。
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
      dispatches: dispatchIdsFor(task, target.subId, relations)
    })
    if (deadline - Date.now() < SEND_MIN_MS) {
      throw notSent('准备时间过长，请再点一次')
    }
    const delivery = await deliver(
      boundedOrca(context, deadline),
      { bot, chat, title: message.subject, body: message.body },
      place,
      { halted: () => Date.now() >= deadline, onError: (error) => note('结果不确定', error) }
    )
    if (delivery.state === 'failed') {
      throw notSent(delivery.reason)
    }
    if (delivery.state === 'unsure') {
      throw fail('unsure', `不确定有没有发出去，请先到 Bot「${bot}」的会话里看，没收到再点`)
    }
    const at = new Date().toISOString()
    const reasons = Object.fromEntries(
      cases.filter((item) => item.manual).map((item) => [item.id, item.reason])
    )
    return await save(context, request.taskId, slot, {
      subId: target.subId,
      bot,
      at,
      sendBack: {
        registered: registrationId(latest),
        runId: state.runId,
        caseIds: state.pending,
        reasons,
        ...(delivery.home ? { home: delivery.home } : {})
      }
    })
  } finally {
    inflight.delete(slot)
  }
}
