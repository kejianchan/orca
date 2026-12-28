// 变为已完成 / 待发布时记下当时的登记。与 src/domain/registration-change.ts 的 stampAccepted 一致。
const isFinished = (status) => status === 'done' || status === 'release'

export function stampAccepted(beforeStatus, after, at) {
  if (!isFinished(after.status) || beforeStatus === after.status) {
    return after
  }
  const keeping = isFinished(beforeStatus)
  if (keeping && after.acceptedAs !== undefined) {
    return after
  }
  // 待发布 → 已完成时新记录已经在末尾，联动记下的登记在它前一条状态变更里。
  const changes = after.activity.filter((e) => e.action === 'status' && e.from !== e.to)
  const last = keeping ? changes.at(-2) : undefined
  const [ref, ...products] = (last?.link?.registered ?? '').split(' ')
  const current = after.acceptance
  const acceptedAs = ref
    ? { ref, products, at: last.at }
    : current
      ? { ref: current.ref, products: [...current.products], at }
      : null
  return { ...after, acceptedAs }
}
