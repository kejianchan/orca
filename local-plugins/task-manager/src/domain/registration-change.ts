// 完成时记下当时的登记（acceptedAs），之后登记换了就能认出来。纯函数。
import type { AcceptanceRef, SubTask, Task, TaskStatus } from './task-model'

export type RegistrationChange = {
  kind: 'code' | 'cases' | 'both' | 'removed'
  cases?: { from: string; to: string }
  code?: { repo: string; from: string; to: string }[]
}

type Item = Task | SubTask
type Registration = Pick<AcceptanceRef, 'ref' | 'products'>

export const isFinished = (status: TaskStatus): boolean => status === 'done' || status === 'release'

/**
 * 倒数第 back + 1 次状态变更里联动记下的登记（旧数据只有它）；from 等于 to 的记录不是状态变更。
 */
function linkedRegistration(
  item: Item,
  back = 0
): { registration: Registration; at: string } | null {
  const entry = [...item.activity]
    .filter((e) => e.action === 'status' && e.from !== e.to)
    .at(-1 - back)
  const [ref, ...products] = (entry?.link?.registered ?? '').split(' ')
  return entry && ref ? { registration: { ref, products }, at: entry.at } : null
}

/**
 * 变为已完成 / 待发布时写 acceptedAs，没有登记写 null。
 * 待发布 → 已完成不覆盖已记下的；旧数据缺这一项时优先沿用联动当时记下的登记。
 */
export function stampAccepted<T extends Item>(beforeStatus: TaskStatus, after: T, at: string): T {
  if (!isFinished(after.status) || beforeStatus === after.status) {
    return after
  }
  const keeping = isFinished(beforeStatus)
  if (keeping && after.acceptedAs !== undefined) {
    return after
  }
  // after 的末尾已是这次「待发布 → 已完成」，联动记下的在它前一次。
  const linked = keeping ? linkedRegistration(after, 1) : null
  const source = linked?.registration ?? after.acceptance
  const acceptedAs = source
    ? { ref: source.ref, products: [...source.products], at: linked?.at ?? at }
    : null
  return { ...after, acceptedAs }
}

const short = (sha: string): string => sha.slice(0, 7)
const casesSha = (ref: string): string => short(ref.slice(ref.indexOf('@') + 1))
const repoShas = (products: readonly string[]): Map<string, string> =>
  new Map(products.map((product) => [product.split('=')[0], product.split('=')[1] ?? '']))

/** 已完成 / 待发布的任务或子任务：当前登记和完成时记下的差在哪；没差别或没有可比的返回 null。 */
export function registrationChange(item: Item): RegistrationChange | null {
  if (!isFinished(item.status)) {
    return null
  }
  let accepted: Registration | null | undefined = item.acceptedAs
  if (accepted === undefined) {
    // 旧数据里借用父任务登记完成的子任务，自己从没登记过，不能当成「登记被删」。
    if ('dispatches' in item && !item.acceptance) {
      return null
    }
    accepted = linkedRegistration(item)?.registration
  }
  if (!accepted) {
    return null
  }
  const current = item.acceptance
  if (!current) {
    return { kind: 'removed' }
  }
  const before = repoShas(accepted.products)
  const now = repoShas(current.products)
  const code = [...new Set([...before.keys(), ...now.keys()])]
    .filter((repo) => before.get(repo) !== now.get(repo))
    .sort()
    .map((repo) => ({ repo, from: short(before.get(repo) ?? ''), to: short(now.get(repo) ?? '') }))
  const cases =
    accepted.ref === current.ref
      ? null
      : { from: casesSha(accepted.ref), to: casesSha(current.ref) }
  if (cases) {
    return code.length > 0 ? { kind: 'both', cases, code } : { kind: 'cases', cases }
  }
  return code.length > 0 ? { kind: 'code', code } : null
}
