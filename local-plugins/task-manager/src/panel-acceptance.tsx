// 验收区：登记的提交、进入用例页的「验收」按钮与最近一次结果；任务与子任务共用。
import { Box, Button, Row, Stack, Text, read } from 'orca'
import { isClosed, type SubTask, type Task } from './domain/task-model'
import type { AcceptanceResult, AcceptanceRun } from './protocol'
import { hideHome, shortProducts } from './panel-format'
import { openCases, runsAtom } from './panel-acceptance-state'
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

function ResultView({ result }: { result: Shown }) {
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

export function Acceptance({ task, sub }: { task: Task; sub?: SubTask }) {
  const item = sub ?? task
  const ref = item.acceptance
  if (!ref) {
    return (
      <Text size="xs" muted>
        Bot 还没登记验收用例
      </Text>
    )
  }
  const registered = registrationKey(ref)
  // 进度和执行状态都可能还是重新登记前读到的：只认与当前登记一致的。
  const latest = read(progressAtom)[task.id]?.data?.acceptance[item.id]
  const stored = read(runsAtom)[item.id]
  const run = stored?.registered === registered ? stored.run : undefined
  const running = run?.state === 'running'
  const result = running
    ? undefined
    : newestResult(latest && registrationKey(latest) === registered ? latest : undefined, run)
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
          onPress={() => openCases({ taskId: task.id, subId: sub?.id ?? null })}
        >
          验收
        </Button>
      </Row>
      {running ? <Text size="xs">正在验收…</Text> : null}
      {result ? <ResultView result={result} /> : null}
      {result?.status === 'PASS' && result.source !== 'local' && !isClosed(item.status) ? (
        <Text size="xs" tone="success">
          验收用例已通过，可改为已完成
        </Text>
      ) : null}
    </Stack>
  )
}
