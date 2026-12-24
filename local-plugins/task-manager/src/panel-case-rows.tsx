// 用例清单：自动 / 人工两组，逐条一行；展开后看场景、失败原因、截图，人工用例在这里标记。
import { Box, List, ListItem, Row, Stack, Text, read, type OrcaNode } from 'orca'
import type { AcceptanceCase, AcceptanceManualMark, AcceptanceRef, AcceptanceRun } from './protocol'
import { ManualSummary } from './panel-acceptance'
import {
  openCasesAtom,
  toggleCase,
  type AcceptanceTarget,
  type RunEntry
} from './panel-acceptance-state'
import { Pill } from './panel-card-lines'
import { hideHome } from './panel-format'
import { ManualControls } from './panel-manual-controls'
import { ShotList } from './panel-shots'
import { formatDateTime } from './panel-state'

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
export function Lines({ text }: { text: string }) {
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

function CaseRow({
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
  /** 标记按钮、原因输入框与截图：可点击的行里不能放控件，展开时放在它后面。 */
  controls?: OrcaNode
}) {
  const openKey = `${ownerId}:${item.id}`
  const open = read(openCasesAtom)[openKey] === true
  const [icon, label] = item.manual ? manualMarkLabel(mark) : caseMark(run, item.id)
  const reason =
    !item.manual && run?.cases[item.id]?.status === 'failed' ? run.cases[item.id].reason : ''
  const { scenario } = item
  const shots = item.manual ? 0 : (run?.shots?.[item.id]?.length ?? 0)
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
      {shots ? (
        <Text size="xs" muted>
          {`截图 ${shots}`}
        </Text>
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

/** 清单分两组，自动在前；没有的那组不显示。 */
export function CaseGroups({
  target,
  ownerId,
  registration,
  cases,
  entry
}: {
  target: AcceptanceTarget
  ownerId: string
  registration: AcceptanceRef
  cases: AcceptanceCase[]
  entry: RunEntry
}) {
  const run = entry.run
  const auto = cases.filter((testCase) => !testCase.manual)
  const manual = cases.filter((testCase) => testCase.manual)
  const controls = (testCase: AcceptanceCase): OrcaNode | undefined => {
    if (testCase.manual) {
      // 状态读到之前不给标，免得盖掉还没显示出来的标记。
      return entry.manualIds ? (
        <ManualControls
          target={target}
          registration={registration}
          caseId={testCase.id}
          mark={entry.manual?.[testCase.id]}
        />
      ) : undefined
    }
    const names = run?.shots?.[testCase.id]
    return run && names?.length ? (
      <ShotList
        target={target}
        runId={run.runId}
        caseId={testCase.id}
        names={names}
        running={run.state === 'running'}
      />
    ) : undefined
  }
  const list = (label: string, items: AcceptanceCase[]) => (
    <List label={label}>
      {items.map((testCase) => (
        <CaseRow
          key={testCase.id}
          ownerId={ownerId}
          item={testCase}
          run={run}
          mark={entry.manual?.[testCase.id]}
          controls={controls(testCase)}
        />
      ))}
    </List>
  )
  return (
    <Stack gap="xs">
      {auto.length ? (
        <Stack gap="xs">
          <Text size="xs" weight="semibold">
            {`自动用例（${auto.length}）`}
          </Text>
          {list('自动用例', auto)}
        </Stack>
      ) : null}
      {manual.length ? (
        <Stack gap="xs">
          <Text size="xs" weight="semibold">
            {`人工用例（${manual.length}）`}
          </Text>
          <ManualSummary entry={entry} />
          {list('人工用例', manual)}
        </Stack>
      ) : null}
    </Stack>
  )
}
