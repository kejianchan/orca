// 用例页：清单、开始 / 停止、逐条结果与整体结论。
import {
  Box,
  Button,
  Callout,
  List,
  ListItem,
  Row,
  Skeleton,
  Stack,
  Text,
  read,
  type OrcaNode
} from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { SubTask, Task } from './domain/task-model'
import type { AcceptanceCase, AcceptanceManualMark, AcceptanceRun } from './protocol'
import { ManualSummary } from './panel-acceptance'
import { markStateAtom } from './panel-manual-state'
import { Pill } from './panel-card-lines'
import { ManualControls } from './panel-manual-controls'
import {
  actionsAtom,
  caseListAtom,
  closeCases,
  nowAtom,
  openCasesAtom,
  reloadCases,
  runsAtom,
  startAcceptanceRun,
  stopAcceptanceRun,
  toggleCase,
  type AcceptanceTarget
} from './panel-acceptance-state'
import { formatDuration, hideHome, shortProducts, shortRefSha, tildePath } from './panel-format'
import { registrationKey } from './panel-progress-state'
import { setupProject, viewSettings } from './panel-settings-state'
import { detailAtom, formatDateTime } from './panel-state'

/** 人工用例只看标记，与脚本执行状态无关。 */
function manualMarkLabel(mark: AcceptanceManualMark | undefined): [string, string] {
  if (mark?.status === 'passed') {
    return ['✅', '通过']
  }
  return mark?.status === 'failed' ? ['❌', '失败'] : ['○', '待执行']
}

function caseMark(run: AcceptanceRun | null | undefined, id: string): [string, string] {
  const status = run?.cases[id]?.status ?? 'pending'
  if (status === 'passed') {
    return ['✅', '通过']
  }
  if (status === 'failed') {
    return ['❌', '失败']
  }
  if (status === 'pending' && run?.state === 'running') {
    return ['⏳', '待执行']
  }
  // 执行已经结束却没有结论的，就是没执行。
  return status === 'pending' && !run ? ['○', '待执行'] : ['➖', '未执行']
}

/** 保留原因里的换行。 */
function Lines({ text }: { text: string }) {
  // 用行在全文中的起始位置作键：内容可能有重复行。
  let offset = 0
  const lines = hideHome(text)
    .split('\n')
    .map((line) => {
      const start = offset
      offset += line.length + 1
      return { start, line }
    })
  return (
    <Stack gap="none">
      {lines.map(({ start, line }) => (
        <Text key={start} size="xs" muted>
          {line}
        </Text>
      ))}
    </Stack>
  )
}

export function CaseRow({
  ownerId,
  item,
  run,
  mark,
  controls
}: {
  /** 清单属于谁：不同清单的用例编号会重复，展开状态分开记。 */
  ownerId: string
  item: AcceptanceCase
  run: AcceptanceRun | null | undefined
  mark?: AcceptanceManualMark
  /** 标记按钮与原因输入框：可点击的行里不能放控件，展开时放在它后面。 */
  controls?: OrcaNode
}) {
  const openKey = `${ownerId}:${item.id}`
  const open = read(openCasesAtom)[openKey] === true
  const [icon, label] = item.manual ? manualMarkLabel(mark) : caseMark(run, item.id)
  const reason =
    !item.manual && run?.cases[item.id]?.status === 'failed' ? run.cases[item.id].reason : ''
  const { scenario } = item
  const row = (
    <ListItem onPress={() => toggleCase(openKey)}>
      <Row gap="xs" align="center" justify="between">
        {item.manual ? (
          <Box grow minWidth={0} direction="row" gap="xs" wrap>
            <Text size="xs">{icon}</Text>
            <Pill>人工</Pill>
            <Text size="xs">{`${item.id} ${item.title}`}</Text>
          </Box>
        ) : (
          <Box grow minWidth={0}>
            <Text size="xs" truncate={!open}>
              {`${icon} ${item.id} ${item.title}`}
            </Text>
          </Box>
        )}
        <Box shrink={false}>
          <Text size="xs" muted>
            {label}
          </Text>
        </Box>
      </Row>
      {mark ? (
        <Stack gap="none">
          <Text size="xs" muted>
            {`主人 · ${formatDateTime(mark.at)}`}
          </Text>
          {mark.status === 'failed' && mark.reason ? <Lines text={`原因：${mark.reason}`} /> : null}
        </Stack>
      ) : null}
      {reason && !open ? (
        <Text size="xs" tone="danger" truncate>
          {`原因：${hideHome(reason.split('\n')[0])}`}
        </Text>
      ) : null}
      {open ? (
        <Stack gap="xs">
          {scenario ? (
            <Stack gap="none">
              <Text size="xs">{`前置条件：${hideHome(scenario.precondition)}`}</Text>
              <Text size="xs">{`操作：${hideHome(scenario.action)}`}</Text>
              <Text size="xs">{`期望结果：${hideHome(scenario.expected)}`}</Text>
            </Stack>
          ) : (
            <Text size="xs" muted>
              没有场景说明
            </Text>
          )}
          {reason ? (
            <Stack gap="none">
              <Text size="xs" tone="danger">
                失败原因
              </Text>
              <Lines text={reason} />
            </Stack>
          ) : null}
        </Stack>
      ) : null}
    </ListItem>
  )
  return open && controls ? (
    <>
      {row}
      {/* List 只收 ListItem：控件放进紧跟着的、不可点击的一行。 */}
      <ListItem>{controls}</ListItem>
    </>
  ) : (
    row
  )
}

/** 项目没设置或对不上时给出去处。 */
export function SettingsLink({
  code,
  target
}: {
  code: string | undefined
  target: AcceptanceTarget
}) {
  if (code !== 'project_unset' && code !== 'project_mismatch') {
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
  const registered = registrationKey(ref)
  const current = <T extends { registered: string }>(value: T | undefined): T | undefined =>
    value?.registered === registered ? value : undefined
  const list = current(read(caseListAtom)[item.id])
  const entry = current(read(runsAtom)[item.id])
  const action = current(read(actionsAtom)[item.id])
  const run = entry?.run
  const running = run?.state === 'running'
  const cases = list?.cases
  const busy = Boolean(action?.busy)
  const marking = read(markStateAtom)[item.id]
  // 清单里全是人工用例时没有脚本可跑。
  const runnable = cases?.some((testCase) => !testCase.manual)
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
      <Row gap="xs" align="center" justify="between">
        <Box grow minWidth={0}>
          {running ? (
            <Text size="xs">
              {`正在验收 ${run.passed + run.failed}/${run.total} · 已用 ${formatDuration(read(nowAtom) - Date.parse(run.startedAt))}`}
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
            {run ? '重新验收' : '开始验收'}
          </Button>
        ) : null}
      </Row>
      {action?.error ? (
        <Stack gap="xs">
          <Text size="xs" tone="danger">
            {hideHome(action.error)}
          </Text>
          <SettingsLink code={action.code} target={target} />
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
      <ManualSummary entry={entry} />
      {marking?.stale ? (
        <Text size="xs" tone="danger">
          {marking.error}
        </Text>
      ) : null}
      {list?.error ? (
        <Callout tone="danger" title="读不到用例清单">
          <Stack gap="xs">
            <Text size="xs">{hideHome(list.error)}</Text>
            <SettingsLink code={list.code} target={target} />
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
      ) : cases ? (
        <List label="验收用例">
          {cases.map((testCase) => (
            <CaseRow
              key={testCase.id}
              ownerId={item.id}
              item={testCase}
              run={run}
              mark={entry?.manual?.[testCase.id]}
              controls={
                // 状态读到之前不给标，免得盖掉还没显示出来的标记。
                testCase.manual && entry?.manualIds ? (
                  <ManualControls
                    target={target}
                    registration={ref}
                    caseId={testCase.id}
                    mark={entry.manual?.[testCase.id]}
                  />
                ) : undefined
              }
            />
          ))}
        </List>
      ) : (
        <Skeleton shape="block" lines={3} label="正在读取用例清单" />
      )}
    </Stack>
  )
}
