// 验收同步：哪些派发该把主人的验收记到编排。纯函数。
import type { Awaiting, Relation } from './dispatch-view'
import type { SubTask, Task } from './task-model'

/** 派发的交付情况；null = 还不知道。 */
export type Delivery = {
  succeeded: boolean
  awaiting: Awaiting | null
  endedAt: number | null
}

export type LastDone = { at: number; by: string }

export type Pick = {
  relation: Relation
  endedAt: number
  /** 依据：直接关联这条派发、且它正是该会话在完成前最后一次交付的已完成子任务。 */
  basis: { sub: SubTask; done: LastDone }[]
  /** 直接关联它的子任务是否都已完成或取消。 */
  closed: boolean
}

export const allSubtasks = (tasks: readonly Task[]): Map<string, SubTask> =>
  new Map(tasks.flatMap((task) => task.subtasks ?? []).map((sub) => [sub.id, sub]))

/** 子任务最近一次变为已完成；现在不是已完成、或没有记录为 null。 */
export function lastDone(sub: SubTask): LastDone | null {
  if (sub.status !== 'done') {
    return null
  }
  let entry: SubTask['activity'][number] | undefined
  for (const item of sub.activity) {
    if (item.action === 'status' && item.to === 'done' && item.from !== 'done') {
      entry = item
    }
  }
  if (!entry) {
    return null
  }
  return {
    at: Date.parse(entry.at),
    by: entry.link?.kind === 'passed' ? '用例全部通过' : entry.by
  }
}

const sessionOf = (relation: Relation): string => relation.childSession || relation.dispatchId

/** 已完成子任务直接关联的派发里，需要查交付情况的编号。 */
export function doneDispatchIds(tasks: readonly Task[]): string[] {
  const subs = [...allSubtasks(tasks).values()].filter((sub) => lastDone(sub))
  return [...new Set(subs.flatMap((sub) => sub.dispatches))]
}

/** 每个已完成子任务、每个会话，取完成之前最后一次成功且等待验收的交付。 */
export function selectDeliveries(
  tasks: readonly Task[],
  relations: ReadonlyMap<string, Relation>,
  deliveries: ReadonlyMap<string, Delivery>
): Map<string, Pick> {
  const subs = [...allSubtasks(tasks).values()]
  const picks = new Map<string, Pick>()
  for (const sub of subs) {
    const done = lastDone(sub)
    if (!done) {
      continue
    }
    const sessions = new Map<string, { relation: Relation; endedAt: number }>()
    for (const id of sub.dispatches) {
      const relation = relations.get(id)
      const delivery = deliveries.get(id)
      if (!relation || !delivery?.succeeded || delivery.awaiting !== 'review') {
        continue
      }
      const { endedAt } = delivery
      if (endedAt === null || !(endedAt <= done.at)) {
        continue
      }
      const best = sessions.get(sessionOf(relation))
      if (
        !best ||
        endedAt > best.endedAt ||
        (endedAt === best.endedAt && relation.recordedAt > best.relation.recordedAt)
      ) {
        sessions.set(sessionOf(relation), { relation, endedAt })
      }
    }
    for (const { relation, endedAt } of sessions.values()) {
      const pick = picks.get(relation.dispatchId) ?? {
        relation,
        endedAt,
        basis: [],
        closed: subs
          .filter((other) => other.dispatches.includes(relation.dispatchId))
          .every((other) => other.status === 'done' || other.status === 'cancelled')
      }
      pick.basis.push({ sub, done })
      picks.set(relation.dispatchId, pick)
    }
  }
  return picks
}

export const syncNote = (keys: readonly string[]): string =>
  `${keys.join('、')} 已验收（任务插件同步）`
