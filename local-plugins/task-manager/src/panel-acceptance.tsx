// 验收区：登记的提交、「验收」按钮、确认码与最近一次结果；任务与子任务共用。
import { Box, Button, Code, Row, Stack, Text, read } from 'orca'
import { isClosed, type SubTask, type Task } from './domain/task-model'
import type { AcceptanceResult } from './protocol'
import { hideHome } from './panel-format'
import {
  acceptanceRunAtom,
  progressAtom,
  registrationKey,
  runAcceptance
} from './panel-progress-state'
import { formatDateTime } from './panel-state'

const RESULT_LABELS: Record<AcceptanceResult['status'], string> = {
  PASS: '✅ 通过',
  FAIL: '❌ 未通过',
  BLOCKED: '⚠️ 没跑成',
  LOCAL_ADVISORY: '本地自测，不算验收'
}

/** `仓库=40位SHA` -> `仓库@7位`。 */
const shortProduct = (product: string): string => {
  const [repo, sha = ''] = product.split('=')
  return `${repo}@${sha.slice(0, 7)}`
}

function ResultView({ result }: { result: AcceptanceResult }) {
  const counts = result.status === 'BLOCKED' ? '' : ` ${result.passed}/${result.expected}`
  return (
    <Stack gap="xs">
      <Text size="xs">
        {`${RESULT_LABELS[result.status]}${counts} · ${formatDateTime(result.finishedAt)}`}
      </Text>
      {result.status === 'PASS'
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
  // 进度可能还是重新登记前读到的：只认与当前登记一致的结果。
  const latest = read(progressAtom)[task.id]?.data?.acceptance[item.id]
  const result = latest && registrationKey(latest) === registered ? latest : undefined
  const stored = read(acceptanceRunAtom)[item.id]
  // 重新登记后（常见是引用不变、只换产品提交），旧的确认码和报错不再有意义。
  const run =
    stored && stored.status !== 'opening' && stored.registered !== registered ? undefined : stored
  // 出了比这次点击更新的结果，确认码就用完了。
  const waiting =
    run?.status === 'code' && !(result && Date.parse(result.finishedAt) > run.at) ? run : undefined
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0} direction="row" gap="xs" wrap>
          <Text size="xs" weight="semibold">
            验收
          </Text>
          <Text size="xs" muted>
            {ref.products.map(shortProduct).join(' · ')}
          </Text>
        </Box>
        <Button
          size="xs"
          variant="outline"
          icon="play"
          disabled={run?.status === 'opening'}
          onPress={() =>
            void runAcceptance({ taskId: task.id, subId: sub?.id ?? null }, registered)
          }
        >
          {run?.status === 'opening' ? '打开中…' : '验收'}
        </Button>
      </Row>
      {waiting ? (
        <Stack gap="xs">
          <Text size="xs">已打开终端，请输入确认码</Text>
          <Code block>{waiting.code}</Code>
        </Stack>
      ) : null}
      {run?.status === 'error' ? (
        <Text size="xs" tone="danger">
          {hideHome(run.message)}
        </Text>
      ) : null}
      {result ? <ResultView result={result} /> : null}
      {result?.status === 'PASS' && !isClosed(item.status) ? (
        <Text size="xs" tone="success">
          验收用例已通过，可改为已完成
        </Text>
      ) : null}
    </Stack>
  )
}
