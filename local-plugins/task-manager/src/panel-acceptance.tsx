// 任务卡片的验收区：登记的提交、进入用例页的「验收」按钮与最近一次结果。
// 结果的取法与显示也供子任务的「用例」页用。
import { Box, Button, Row, Stack, Text, read } from 'orca'
import { STATUS_LABELS, isClosed, type Task, type TaskStatus } from './domain/task-model'
import type { AcceptanceRef, AcceptanceResult, AcceptanceRun } from './protocol'
import { hideHome, shortProducts } from './panel-format'
import { openCases, runsAtom, type RunEntry } from './panel-acceptance-state'
import { progressAtom, registrationKey } from './panel-progress-state'
import { formatDateTime } from './panel-state'

const RESULT_LABELS: Record<AcceptanceResult['status'], string> = {
  PASS: '✅ 通过',
  FAIL: '❌ 未通过',
  BLOCKED: '⚠️ 没跑成',
  LOCAL_ADVISORY: '本地自测，不算验收'
}

type Shown = Pick<
  AcceptanceResult,
  'status' | 'passed' | 'expected' | 'reasons' | 'finishedAt' | 'source'
>

/** 比读到的结果更新的面板执行没通过时，以它为准，免得过时的「通过」还挂着。 */
function newestResult(
  result: AcceptanceResult | undefined,
  run: AcceptanceRun | null | undefined
): Shown | undefined {
  if (!run?.finishedAt || (run.state !== 'failed' && run.state !== 'blocked')) {
    return result
  }
  if (result && Date.parse(result.finishedAt) >= Date.parse(run.finishedAt)) {
    return result
  }
  return {
    status: run.state === 'failed' ? 'FAIL' : 'BLOCKED',
    passed: run.passed,
    expected: run.total,
    reasons: run.reasons,
    finishedAt: run.finishedAt,
    source: 'panel'
  }
}

export function ResultView({ result }: { result: Shown }) {
  const local = result.source === 'local' || result.status === 'LOCAL_ADVISORY'
  const status = local ? 'LOCAL_ADVISORY' : result.status
  const counts =
    status === 'PASS' || status === 'FAIL' ? ` ${result.passed}/${result.expected}` : ''
  return (
    <Stack gap="xs">
      <Text size="xs">
        {`${RESULT_LABELS[status]}${counts} · ${formatDateTime(result.finishedAt)}`}
      </Text>
      {status === 'PASS'
        ? null
        : result.reasons.map((reason) => (
            <Text key={reason} size="xs" muted>
              {hideHome(reason)}
            </Text>
          ))}
    </Stack>
  )
}

/** 只认与当前登记一致的进度和执行状态。 */
export function currentResult(
  taskId: string,
  itemId: string,
  ref: AcceptanceRef
): { entry: RunEntry | undefined; result: Shown | undefined } {
  const registered = registrationKey(ref)
  // 进度和执行状态都可能还是重新登记前读到的。
  const latest = read(progressAtom)[taskId]?.data?.acceptance[itemId]
  const stored = read(runsAtom)[itemId]
  const entry = stored?.registered === registered ? stored : undefined
  const result =
    entry?.run?.state === 'running'
      ? undefined
      : newestResult(
          latest && registrationKey(latest) === registered ? latest : undefined,
          entry?.run
        )
  return { entry, result }
}

/** 「可改为…」提示：只认面板运行且每条用例都通过（跳过的用例不算）。 */
export function PassHint({
  result,
  status,
  needsRelease
}: {
  result: Shown | undefined
  status: TaskStatus
  needsRelease?: boolean
}) {
  const passed =
    result?.status === 'PASS' &&
    result.source === 'panel' &&
    result.expected > 0 &&
    result.passed === result.expected
  if (!passed || isClosed(status) || (needsRelease && status === 'release')) {
    return null
  }
  return (
    <Text size="xs" tone="success">
      {`验收用例已通过，可改为${STATUS_LABELS[needsRelease ? 'release' : 'done']}`}
    </Text>
  )
}

export function Acceptance({ task }: { task: Task }) {
  const ref = task.acceptance
  if (!ref) {
    return (
      <Text size="xs" muted>
        Bot 还没登记验收用例
      </Text>
    )
  }
  const { entry, result } = currentResult(task.id, task.id, ref)
  const running = entry?.run?.state === 'running'
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0} direction="row" gap="xs" wrap>
          <Text size="xs" weight="semibold">
            验收
          </Text>
          <Text size="xs" muted>
            {shortProducts(ref.products)}
          </Text>
        </Box>
        <Button
          size="xs"
          variant="outline"
          icon="play"
          onPress={() => openCases({ taskId: task.id, subId: null })}
        >
          验收
        </Button>
      </Row>
      {running ? <Text size="xs">正在验收…</Text> : null}
      {result ? <ResultView result={result} /> : null}
      <PassHint result={result} status={task.status} needsRelease={task.needsRelease} />
    </Stack>
  )
}
