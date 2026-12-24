// 子任务详情的用例页：就地验收；自己没登记时用父任务的登记，两边都没有时可直接通过。
import { Box, Button, Stack, Text, read, set } from 'orca'
import { canPassDirectly } from './domain/subtask-rules'
import type { SubTask, Task } from './domain/task-model'
import { PassHint, ResultView, currentResult } from './panel-acceptance'
import { AcceptanceBody } from './panel-acceptance-cases'
import { caseListAtom, caseSource, type AcceptanceTarget } from './panel-acceptance-state'
import { shortProducts } from './panel-format'
import { registrationKey } from './panel-progress-state'
import { confirmPass, passArmAtom } from './panel-pass-state'

export function CasesTab({ task, sub }: { task: Task; sub: SubTask }) {
  const target = caseSource(task, sub)
  const item = target?.subId ? sub : task
  const ref = item.acceptance
  if (!target || !ref) {
    return (
      <Stack gap="xs">
        <Text size="xs" muted>
          Bot 还没登记验收用例
        </Text>
        {canPassDirectly(task, sub) ? <DirectPass task={task} sub={sub} /> : null}
      </Stack>
    )
  }
  return (
    <Stack gap="xs">
      <CasesTitle itemId={item.id} products={ref.products} registered={registrationKey(ref)} />
      {target.subId ? null : (
        <Text size="xs" muted>
          {`来自父任务 ${task.key} 的登记`}
        </Text>
      )}
      <AcceptanceBody
        target={target}
        ownerId={item.id}
        viewerId={sub.id}
        registration={ref}
        startLabel="验收"
      >
        <OtherResult task={task} item={item} target={target} />
      </AcceptanceBody>
    </Stack>
  )
}

function DirectPass({ task, sub }: { task: Task; sub: SubTask }) {
  const arm = read(passArmAtom)
  if (arm?.subId !== sub.id) {
    return (
      <Box direction="row">
        <Button
          size="xs"
          variant="outline"
          onPress={() => set(passArmAtom, { subId: sub.id, busy: false })}
        >
          直接通过
        </Button>
      </Box>
    )
  }
  return (
    <Stack gap="xs">
      <Text size="xs">没有验收用例，确认直接通过？子任务会改为已完成</Text>
      <Box direction="row" gap="xs" wrap>
        <Button size="xs" disabled={arm.busy} onPress={() => void confirmPass(task.id, sub.id)}>
          确认通过
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={arm.busy}
          onPress={() => set(passArmAtom, null)}
        >
          取消
        </Button>
      </Box>
    </Stack>
  )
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
  const list = read(caseListAtom)[itemId]
  const cases = list?.registered === registered ? list.cases : null
  return (
    <Box direction="row" gap="xs" wrap>
      <Text size="xs" weight="semibold">
        {cases ? `用例（${cases.length}）` : '用例'}
      </Text>
      <Text size="xs" muted>
        {shortProducts(products)}
      </Text>
    </Box>
  )
}

/** 整体结论之外的结果（终端验收、自测），以及可改状态的提示。 */
function OtherResult({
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
  const { entry, result } = currentResult(task.id, item.id, ref)
  const run = entry?.run
  // 面板这次执行已经在整体结论里，只补它之后别处产生的。
  const elsewhere =
    result &&
    (!run ||
      (result.source !== 'panel' &&
        Date.parse(result.finishedAt) > Date.parse(run.finishedAt ?? run.startedAt)))
  return (
    <>
      {elsewhere ? <ResultView result={result} /> : null}
      {/* 父任务的结果不能当成这个子任务可以完成。 */}
      {target.subId ? <PassHint item={item} /> : null}
    </>
  )
}
