// 取消任务后还该列出哪些会话：归属、下级数量、别的子任务是否也在用。纯函数。
import { classifyDispatches, type Relation } from './dispatch-view'
import { isClosed, type Task } from './task-model'

const sessionOf = (relation: Relation): string => relation.childSession || relation.dispatchId

/** 归属于这条任务（subId 为 null，含全部子任务）或这个子任务、还没有结束记录的派发。 */
export function unfinishedDispatches(
  task: Task,
  subId: string | null,
  relations: readonly Relation[]
): Relation[] {
  return classifyDispatches(task, relations)
    .filter((item) => subId === null || item.subIds.includes(subId))
    .map((item) => item.relation)
    .filter((relation) => !relation.finalState)
}

/** 它派出的、还没结束的下级总数；中间一层已结束也继续往下找。 */
export function unfinishedHelpers(relation: Relation, relations: readonly Relation[]): number {
  const seen = new Set([sessionOf(relation)])
  const queue = [sessionOf(relation)]
  let count = 0
  for (let session = queue.pop(); session !== undefined; session = queue.pop()) {
    for (const child of relations) {
      const next = sessionOf(child)
      if (child.parentSession === session && !seen.has(next)) {
        seen.add(next)
        queue.push(next)
        count += child.finalState ? 0 : 1
      }
    }
  }
  return count
}

/** 取消范围之外、同一会话还关联着的没取消没完成的子任务。 */
export function alsoWorkingOn(
  relation: Relation,
  relations: readonly Relation[],
  tasks: readonly Task[],
  cancelled: { taskId: string; subId: string | null }
): { key: string; title: string }[] {
  const session = sessionOf(relation)
  return tasks.flatMap((task) => {
    const inScope = task.id === cancelled.taskId
    if (task.status === 'cancelled' || (inScope && cancelled.subId === null)) {
      return []
    }
    const linked = new Set(
      classifyDispatches(task, relations)
        .filter((item) => sessionOf(item.relation) === session)
        .flatMap((item) => item.subIds)
    )
    return (task.subtasks ?? [])
      .filter((sub) => linked.has(sub.id) && !isClosed(sub.status) && sub.id !== cancelled.subId)
      .map(({ key, title }) => ({ key, title }))
  })
}
