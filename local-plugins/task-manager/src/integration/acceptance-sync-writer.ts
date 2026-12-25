// 发记录与撤销请求，并把结果落到 dispatch-accept.json。
import type { OrcaWorkerApi } from 'orca/worker'
import { syncNote, type Pick } from '../domain/acceptance-sync'
import { putSyncEntry, type SyncEntry, type SyncState } from '../storage/dispatch-accept-store'
import { sendAcceptance } from './orca-host-accept'

/** 重试也不会变的拒绝。 */
const PERMANENT = new Set(['remote', 'not_awaiting', 'failed', 'awaits_reply', 'unknown'])

export type SyncWriter = {
  /** 最近一次调用因没批准权限被拒。 */
  denied: () => boolean
  /** 返回给人看的失败原因，成功为 null。 */
  record: (
    dataDir: string,
    state: SyncState,
    pick: Pick,
    mode: SyncEntry['mode'],
    stopped: () => boolean
  ) => Promise<string | null>
  /** 撤销插件记的那条；keep = 条目还要留着。 */
  revoke: (id: string) => Promise<{ failure: string | null; keep: boolean }>
}

export function createSyncWriter(orca: OrcaWorkerApi): SyncWriter {
  let denied = false

  function entryFor(pick: Pick, mode: SyncEntry['mode']): SyncEntry {
    return {
      subtasks: pick.basis.map(({ sub }) => sub.id),
      doneAt: Object.fromEntries(pick.basis.map(({ sub, done }) => [sub.id, done.at])),
      at: new Date().toISOString(),
      mode,
      state: 'writing'
    }
  }

  /** 发记录请求并落实结果；返回给人看的失败原因，成功为 null。 */
  async function record(
    dataDir: string,
    state: SyncState,
    pick: Pick,
    mode: SyncEntry['mode'],
    stopped: () => boolean
  ): Promise<string | null> {
    const id = pick.relation.dispatchId
    const previous = state.entries[id]
    const entry = entryFor(pick, mode)
    // 先落盘再发请求：中途退出时还认得出是插件记的。
    await putSyncEntry(dataDir, state, id, entry)
    if (stopped()) {
      return '插件已停用'
    }
    const answer = await sendAcceptance(orca, {
      dispatchId: id,
      accepted: true,
      note: syncNote(pick.basis.map(({ sub }) => sub.key))
    })
    if (stopped()) {
      return '插件已停用'
    }
    let failure: string | null = null
    /** null = 删掉条目；undefined = 原样留着。 */
    let next: SyncEntry | null | undefined
    if (answer.ok) {
      denied = false
      next = answer.own ? { ...entry, state: 'recorded' } : null
      failure = answer.own ? null : '已经有人验收过，保留原记录'
    } else {
      denied ||= answer.denied
      failure = answer.message
      orca.log(`验收同步记录 ${id} 失败：${answer.detail}`)
      // 结果不明的留着「writing」，下一轮按派发记录核对。
      if (!answer.uncertain) {
        next =
          previous?.state === 'undone'
            ? previous
            : mode === 'auto' && PERMANENT.has(answer.detail)
              ? { ...entry, state: 'refused' }
              : null
      }
    }
    if (next !== undefined) {
      await putSyncEntry(dataDir, state, id, next)
    }
    return failure
  }

  /** 撤销插件记的那条；返回给人看的失败原因，成功为 null。 */
  async function revoke(id: string): Promise<{ failure: string | null; keep: boolean }> {
    const answer = await sendAcceptance(orca, { dispatchId: id, accepted: false })
    if (answer.ok) {
      denied = false
      return { failure: null, keep: false }
    }
    denied ||= answer.denied
    orca.log(`验收同步撤销 ${id} 失败：${answer.detail}`)
    return { failure: answer.message, keep: answer.detail !== 'not_own' }
  }

  return { denied: () => denied, record, revoke }
}
