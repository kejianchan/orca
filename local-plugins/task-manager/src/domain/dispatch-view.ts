// 派发归类与状态判定。纯函数。
import type { DispatchState, DispatchView, Task } from './task-model'

export type Awaiting = 'review' | 'reply'

/** session-relations.json 里用得到的字段。 */
export type Relation = {
  dispatchId: string
  recordedAt: number
  parentOrcaSessionId: string
  childWorkspaceId: string
  followUpDispatchId: string
  /** 有正式验收记录，或看板上手动标记完成。 */
  accepted: boolean
  /** 续派时主人对这次交付的表态；没有记录时缺省。 */
  reviewDecision?: 'changes' | 'undecided'
  /** 续派没有自己的记录且已失败或停止时由 Orca 写上。 */
  followUpFailed?: boolean
  /** 有了续派但这次交付仍在等主人（withOpenReviews 算出）。 */
  reviewOpen?: boolean
  /** 执行方会话，取不到为空串。 */
  childSession?: string
  /** 派出它的会话（执行方的会话编号），取不到为空串。 */
  parentSession?: string
  /** 正式验收记录的记录人；没有记录时缺省。 */
  acceptedBy?: string
  finalState: {
    status: 'completed' | 'failed' | 'circuit_broken'
    failureReason: string
    endedAt: number | null
    awaiting: Awaiting | null
  } | null
}

/** 从 orca 命令（或缓存）拿到的信息；缺了就是没取到。 */
export type DispatchFacts = {
  title?: string
  reportPath?: string
  workerState?: string
  lastActivity?: string
  handedOnTo?: string
  followUpOf?: string
  failureReason?: string
  workspace?: string
  completedAt?: string
  /** 取到了任务记录时才有；null = 不等主人。 */
  awaiting?: Awaiting | null
}

/** subIds 为空 = 父任务未归类。 */
export type Classified = { relation: Relation; subIds: string[]; linked: boolean }

/** 按规则归类，只返回应当显示的派发。 */
export function classifyDispatches(task: Task, relations: readonly Relation[]): Classified[] {
  const subtasks = task.subtasks ?? []
  const chatsOf = (history: readonly { chatId?: string }[]): string[] =>
    history.map((record) => record.chatId ?? '').filter((id) => id !== '')
  const taskChats = new Set(chatsOf(task.assignHistory))
  const predecessor = new Map<string, Relation>()
  for (const relation of relations) {
    if (relation.followUpDispatchId) {
      predecessor.set(relation.followUpDispatchId, relation)
    }
  }
  // 手动关联、指派会话、续派链上一条的归属三者取并集：自动关联不能让派发从原处消失。
  const owned = (relation: Relation, seen: Set<string>): Omit<Classified, 'relation'> => {
    const manual = subtasks.filter((sub) => sub.dispatches.includes(relation.dispatchId))
    const byChat = subtasks.find((sub) =>
      chatsOf(sub.assignHistory).includes(relation.parentOrcaSessionId)
    )
    const own = byChat ? [...manual, byChat] : manual
    const previous = predecessor.get(relation.dispatchId)
    let inherited: string[] = []
    if (previous && !seen.has(previous.dispatchId)) {
      seen.add(previous.dispatchId)
      inherited = owned(previous, seen).subIds
    }
    return {
      subIds: [...new Set([...own.map((sub) => sub.id), ...inherited])],
      linked: manual.length > 0 || inherited.length > 0
    }
  }
  const out: Classified[] = []
  for (const relation of relations) {
    const hit = owned(relation, new Set([relation.dispatchId]))
    if (hit.subIds.length > 0 || taskChats.has(relation.parentOrcaSessionId)) {
      out.push({ relation, ...hit })
    }
  }
  return out.sort((a, b) => b.relation.recordedAt - a.relation.recordedAt)
}

/** 消息里写的派发编号：归类到的（含自动关联、续派继承）加手动关联的。subId 为 null = 整个任务。 */
export function dispatchIdsFor(
  task: Task,
  subId: string | null,
  relations: readonly Relation[]
): string[] {
  const subtasks = (task.subtasks ?? []).filter((sub) => subId === null || sub.id === subId)
  const linked = classifyDispatches(task, relations)
    .filter((item) => subId === null || item.subIds.includes(subId))
    .map((item) => item.relation.dispatchId)
  return [...new Set([...linked, ...subtasks.flatMap((sub) => sub.dispatches)])]
}

/** 派发文件的续派字段是事后回填的：缺的先用 worker-show 报告的两个方向补上。 */
export function withKnownFollowUps(
  relations: readonly Relation[],
  facts: Readonly<Record<string, DispatchFacts>>
): Relation[] {
  const next = new Map<string, string>()
  for (const [id, { followUpOf, handedOnTo }] of Object.entries(facts)) {
    if (followUpOf) {
      next.set(followUpOf, id)
    }
    if (handedOnTo) {
      next.set(id, handedOnTo)
    }
  }
  return relations.map((relation) => {
    const followUp = next.get(relation.dispatchId)
    return followUp && !relation.followUpDispatchId
      ? { ...relation, followUpDispatchId: followUp }
      : relation
  })
}

/** 这次交付在等主人什么；没成功完成、不等或查不到为 null。 */
function deliveredAwaiting(relation: Relation, facts: DispatchFacts | undefined): Awaiting | null {
  if (relation.finalState) {
    return relation.finalState.status === 'completed' ? relation.finalState.awaiting : null
  }
  return facts?.workerState === 'succeeded' ? (facts.awaiting ?? null) : null
}

/** 查不到状态的按还在跑，不算失败（记了 followUpFailed 的另算）。 */
const failedOrStopped = (relation: Relation, facts: DispatchFacts | undefined): boolean =>
  relation.finalState
    ? relation.finalState.status !== 'completed'
    : ['failed', 'circuit_broken', 'stopped'].includes(facts?.workerState ?? '')

/**
 * 有了续派但仍在等主人的交付（没选「要修改」时）：后续全都失败或停止；
 * 或者选了「还没表态」，且没有更新的交付取代它——新的在等验收，或两条等的是同一种。
 */
export function withOpenReviews(
  relations: readonly Relation[],
  facts: Readonly<Record<string, DispatchFacts>>
): Relation[] {
  const byId = new Map(relations.map((relation) => [relation.dispatchId, relation]))
  const followUps = (from: Relation): Relation[] => {
    const seen = new Set([from.dispatchId])
    const chain: Relation[] = []
    let next = byId.get(from.followUpDispatchId)
    while (next && !seen.has(next.dispatchId)) {
      chain.push(next)
      seen.add(next.dispatchId)
      next = byId.get(next.followUpDispatchId)
    }
    return chain
  }
  const stillOpen = (relation: Relation): boolean => {
    const next = relation.followUpDispatchId
    if (!next || relation.reviewDecision === 'changes') {
      return false
    }
    // 续派状态查得到就以它为准；查不到时看 Orca 记下的「续派失败了」。
    const over = (item: Relation): boolean =>
      failedOrStopped(item, facts[item.dispatchId]) ||
      (relation.followUpFailed === true && !item.finalState && !facts[item.dispatchId]?.workerState)
    const chain = followUps(relation)
    const unrecorded = chain.length === 0
    if (
      unrecorded
        ? relation.followUpFailed === true &&
          ['', 'failed', 'circuit_broken', 'stopped'].includes(facts[next]?.workerState ?? '')
        : chain.every(over)
    ) {
      return true
    }
    const waiting = deliveredAwaiting(relation, facts[relation.dispatchId])
    return (
      relation.reviewDecision === 'undecided' &&
      !chain.some((next) => {
        const newer = deliveredAwaiting(next, facts[next.dispatchId])
        return newer === 'review' || (newer !== null && newer === waiting)
      })
    )
  }
  return relations.map((relation) =>
    stillOpen(relation) ? { ...relation, reviewOpen: true } : relation
  )
}

export function dispatchState(
  relation: Relation,
  facts: DispatchFacts
): { state: DispatchState; reason: string } {
  const plain = (state: DispatchState): { state: DispatchState; reason: string } => ({
    state,
    reason: ''
  })
  if (relation.accepted) {
    return plain('accepted')
  }
  const final = relation.finalState
  const worker = facts.workerState
  if (final ? final.status === 'completed' : worker === 'succeeded') {
    // 没有结束记录时，等待类型只能来自任务记录；取不到就不猜。
    const awaiting = final ? final.awaiting : facts.awaiting
    if (awaiting === undefined) {
      return plain('unknown')
    }
    if (awaiting === null) {
      return plain('done')
    }
    const followedUp = Boolean(relation.followUpDispatchId || facts.handedOnTo)
    return plain(followedUp && !relation.reviewOpen ? 'handed_on' : awaiting)
  }
  if (final || worker === 'failed' || worker === 'circuit_broken') {
    return { state: 'failed', reason: final?.failureReason || facts.failureReason || '' }
  }
  return plain(worker === 'starting' || worker === 'ready' ? 'running' : 'unknown')
}

/** `repoId::路径` 取目录名；folder:<id> 没有路径，给空串。 */
function workspaceName(id: string): string {
  const path = id.split('::')[1] ?? ''
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1) ?? ''
  )
}

export function toDispatchView(
  { relation, linked }: Classified,
  facts: DispatchFacts
): DispatchView {
  const { state, reason } = dispatchState(relation, facts)
  const endedAt = relation.finalState?.endedAt
  return {
    dispatchId: relation.dispatchId,
    title: facts.title ?? '',
    state,
    reason,
    workspace: workspaceName(relation.childWorkspaceId || (facts.workspace ?? '')),
    lastActivity: state === 'running' ? (facts.lastActivity ?? '') : '',
    reportPath: facts.reportPath ?? '',
    startedAt: new Date(relation.recordedAt).toISOString(),
    endedAt: endedAt ? new Date(endedAt).toISOString() : (facts.completedAt ?? null),
    linked
  }
}
