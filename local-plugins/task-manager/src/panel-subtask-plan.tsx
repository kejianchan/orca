// 子任务详情的方案页：来源行与全文。
import { Button, Callout, Markdown, Skeleton, Stack, Text, read } from 'orca'
import type { SubTask } from './domain/task-model'
import { formatDateTime, hideHome } from './panel-format'
import { planAtom, planKey, reloadPlan } from './panel-plan-state'

export function PlanTab({ sub }: { sub: SubTask }) {
  const ref = sub.plan
  if (!ref) {
    return (
      <Text size="xs" muted>
        还没有登记方案
      </Text>
    )
  }
  const stored = read(planAtom)[sub.id]
  const entry = stored?.registered === planKey(ref) ? stored : undefined
  const name = ref.path ? (ref.path.split(/[/\\]/).at(-1) ?? ref.path) : '文字说明'
  return (
    <Stack gap="xs">
      <Stack gap="none">
        <Text size="xs" muted>
          {`${name} · ${ref.by} · ${formatDateTime(ref.at)}`}
        </Text>
        {ref.path ? (
          <Text size="xs" muted>
            {hideHome(ref.path)}
          </Text>
        ) : null}
      </Stack>
      {entry?.error ? (
        <Callout tone="danger" title="读不到方案">
          <Stack gap="xs">
            <Text size="xs">{hideHome(entry.error)}</Text>
            <Button size="xs" variant="outline" icon="refresh" onPress={() => void reloadPlan()}>
              重试
            </Button>
          </Stack>
        </Callout>
      ) : entry?.plan ? (
        <>
          <Markdown content={entry.plan.content} />
          {entry.plan.truncated ? (
            <Text size="xs" muted>
              内容过长，只显示前 60000 字，完整内容见原文档
            </Text>
          ) : null}
        </>
      ) : (
        <Skeleton shape="block" lines={3} label="正在读取方案" />
      )}
    </Stack>
  )
}
