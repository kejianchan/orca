// 通知与打回修复发到哪个会话：按顺序列出可试的会话，连同跳过时记录页要写的原因。纯函数。
import { classifyDispatches, type Relation } from './dispatch-view'
import type { ActivityEntry, SubActivity, SubTask, Task } from './task-model'

export type ChatCandidate = {
  chat: string
  /** 落在这里时记录页写的去向；空串 = 派出它的会话，不加说明。 */
  to: string
  /** 这个会话不能用时的原因。 */
  gone: string
}

export type ChatRoute = {
  candidates: ChatCandidate[]
  /** 没有派出方会话可试的原因；有，或对象是任务本身时为 null。 */
  missing: string | null
  /** 有当初指派的会话（即使与派出会话是同一个）。 */
  assigned: boolean
}

/**
 * 最近一次指派给 bot 落进的会话；没有指派记录或老记录没有会话编号返回 null。
 * 只认指派写下的操作记录对应的那次：打回修复的条目带 sendBack（0.25.2 及以前它还追加过指派记录），
 * 0.25.0 误开的通知会话只追加了指派记录、没有操作记录。
 */
function assignedChat(item: Task | SubTask, bot: string): string | null {
  const activity: readonly (ActivityEntry | SubActivity)[] = item.activity
  let at: string | undefined
  for (const entry of activity) {
    if (entry.action === 'assign' && entry.to === bot && !entry.sendBack) {
      at = entry.at
    }
  }
  return item.assignHistory.find((record) => record.bot === bot && record.at === at)?.chatId || null
}

/** sub 为 null = 任务自己（没有派发这一步）。relations 为 null = 派发记录读不出来。 */
export function chatRoute(
  task: Task,
  sub: SubTask | null,
  relations: readonly Relation[] | null
): ChatRoute {
  const bot = sub?.assignee ?? task.assignee
  const candidates: ChatCandidate[] = []
  const add = (chat: string, to: string, gone: string): void => {
    if (!candidates.some((item) => item.chat === chat)) {
      candidates.push({ chat, to, gone })
    }
  }
  let missing: string | null = null
  if (sub) {
    // 归类结果按派出时间新到旧。
    const dispatched = classifyDispatches(task, relations ?? []).filter((item) =>
      item.subIds.includes(sub.id)
    )
    for (const { relation } of dispatched) {
      if (relation.parentOrcaSessionId) {
        add(relation.parentOrcaSessionId, '', '派出它的会话已关闭、已删除或不属于该 Bot')
      }
    }
    if (candidates.length === 0) {
      const linked = !relations || dispatched.length > 0 || sub.dispatches.length > 0
      missing = linked ? '查不到派出它的会话' : '没有关联派发'
    }
  }
  const own = sub?.assignee && bot ? assignedChat(sub, bot) : null
  const parent = bot && task.assignee === bot ? assignedChat(task, bot) : null
  if (own) {
    add(own, '发到子任务指派的会话', '子任务指派的会话已关闭或删除')
  }
  if (parent) {
    add(parent, '发到父任务指派的会话', '父任务指派的会话已关闭或删除')
  }
  return { candidates, missing, assigned: Boolean(own || parent) }
}
