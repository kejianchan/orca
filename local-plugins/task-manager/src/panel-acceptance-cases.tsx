// 用例页，以及它与子任务「用例」页共用的主体：开始 / 停止、整体结论、分组清单与逐条结果。
import { Box, Button, Callout, Row, Skeleton, Stack, Text, read, type OrcaNode } from 'orca'
import { CASES_DIR_HINT } from './domain/acceptance-project'
import { findSubtask } from './domain/subtask-rules'
import type { SubTask, Task } from './domain/task-model'
import type { AcceptanceRef, AcceptanceRun } from './protocol'
import { markStateAtom } from './panel-manual-state'
import {
  actionsAtom,
  caseListAtom,
  closeCases,
  nowAtom,
  reloadCases,
  runsAtom,
  startAcceptanceRun,
  stopAcceptanceRun,
  type AcceptanceTarget
} from './panel-acceptance-state'
import { CaseGroups, Lines } from './panel-case-rows'
import { formatDuration, hideHome, shortProducts, shortRefSha, tildePath } from './panel-format'
import { registrationKey } from './panel-progress-state'
import { SendBack } from './panel-send-back'
import { setupProject, viewSettings } from './panel-settings-state'
import { detailAtom, formatDateTime } from './panel-state'

/** 项目没设置、对不上或用例目录可能填错时给出去处。 */
function SettingsLink({
  code,
  message,
  target
}: {
  code: string | undefined
  message: string
  target: AcceptanceTarget
}) {
  const wrongDir = code === 'cases_unavailable' && message.includes(CASES_DIR_HINT)
  if (code !== 'project_unset' && code !== 'project_mismatch' && !wrongDir) {
    return null
  }
  return (
    <Row>
      <Button
        size="xs"
        variant="outline"
        icon="settings"
        onPress={() => (code === 'project_unset' ? void setupProject(target) : viewSettings())}
      >
        {code === 'project_unset' ? '去设置' : '查看设置'}
      </Button>
    </Row>
  )
}

const OUTCOME = {
  passed: { tone: 'success', text: () => '✅ 全部通过' },
  failed: {
    tone: 'danger',
    text: (run: AcceptanceRun) =>
      `❌ 未通过：${run.passed} 通过 / ${run.failed} 失败 / 共 ${run.total}`
  },
  blocked: { tone: 'warning', text: () => '⚠️ 没跑成' },
  stopped: { tone: undefined, text: () => '已停止' }
} as const

function Outcome({ run }: { run: AcceptanceRun }) {
  if (run.state === 'running') {
    return null
  }
  const { tone, text } = OUTCOME[run.state]
  const took = run.finishedAt
    ? ` · 用时 ${formatDuration(Date.parse(run.finishedAt) - Date.parse(run.startedAt))}`
    : ''
  return (
    <Stack gap="xs">
      <Text size="sm" weight="semibold" tone={tone}>
        {text(run)}
      </Text>
      {run.state === 'passed'
        ? null
        : run.reasons.map((reason) => <Lines key={reason} text={reason} />)}
      <Text size="xs" muted>
        {`${formatDateTime(run.finishedAt ?? run.startedAt)}${took} · 主人面板验收`}
      </Text>
      {run.evidenceDir ? (
        <Text size="xs" muted>
          {`原始报告：${hideHome(run.evidenceDir)}`}
        </Text>
      ) : null}
    </Stack>
  )
}

export function AcceptanceBody({
  target,
  ownerId,
  registration,
  startLabel,
  viewerId,
  children
}: {
  target: AcceptanceTarget
  /** 被验收的任务或子任务 id。 */
  ownerId: string
  registration: AcceptanceRef
  /** 还没跑过时的按钮名。 */
  startLabel: string
  /** 正在看的子任务；任务自己的页面为 null。借用父任务用例时与 ownerId 不同。 */
  viewerId: string | null
  /** 放在整体结论与清单之间。 */
  children?: OrcaNode
}) {
  const registered = registrationKey(registration)
  const current = <T extends { registered: string }>(value: T | undefined): T | undefined =>
    value?.registered === registered ? value : undefined
  const list = current(read(caseListAtom)[ownerId])
  const entry = current(read(runsAtom)[ownerId])
  const action = current(read(actionsAtom)[ownerId])
  const run = entry?.run
  const running = run?.state === 'running'
  const cases = list?.cases
  const busy = Boolean(action?.busy)
  const marking = read(markStateAtom)[ownerId]
  // 清单里全是人工用例时没有脚本可跑。
  const runnable = cases?.some((testCase) => !testCase.manual)
  return (
    <Stack gap="xs">
      <Box direction="row" gap="xs" wrap align="center" justify="between">
        <Box grow minWidth={0}>
          {running ? (
            <Text size="xs">
              {`正在验收 ${run.passed + run.failed}/${run.total} · 已用 ${formatDuration(read(nowAtom) - Date.parse(run.startedAt))}`}
            </Text>
          ) : cases?.length && !runnable ? (
            <Text size="xs" muted>
              只有人工用例，逐条标记即可
            </Text>
          ) : null}
        </Box>
        {running ? (
          <Button
            size="xs"
            variant="outline"
            tone="danger"
            icon="stop"
            disabled={busy}
            onPress={() => void stopAcceptanceRun(target)}
          >
            停止
          </Button>
        ) : runnable ? (
          <Button
            size="xs"
            icon="play"
            disabled={busy || !entry}
            onPress={() => void startAcceptanceRun(target)}
          >
            {run ? '重新验收' : startLabel}
          </Button>
        ) : null}
      </Box>
      {action?.error ? (
        <Stack gap="xs">
          <Text size="xs" tone="danger">
            {hideHome(action.error)}
          </Text>
          <SettingsLink code={action.code} message={action.error} target={target} />
        </Stack>
      ) : null}
      {entry?.failed ? (
        <Row gap="xs" align="center">
          <Text size="xs" tone="warning">
            暂时取不到执行状态
          </Text>
          <Button size="xs" variant="ghost" onPress={() => void reloadCases(target)}>
            重试
          </Button>
        </Row>
      ) : null}
      {run ? <Outcome run={run} /> : null}
      <SendBack target={target} ownerId={ownerId} viewerId={viewerId} registration={registration} />
      {children}
      {marking?.stale ? (
        <Text size="xs" tone="danger">
          {marking.error}
        </Text>
      ) : null}
      {list?.error ? (
        <Callout tone="danger" title="读不到用例清单">
          <Stack gap="xs">
            <Text size="xs">{hideHome(list.error)}</Text>
            <SettingsLink code={list.code} message={list.error} target={target} />
            <Button
              size="xs"
              variant="outline"
              icon="refresh"
              onPress={() => void reloadCases(target)}
            >
              重试
            </Button>
          </Stack>
        </Callout>
      ) : cases && entry ? (
        // 执行状态读到之前不列，免得跑过的用例先闪一下「待执行」。
        <CaseGroups
          target={target}
          ownerId={ownerId}
          registration={registration}
          cases={cases}
          entry={entry}
        />
      ) : (
        <Skeleton shape="block" lines={3} label="正在读取用例清单" />
      )}
    </Stack>
  )
}

export function AcceptanceCases({ task, sub }: { task: Task; sub?: SubTask }) {
  const item = sub ?? task
  const target: AcceptanceTarget = { taskId: task.id, subId: sub?.id ?? null }
  const ref = item.acceptance
  // 子任务借看父任务的用例时，返回的是那个子任务。
  const detail = read(detailAtom)
  const from = detail?.taskId === task.id ? findSubtask(task, detail.subId) : undefined
  const back = (
    <Row>
      <Button size="xs" variant="ghost" onPress={closeCases}>
        {`‹ 返回 ${(from ?? item).key}`}
      </Button>
    </Row>
  )
  if (!ref) {
    return (
      <Stack gap="xs">
        {back}
        <Text size="xs" muted>
          Bot 还没登记验收用例
        </Text>
      </Stack>
    )
  }
  const stored = read(caseListAtom)[item.id]
  const list = stored?.registered === registrationKey(ref) ? stored : undefined
  const cases = list?.cases
  return (
    <Stack gap="xs">
      {back}
      <Text size="sm" weight="semibold">
        {cases ? `验收用例（${cases.length}）` : '验收用例'}
      </Text>
      {list?.projectRoot ? (
        <Text size="xs" muted truncate>
          {`项目 ${tildePath(list.projectRoot)}`}
        </Text>
      ) : null}
      <Text size="xs" muted>
        {`代码 ${shortProducts(ref.products)} · 用例版本 ${shortRefSha(ref.ref)}`}
      </Text>
      <AcceptanceBody
        target={target}
        ownerId={item.id}
        viewerId={(sub ?? from)?.id ?? null}
        registration={ref}
        startLabel="开始验收"
      />
    </Stack>
  )
}
