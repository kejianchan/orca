// 测试用：在临时数据目录里造一份面板执行记录（布局同 acceptance-runner.ts 与 Runner 的证据目录）。
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunRecord } from '../integration/acceptance-runs'
import type { AcceptanceRef } from '../domain/task-model'

export const PRODUCT_A = `orca=${'a'.repeat(40)}`
export const PRODUCT_B = `orca=${'b'.repeat(40)}`

export const registrationOf = (product: string = PRODUCT_A): AcceptanceRef => ({
  ref: `q@${'c'.repeat(40)}:cases/demo`,
  products: [product],
  by: 'Bot',
  at: '2026-12-22T00:00:00.000Z'
})

/** 把测试数据当作装方案确认之前的老数据：启用时间写在将来，这里只测验收门槛。 */
export const writeFutureReviewSince = (dataDir: string): Promise<void> =>
  writeFile(
    join(dataDir, 'plan-review.json'),
    JSON.stringify({ schemaVersion: 1, since: '2099-01-01T00:00:00.000Z' })
  )

export type FakeRun = {
  taskId: string
  itemId: string
  runId?: string
  startedAt?: string
  product?: string
  /** 缺省用固定的假引用。 */
  ref?: string
  /** 清单里的用例编号。 */
  ids?: string[]
  /** result.json 里逐条状态；缺省全部 passed。null 表示没有 result.json。 */
  statuses?: Record<string, string> | null
  outcome?: string
  resultProduct?: string
  local?: boolean
  /** exit.json 的退出码；undefined 表示没有 exit.json。 */
  code?: number | null | undefined
  stopped?: boolean
  stopping?: boolean
  pid?: number
  /** 清单里的人工用例编号；null 表示旧版写的记录（没有这个字段）。 */
  manual?: string[] | null
  /** 写在多次执行共用的证据目录里（项目配置了证据目录时的记录）。 */
  evidenceRoot?: string
  /** Runner 给本次的编号，即证据目录名。 */
  evidenceId?: string
  /** output.log 原文；缺省是打印了 evidenceId 的那一行。 */
  output?: string
}

export async function writeFakeRun(dataDir: string, fake: FakeRun): Promise<RunRecord> {
  const fixed = registrationOf(fake.product)
  const registration = { ...fixed, ref: fake.ref ?? fixed.ref }
  const ids = fake.ids ?? ['T1', 'T2']
  const record: RunRecord = {
    runId: fake.runId ?? 'acc-1',
    taskId: fake.taskId,
    itemId: fake.itemId,
    caseName: 'demo',
    ref: registration.ref,
    products: registration.products,
    startedAt: fake.startedAt ?? '2026-12-22T01:00:00.000Z',
    pid: fake.pid ?? 99999999,
    cases: ids.map((id) => ({ id, title: id, scenario: null, reportName: id, tapName: '' })),
    ...(fake.manual === null ? {} : { manual: fake.manual ?? [] }),
    ...(fake.evidenceRoot ? { evidenceRoot: fake.evidenceRoot } : {})
  }
  const evidenceId = fake.evidenceRoot ? (fake.evidenceId ?? 'demo-20261229000000-000001') : 'r1'
  const dir = join(dataDir, 'acceptance-runs', record.runId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'run.json'), JSON.stringify(record))
  if (fake.evidenceRoot) {
    await writeFile(join(dir, 'output.log'), fake.output ?? `run_id=${evidenceId}  模式=x\n`)
  }
  const marker = JSON.stringify({ at: '2026-12-22T02:00:00.000Z' })
  if (fake.stopped) {
    await writeFile(join(dir, 'stopped.json'), marker)
  }
  if (fake.stopping) {
    await writeFile(join(dir, 'stopping.json'), marker)
  }
  if (!('code' in fake) || fake.code !== undefined) {
    const code = 'code' in fake ? fake.code : 3
    await writeFile(join(dir, 'exit.json'), JSON.stringify({ code, at: record.startedAt }))
  }
  if (fake.statuses !== null) {
    const statuses = fake.statuses ?? Object.fromEntries(ids.map((id) => [id, 'passed']))
    const [repo, sha] = (fake.resultProduct ?? registration.products[0]).split('=')
    const base = fake.evidenceRoot ?? join(dir, 'evidence')
    const out = join(base, ...(fake.local ? ['_local'] : []), 'demo', evidenceId)
    await mkdir(out, { recursive: true })
    await writeFile(
      join(out, 'result.json'),
      JSON.stringify({
        acceptance_ref: registration.ref,
        product_commits: [{ repo, sha }],
        outcome: fake.outcome ?? 'PASS',
        final_status: 'LOCAL_ADVISORY',
        suites: [{ tests: Object.entries(statuses).map(([id, status]) => ({ id, status })) }]
      })
    )
  }
  return record
}
