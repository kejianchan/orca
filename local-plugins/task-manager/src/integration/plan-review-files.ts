// 方案的版本号、各项内容哈希，以及与上次打回时的比较。
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { planItems } from '../domain/plan-files'
import { reviewOf } from '../domain/plan-review'
import type { PlanRejected, SubPlanEntry, SubTask } from '../domain/task-model'
import { findArchive } from '../storage/plan-store'

const sha256 = (value: Uint8Array | string): string =>
  createHash('sha256')
    .update(typeof value === 'string' ? new TextEncoder().encode(value) : value)
    .digest('hex')

/** 提交、登记、移除中任何一个发生过，版本号就不同。 */
export const planVersion = (sub: SubTask): string =>
  sha256(
    JSON.stringify([
      reviewOf(sub)?.submitted.at ?? '',
      sub.plan ? planItems(sub.plan).map((item) => [item.id, item.at]) : []
    ])
  ).slice(0, 16)

/** 当前登记的各项与内容哈希；内容读不到的哈希为空串。 */
export async function hashPlan(dataDir: string, sub: SubTask): Promise<PlanRejected['files']> {
  const { plan } = sub
  if (!plan) {
    return []
  }
  return Promise.all(
    planItems(plan).map(async (item) => {
      const archive = await findArchive(dataDir, sub.id, plan, item)
      const bytes = archive ? await readFile(archive.path).catch(() => null) : null
      return { id: item.id, name: item.path || '文字说明', hash: bytes ? sha256(bytes) : '' }
    })
  )
}

/** 打回后再次提交、还在待确认时，标出每项的变化；按路径认同一份，移除后原样登记回来算没变。 */
export async function withChanges(
  dataDir: string,
  sub: SubTask,
  files: SubPlanEntry[]
): Promise<{ files: SubPlanEntry[]; removed?: string[] }> {
  const review = reviewOf(sub)
  if (review?.state !== 'submitted' || !review.rejected) {
    return { files }
  }
  const before = new Map(review.rejected.files.map((file) => [file.name, file.hash]))
  const now = await hashPlan(dataDir, sub)
  const marked = files.map((file) => {
    const current = now.find((item) => item.id === file.id)
    const old = current && before.get(current.name)
    const change: SubPlanEntry['change'] =
      old === undefined ? 'new' : old !== '' && old === current?.hash ? 'same' : 'changed'
    return { ...file, change }
  })
  const names = new Set(now.map((item) => item.name))
  return { files: marked, removed: [...before.keys()].filter((name) => !names.has(name)) }
}
