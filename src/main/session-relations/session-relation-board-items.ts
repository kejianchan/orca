// Which bot items each dispatch works for, for the Orchestration Board: the item it was started for
// (`worker-start --item`, kept by its retries and follow-ups) and every item that links it or a dispatch of its
// follow-up chain (a follow-up stays on the link of the dispatch it continues).
import type { SessionRelationItemRef } from '../../shared/session-relations/session-relation-board-facts'
import type { BotItemsRemote } from '../bots/items/bot-items-ops'

export type SessionRelationItemDeps = {
  /** This profile's items store; null when it has no items file. */
  store: Pick<BotItemsRemote, 'linksTo' | 'get'> | null
  /** The dispatch and the ones it follows up, newest first. */
  lineage: (dispatchId: string) => readonly string[]
  /** The item a dispatch was started for, if any. */
  startedFor: (dispatchId: string) => string | null
}

export async function readSessionRelationItems(
  deps: SessionRelationItemDeps,
  dispatchIds: readonly string[]
): Promise<Map<string, SessionRelationItemRef[]>> {
  const out = new Map<string, SessionRelationItemRef[]>()
  const { store } = deps
  if (!store || dispatchIds.length === 0) {
    return out
  }
  const chains = new Map(dispatchIds.map((id) => [id, deps.lineage(id)]))
  const refs = [...new Set([...chains.values()].flat())]
  const linkedByRef = new Map<string, string[]>()
  for (const link of await store.linksTo('dispatch', refs)) {
    const uids = linkedByRef.get(link.ref)
    if (uids) {
      uids.push(link.itemUid)
    } else {
      linkedByRef.set(link.ref, [link.itemUid])
    }
  }
  const uidsByDispatch = new Map<string, string[]>()
  for (const [id, chain] of chains) {
    const started = deps.startedFor(id)
    const uids = [
      ...new Set([
        ...(started ? [started] : []),
        ...chain.flatMap((ref) => linkedByRef.get(ref) ?? [])
      ])
    ]
    if (uids.length > 0) {
      uidsByDispatch.set(id, uids)
    }
  }
  const allUids = [...new Set([...uidsByDispatch.values()].flat())]
  const records = await Promise.all(allUids.map((uid) => store.get(uid)))
  const refsByUid = new Map<string, SessionRelationItemRef>()
  for (const record of records) {
    if (record) {
      refsByUid.set(record.uid, {
        uid: record.uid,
        number: record.number,
        title: record.title,
        status: record.status,
        ownerBotId: record.ownerBotId
      })
    }
  }
  for (const [id, uids] of uidsByDispatch) {
    const items = uids.flatMap((uid) => {
      const ref = refsByUid.get(uid)
      return ref ? [ref] : []
    })
    if (items.length > 0) {
      out.set(id, items)
    }
  }
  return out
}
