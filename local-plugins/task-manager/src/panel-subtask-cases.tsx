// 子任务详情的用例页：直接列出用例与最近一次结果；自己没登记时用父任务的登记。
import { Box, Button, Callout, List, Row, Skeleton, Stack, Text, read } from 'orca'
import { isClosed, type SubTask, type Task } from './domain/task-model'
import { ResultView, currentResult } from './panel-acceptance'
import { CaseRow, SettingsLink } from './panel-acceptance-cases'
import {
  caseListAtom,
  caseSource,
  openCases,
  reloadCases,
  type AcceptanceTarget
} from './panel-acceptance-state'
import { hideHome, shortProducts } from './panel-format'
import { registrationKey } from './panel-progress-state'

export function CasesTab({ task, sub }: { task: Task; sub: SubTask }) {
  const target = caseSource(task, sub)
  const item = target?.subId ? sub : task
  const ref = item.acceptance
  if (!target || !ref) {
    return (
      <Text size="xs" muted>
        Bot 还没登记验收用例
      </Text>
    )
  }
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <CasesTitle itemId={item.id} products={ref.products} registered={registrationKey(ref)} />
        <Button size="xs" variant="outline" icon="play" onPress={() => openCases(target)}>
          验收
        </Button>
      </Row>
      {target.subId ? null : (
        <Text size="xs" muted>
          {`来自父任务 ${task.key} 的登记`}
        </Text>
      )}
      <CasesBody task={task} item={item} target={target} />
    </Stack>
  )
}

function currentList(itemId: string, registered: string) {
  const list = read(caseListAtom)[itemId]
  return list?.registered === registered ? list : undefined
}

function CasesTitle({
  itemId,
  products,
  registered
}: {
  itemId: string
  products: string[]
  registered: string
}) {
  const cases = currentList(itemId, registered)?.cases
  return (
    <Box grow minWidth={0} direction="row" gap="xs" wrap>
      <Text size="xs" weight="semibold">
        {cases ? `用例（${cases.length}）` : '用例'}
      </Text>
      <Text size="xs" muted>
        {shortProducts(products)}
      </Text>
    </Box>
  )
}

function CasesBody({
  task,
  item,
  target
}: {
  task: Task
  item: Task | SubTask
  target: AcceptanceTarget
}) {
  const ref = item.acceptance
  if (!ref) {
    return null
  }
  const list = currentList(item.id, registrationKey(ref))
  const { entry, result } = currentResult(task.id, item.id, ref)
  const run = entry?.run
  return (
    <Stack gap="xs">
      {run?.state === 'running' ? <Text size="xs">正在验收…</Text> : null}
      {result ? <ResultView result={result} /> : null}
      {/* 父任务的结果不能当成这个子任务可以完成。 */}
      {target.subId &&
      result?.status === 'PASS' &&
      result.source !== 'local' &&
      !isClosed(item.status) ? (
        <Text size="xs" tone="success">
          验收用例已通过，可改为已完成
        </Text>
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
      ) : list?.cases && entry ? (
        // 执行状态读到之前不列，免得跑过的用例先闪一下「待执行」。
        <List label="验收用例">
          {list.cases.map((testCase) => (
            <CaseRow key={testCase.id} ownerId={item.id} item={testCase} run={run} />
          ))}
        </List>
      ) : (
        <Skeleton shape="block" lines={3} label="正在读取用例清单" />
      )}
    </Stack>
  )
}
