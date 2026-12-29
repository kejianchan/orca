// 共用证据目录里只认本次那一份；面板（readRun）与命令门禁（checkGate）读的是同一份。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { checkGate } from '../../bin/task-gate.mjs'
import { registrationOf, writeFakeRun, type FakeRun } from '../storage/task-cli-gate.fixture'
import { readRun } from './acceptance-runs'

const OWN = 'demo-20261229000000-aaaaaa'
const OTHER = 'demo-20261229000001-bbbbbb'

async function withDirs(body: (dataDir: string, shared: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'acc-evidence-'))
  try {
    await body(join(root, 'data'), join(root, 'shared'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** 面板显示的状态、位置，以及命令拒绝原因。 */
async function judged(dataDir: string, fake: Partial<FakeRun>) {
  const record = await writeFakeRun(dataDir, { taskId: 't', itemId: 't', ...fake })
  const { state, evidenceDir } = await readRun(dataDir, record)
  const item = { id: 't', acceptance: registrationOf() }
  return { state, evidenceDir, refusal: await checkGate(dataDir, item, item) }
}

/** 别次执行留下的、引用与产品提交完全相同的通过结果。 */
async function otherRun(shared: string, ...at: string[]): Promise<void> {
  const dir = join(shared, ...at)
  await mkdir(dir, { recursive: true })
  const acceptance = registrationOf()
  const [repo, sha] = acceptance.products[0].split('=')
  await writeFile(
    join(dir, 'result.json'),
    JSON.stringify({
      acceptance_ref: acceptance.ref,
      product_commits: [{ repo, sha }],
      outcome: 'PASS',
      suites: [{ tests: ['T1', 'T2'].map((id) => ({ id, status: 'passed' })) }]
    })
  )
}

for (const local of [true, false]) {
  test(`同一用例多份执行只认自己的 run_id（${local ? '本地判定' : '权威'}布局）`, () =>
    withDirs(async (dataDir, shared) => {
      await otherRun(shared, ...(local ? ['_local'] : []), 'demo', OTHER)
      const own = await judged(dataDir, {
        local,
        evidenceRoot: shared,
        evidenceId: OWN,
        statuses: { T1: 'passed', T2: 'failed' },
        outcome: 'FAIL',
        code: 1,
        // 第一行之后的同样写法来自被测代码。
        output: `警告\nrun_id=${OWN}  模式=x\nrun_id=${OTHER}  模式=x\n`
      })
      assert.equal(own.state, 'failed')
      assert.equal(own.evidenceDir, join(shared, ...(local ? ['_local'] : []), 'demo', OWN))
      assert.ok(own.refusal?.includes('没有全部通过'), String(own.refusal))
    }))
}

test('没有编号、伪造或格式不合格的编号都按没跑成，不拿别次的结果', () =>
  withDirs(async (dataDir, shared) => {
    await otherRun(shared, '_local', 'demo', OTHER)
    await otherRun(shared, '_local', 'demo', 'evil')
    await otherRun(shared, '_local', 'escape')
    for (const output of [
      '',
      'run_id=evil\n',
      'run_id=../escape\n',
      `run_id=../demo/${OTHER}\n`,
      `run_id=other-20261229000001-bbbbbb\n`,
      // 只认第一行：它不合格时后面的不补位。
      `run_id=evil\nrun_id=${OTHER}\n`,
      `run_id=demo-20261229000009-cccccc\n`
    ]) {
      const got = await judged(dataDir, { evidenceRoot: shared, output, statuses: null })
      assert.deepEqual([got.state, got.evidenceDir], ['blocked', ''], JSON.stringify(output))
      assert.ok(got.refusal?.includes('没跑成'), String(got.refusal))
    }
  }))

test('没记证据目录的旧记录仍从执行目录读，不看输出里的编号', () =>
  withDirs(async (dataDir) => {
    const got = await judged(dataDir, {})
    assert.equal(got.state, 'passed')
    assert.equal(
      got.evidenceDir,
      join(dataDir, 'acceptance-runs', 'acc-1', 'evidence', 'demo', 'r1')
    )
    assert.equal(got.refusal, null)
  }))
