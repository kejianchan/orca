// 打回修复：发送状态与提交（均不持久化）。
import { atom, plugin, read, update } from 'orca'
import { registrationId } from './domain/acceptance-link'
import {
  sendBackState,
  sendBackTarget,
  type SendBackState,
  type SendBackTarget
} from './domain/send-back'
import type { SendBackRecord, SubTask, Task } from './domain/task-model'
import {
  caseListAtom,
  codeOf,
  reloadCases,
  runsAtom,
  type AcceptanceTarget,
  type RunEntry
} from './panel-acceptance-reads'
import { registrationKey } from './panel-progress-state'
import { errorText, refresh, tasksAtom } from './panel-state'
import type { AcceptanceRef } from './protocol'

/** 后台最晚 27 秒给结论（见 integration/send-back）；面板等得更久，免得先报超时而后台其实已发出。 */
const REQUEST_TIMEOUT_MS = 45_000

/** stale 提示要挺过换登记、没有失败、清单未读到，所以另记刷新后的情况；run 为 null = 没读到。 */
type Stale = { item: string; run: string | null }
/** batch = 哪份登记的哪次执行，seen = 当时的待打回情况；普通错误任一对不上就不再显示。 */
type Sending = { batch: string; seen: string; busy: boolean; error: string; stale?: Stale }
export const sendBackAtom = atom<Record<string, Sending>>('sendBack', {})

/**
 * 已发出但没记录成功：同一批（编号和原因都没变）不能直接再点。
 * reasons = 发出时各条的人工失败原因；known = 发出时这一批已有几条打回记录。
 */
type Unrecorded = {
  batch: string
  reasons: Record<string, string>
  known: number
  message: string
}
export const unrecordedAtom = atom<Record<string, Unrecorded>>('sendBackUnrecorded', {})

export const batchOf = (registered: string, runId: string | null): string =>
  `${registered}\n${runId ?? ''}`

/** 带上最近一次打回时间：别处打回过之后，编号又相同也不让旧错误回来。 */
export const seenOf = (state: SendBackState | null): string =>
  [state?.last?.at ?? '', ...(state?.pending ?? [])].join(' ')

function recordsOf(item: Task | SubTask, batch: string) {
  const activity: readonly { sendBack?: SendBackRecord }[] = item.activity
  return activity.flatMap(({ sendBack: sent }) =>
    sent &&
    item.acceptance &&
    sent.registered === registrationId(item.acceptance) &&
    batch === batchOf(registrationKey(item.acceptance), sent.runId)
      ? [sent]
      : []
  )
}

/** 之后出现的打回记录已经包含发出的那几条（补记录或再次打回成功）。 */
export function isRecorded(item: Task | SubTask, unrecorded: Unrecorded): boolean {
  const added = recordsOf(item, unrecorded.batch).slice(unrecorded.known)
  const ids = new Set(added.flatMap((sent) => sent.caseIds))
  return Object.keys(unrecorded.reasons).every((id) => ids.has(id))
}

function reasonsOf(ownerId: string, caseIds: string[]): Record<string, string> {
  const manual = read(runsAtom)[ownerId]?.manual
  return Object.fromEntries(caseIds.map((id) => [id, manual?.[id]?.reason ?? '']))
}

/** 要打回的全都原样发出过。 */
export function isRepeat(ownerId: string, unrecorded: Unrecorded, pending: string[]): boolean {
  return Object.entries(reasonsOf(ownerId, pending)).every(
    ([id, reason]) => Object.hasOwn(unrecorded.reasons, id) && unrecorded.reasons[id] === reason
  )
}

function itemOf(target: AcceptanceTarget): Task | SubTask | null {
  const task = read(tasksAtom).find((item) => item.id === target.taskId)
  return task ? (sendBackTarget(task, target.subId)?.item ?? null) : null
}

/** 任务数据里的部分：登记与最近一次打回。 */
function itemSituation(item: Task | SubTask | null): string {
  const registered = item?.acceptance ? registrationKey(item.acceptance) : ''
  const activity: readonly { at: string; sendBack?: unknown }[] = item?.activity ?? []
  const sentAt = activity.reduce((at, entry) => (entry.sendBack ? entry.at : at), '')
  return `${registered} ${sentAt}`
}

/** 验收状态里的部分：哪次执行、跑到哪一步、人工标记。 */
function runSituation({ run, manual }: Pick<RunEntry, 'run' | 'manual'>): string {
  const marks = Object.entries(manual ?? {})
    .map(([id, mark]) => `${id}:${mark.status}:${mark.at}`)
    .sort()
  return [run?.runId, run?.state, ...marks].join(' ')
}

/** stale 提示出现之后情况没有再变；还没读到的部分不算变化。 */
export function staleHolds(target: AcceptanceTarget, ownerId: string, stale: Stale): boolean {
  const item = itemOf(target)
  if (itemSituation(item) !== stale.item) {
    return false
  }
  const entry = read(runsAtom)[ownerId]
  const loaded =
    item?.acceptance && entry?.registered === registrationKey(item.acceptance) && entry.manualIds
  return !loaded || stale.run === null || runSituation(entry) === stale.run
}

/** 直接问后台要刷新后的状态：面板自己的读取可能被在途请求挡掉。 */
async function staleNow(target: AcceptanceTarget): Promise<Stale> {
  const item = itemSituation(itemOf(target))
  try {
    return { item, run: runSituation(await plugin.request('acceptance.status', target)) }
  } catch {
    return { item, run: null }
  }
}

/** 按面板眼前的数据算打回情况；state 为 null = 状态没读全、对不上或不能打回。 */
export function currentSendBack(
  target: AcceptanceTarget,
  ownerId: string,
  viewerId: string | null,
  registration: AcceptanceRef
): { batch: string; to: SendBackTarget; state: SendBackState | null } | null {
  const registered = registrationKey(registration)
  const entry = read(runsAtom)[ownerId]
  const list = read(caseListAtom)[ownerId]
  const task = read(tasksAtom).find((item) => item.id === target.taskId)
  const to = task ? sendBackTarget(task, viewerId) : null
  if (entry?.registered !== registered || !to) {
    return null
  }
  const acceptance = to.item.acceptance
  const state =
    !to.closed &&
    acceptance &&
    registrationKey(acceptance) === registered &&
    list?.registered === registered &&
    list.cases &&
    !entry.failed &&
    entry.run !== undefined &&
    entry.run?.state !== 'running' &&
    entry.manualIds &&
    !entry.marksCorrupt
      ? sendBackState({
          activity: to.item.activity,
          acceptance,
          run: entry.run,
          manualIds: entry.manualIds,
          manual: entry.manual ?? {}
        })
      : null
  return { batch: batchOf(registered, entry.run?.runId ?? null), to, state }
}

/** 重进用例页时不带上次的报错；还没返回的发送继续占着按钮。 */
export function resetSendBackErrors(): void {
  update(sendBackAtom, (map) =>
    Object.fromEntries(Object.entries(map).filter(([, state]) => state.busy))
  )
}

export async function sendBack({
  target,
  ownerId,
  viewerId,
  registration,
  to,
  state
}: {
  target: AcceptanceTarget
  ownerId: string
  viewerId: string | null
  registration: AcceptanceRef
  to: SendBackTarget
  state: SendBackState
}): Promise<void> {
  if (read(sendBackAtom)[ownerId]?.busy) {
    return
  }
  const batch = batchOf(registrationKey(registration), state.runId)
  const seen = seenOf(state)
  const put = (next: Sending): void => update(sendBackAtom, (map) => ({ ...map, [ownerId]: next }))
  put({ batch, seen, busy: true, error: '' })
  const reasons = reasonsOf(ownerId, state.pending)
  const known = recordsOf(to.item, batch).length
  try {
    const task = await plugin.request(
      'acceptance.sendBack',
      {
        taskId: target.taskId,
        subId: viewerId,
        ref: registration.ref,
        products: registration.products,
        runId: state.runId,
        caseIds: state.pending
      },
      { timeoutMs: REQUEST_TIMEOUT_MS }
    )
    update(tasksAtom, (tasks) => tasks.map((item) => (item.id === task.id ? task : item)))
    await refresh()
    put({ batch, seen, busy: false, error: '' })
  } catch (error) {
    const message = errorText(error)
    if (message.startsWith('已发给 Bot')) {
      update(unrecordedAtom, (map) => {
        const last = map[ownerId]
        const open = last?.batch === batch && !isRecorded(to.item, last) ? last : undefined
        const next = {
          batch,
          reasons: { ...open?.reasons, ...reasons },
          known: open?.known ?? known,
          message
        }
        return { ...map, [ownerId]: next }
      })
      await refresh()
      put({ batch, seen, busy: false, error: '' })
    } else if (codeOf(error) === 'stale') {
      await refresh()
      const stale = await staleNow(target)
      put({ batch, seen, busy: false, error: message, stale })
      await reloadCases(target)
    } else {
      put({ batch, seen, busy: false, error: message })
    }
  }
}
