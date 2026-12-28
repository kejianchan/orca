// 完成之后换了代码或用例：就地提示，可以对新登记重新验收。
import { Box, Button, Callout, Text, read, set, update } from 'orca'
import { registrationChange } from './domain/registration-change'
import type { SubTask, Task } from './domain/task-model'
import {
  actionsAtom,
  openCases,
  reloadDetailCases,
  runsAtom,
  startAcceptanceRun
} from './panel-acceptance-state'
import { cardTabAtom, detailTabAtom } from './panel-state'

export function RegistrationNotice({ task, sub }: { task: Task; sub?: SubTask }) {
  const item = sub ?? task
  const change = registrationChange(item)
  if (!change) {
    return null
  }
  if (change.kind === 'removed') {
    return (
      <Callout tone="warning">
        <Text size="xs">验收登记已删除</Text>
      </Callout>
    )
  }
  const target = { taskId: task.id, subId: sub?.id ?? null }
  const action = read(actionsAtom)[item.id]
  const running = read(runsAtom)[item.id]?.run?.state === 'running'
  const showCases = (): void => {
    if (sub) {
      set(detailTabAtom, 'acceptance')
      void reloadDetailCases()
    } else {
      update(cardTabAtom, (map) => ({ ...map, [task.id]: 'acceptance' }))
      openCases(target)
    }
  }
  return (
    <Callout tone="warning">
      <Box gap="xs">
        <Text size="xs">登记已变，现在的结果是旧版本的</Text>
        {change.code?.map(({ repo, from, to }) => (
          <Text key={repo} size="xs">
            {`换了代码：${repo} ${from || '无'} → ${to || '无'}`}
          </Text>
        ))}
        {change.cases ? (
          <Text size="xs">{`换了用例：${change.cases.from} → ${change.cases.to}`}</Text>
        ) : null}
        <Box direction="row" gap="xs" wrap>
          <Button
            size="xs"
            variant="outline"
            disabled={running || Boolean(action?.busy)}
            onPress={() => void startAcceptanceRun(target)}
          >
            重新验收
          </Button>
          <Button size="xs" variant="ghost" onPress={showCases}>
            看用例
          </Button>
        </Box>
        {running ? (
          <Text size="xs" muted>
            正在验收
          </Text>
        ) : null}
        {action?.error ? (
          <Text size="xs" tone="danger">
            {action.error}
          </Text>
        ) : null}
      </Box>
    </Callout>
  )
}
