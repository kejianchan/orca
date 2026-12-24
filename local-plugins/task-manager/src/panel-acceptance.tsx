// 任务卡片的验收区：登记的提交、进入用例页的「验收」按钮与最近一次结果。
// 结果的取法与显示也供子任务的「用例」页用。
import { Box, Button, Row, Stack, Text, read } from 'orca'
import { STATUS_LABELS, isClosed, type SubTask, type Task } from './domain/task-model'
import type { AcceptanceRef, AcceptanceResult, AcceptanceRun } from './protocol'
import { hideHome, shortProducts, subtaskCounts } from './panel-format'
import { caseListAtom, openCases, runsAtom, type RunEntry } from './panel-acceptance-state'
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

/** 有人工用例时固定显示的计数与标记损坏提示；没有人工用例时什么都不显示。 */
export function ManualSummary({ entry }: { entry: RunEntry | undefined }) {
  const ids = entry?.manualIds
  if (!ids?.length) {
    return null
  }
  const count = (status: 'passed' | 'failed'): number =>
    ids.filter((id) => entry?.manual?.[id]?.status === status).length
  const passed = count('passed')
  const failed = count('failed')
  return (
    <Stack gap="xs">
      <Text size="xs">
        {`人工用例：通过 ${passed} / 失败 ${failed} / 未标 ${ids.length - passed - failed}`}
      </Text>
      {entry?.marksCorrupt ? (
        <Text size="xs" tone="warning">
          标记读不出来，请重新标记
        </Text>
      ) : null}
    </Stack>
  )
}

/**
 * 与命令的检查口径一致：当前登记最近一次面板运行的自动用例全过（只有人工用例的清单不看运行），
 * 且人工用例全部通过。读不全时一律按没通过。
 */
export function allPassed(itemId: string, registered: string): boolean {
  const entry = read(runsAtom)[itemId]
  if (entry?.registered !== registered || entry.failed || !entry.manualIds) {
    return false
  }
  const { manualIds, manual, run } = entry
  if (!manualIds.every((id) => manual?.[id]?.status === 'passed')) {
    return false
  }
  if (manualIds.length > 0) {
    const list = read(caseListAtom)[itemId]
    if (list?.registered !== registered || !list.cases) {
      return false
    }
    if (list.cases.every((item) => item.manual)) {
      return true
    }
  }
  return run?.state === 'passed' && run.total > 0 && run.passed === run.total
}

/** 当前登记的失败提示，口径同后台联动：最近一次面板执行失败或有人工标记失败；没有则为空串。 */
export function failureText(itemId: string, registered: string): string {
  const entry = read(runsAtom)[itemId]
  if (entry?.registered !== registered) {
    return ''
  }
  const run = entry.run?.state === 'failed' ? entry.run : null
  const failed = (cases: Record<string, { status: string }>): string[] =>
    Object.keys(cases).filter((id) => cases[id].status === 'failed')
  const marked = failed(entry.manual ?? {}).sort()
  if (!run && marked.length === 0) {
    return ''
  }
  const ids = [...failed(run?.cases ?? {}), ...marked]
  return ids.length ? `验收未通过：${ids.join('、')}` : '验收未通过'
}

/** 自动用例已全过（只有人工用例的清单则已开始标）时，还没标通过的人工用例数。 */
export function manualLeft(itemId: string, registered: string): number {
  const entry = read(runsAtom)[itemId]
  if (entry?.registered !== registered || !entry.manualIds) {
    return 0
  }
  const { manualIds, manual, run } = entry
  const list = read(caseListAtom)[itemId]
  const onlyManual = list?.registered === registered && list.cases?.every((item) => item.manual)
  const autoDone = onlyManual
    ? manualIds.some((id) => manual?.[id])
    : run?.state === 'passed' && run.passed === run.total
  return autoDone ? manualIds.filter((id) => manual?.[id]?.status !== 'passed').length : 0
}

/** 自己的用例全过但子任务没完成时，列出差哪些。 */
function waitingSubtasks(task: Task, registered: string): string {
  if (!allPassed(task.id, registered)) {
    return ''
  }
  const keys = (task.subtasks ?? []).filter((sub) => !isClosed(sub.status)).map((sub) => sub.key)
  return keys.length ? `还差子任务：${keys.join('、')}` : ''
}

/** 自己的用例还差哪一步；状态没读到、正在跑、有失败（另有红字）或已全过时为空串。 */
function pendingHint(taskId: string, registered: string): string {
  const entry = read(runsAtom)[taskId]
  if (entry?.registered !== registered || entry.failed || !entry.manualIds) {
    return ''
  }
  const { run, manual, manualIds } = entry
  if (run === undefined || run?.state === 'running' || failureText(taskId, registered)) {
    return ''
  }
  if (run?.state === 'stopped' || run?.state === 'blocked') {
    return '上次验收没有跑完，请重新验收'
  }
  if (!run) {
    const marked = manualIds.some((id) => manual?.[id])
    const list = read(caseListAtom)[taskId]
    const cases = list?.registered === registered ? list.cases : null
    // 标过人工的要等清单读到，才知道还有没有自动用例。
    if (!marked || cases?.some((item) => !item.manual)) {
      return '本任务的用例还没在面板验收，请点「验收」'
    }
  }
  const left = manualLeft(taskId, registered)
  return left ? `还差 ${left} 条人工用例` : ''
}

/** 「可改为…」提示；任务本身另要求未取消的子任务都已完成。 */
export function PassHint({ item, needsRelease }: { item: Task | SubTask; needsRelease?: boolean }) {
  const ref = item.acceptance
  const counts = 'subtasks' in item ? subtaskCounts(item) : null
  if (
    !ref ||
    isClosed(item.status) ||
    (needsRelease && item.status === 'release') ||
    (counts && counts.done < counts.total) ||
    !allPassed(item.id, registrationKey(ref))
  ) {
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
  const unconfirmed = !isClosed(task.status) && task.status !== 'release'
  if (!ref) {
    if (!unconfirmed && task.subtasks?.length) {
      return null
    }
    // 子任务全部取消的仍要登记用例。
    const { done, total } = subtaskCounts(task)
    let text = 'Bot 还没登记验收用例'
    if (unconfirmed && total > 0) {
      text =
        done === total
          ? `子任务已全部完成，可在上面改为${STATUS_LABELS[task.needsRelease ? 'release' : 'done']}`
          : '有子任务时可以不登记用例，子任务全部完成后自动完成'
    }
    return (
      <Text size="xs" muted>
        {text}
      </Text>
    )
  }
  const { entry, result } = currentResult(task.id, task.id, ref)
  const running = entry?.run?.state === 'running'
  const registered = registrationKey(ref)
  const open = !isClosed(task.status)
  const failure = open ? failureText(task.id, registered) : ''
  const waiting = open && !failure ? waitingSubtasks(task, registered) : ''
  const pending = unconfirmed ? pendingHint(task.id, registered) : ''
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
      <ManualSummary entry={entry} />
      {failure ? (
        <Text size="xs" tone="danger">
          {failure}
        </Text>
      ) : null}
      {waiting ? <Text size="xs">{waiting}</Text> : null}
      {pending ? (
        <Text size="xs" muted>
          {pending}
        </Text>
      ) : null}
      <PassHint item={task} needsRelease={task.needsRelease} />
    </Stack>
  )
}
