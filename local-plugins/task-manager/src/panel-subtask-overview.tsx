// 子任务详情的进展总览卡：阶段步骤与最新进展；两样都没有时整张卡不显示。
import { Box, RelativeTime, Separator, Text, h, read } from 'orca'
import {
  STAGE_LABELS,
  SUB_STAGES,
  type SubStage,
  type SubTask,
  type Task,
  type TaskStatus
} from './domain/task-model'
import { allPassed } from './panel-acceptance'
import { caseSource, runsAtom } from './panel-acceptance-state'
import { registrationKey } from './panel-progress-state'
import { HAS_STEPS } from './panel-ui'

type StepStatus = 'done' | 'current' | 'pending'

/** 第五步「验收」只看面板验收的情况；自己没登记时看父任务的，与完成检查一致。 */
function acceptanceStep(task: Task, sub: SubTask): StepStatus {
  if (sub.status === 'done') {
    return 'done'
  }
  const source = caseSource(task, sub)
  const item = source?.subId ? sub : task
  if (!source || !item.acceptance) {
    return 'pending'
  }
  const registered = registrationKey(item.acceptance)
  const entry = read(runsAtom)[item.id]
  if (entry?.registered !== registered) {
    return 'pending'
  }
  if (allPassed(item.id, registered)) {
    return 'done'
  }
  const touched = Boolean(entry.run) || Boolean(entry.manualIds?.some((id) => entry.manual?.[id]))
  return touched && sub.status !== 'cancelled' ? 'current' : 'pending'
}

/** 前四步以最后一次汇报到的阶段为准，该阶段及其后各步怎么算由子任务状态决定。 */
function stageSteps(stage: SubStage | null, status: TaskStatus, accept: StepStatus) {
  const reported = stage === null ? -1 : SUB_STAGES.indexOf(stage)
  const stepStatus = (index: number): StepStatus => {
    // 验收点亮说明已经交付到主人手里。
    if (accept !== 'pending' || status === 'done' || status === 'review' || index < reported) {
      return 'done'
    }
    if (index > reported) {
      return 'pending'
    }
    return status === 'cancelled' ? 'done' : 'current'
  }
  return [
    ...SUB_STAGES.map((key, index) => ({
      key,
      label: STAGE_LABELS[key],
      status: stepStatus(index)
    })),
    { key: 'acceptance', label: '验收', status: accept }
  ]
}

const STEP_MARKS: Record<StepStatus, string> = { done: '✓', current: '●', pending: '○' }

function StageSteps({ steps }: { steps: ReturnType<typeof stageSteps> }) {
  if (HAS_STEPS) {
    // 按名字创建：具名 import Steps 会让旧版整个面板加载失败。
    return h('Steps', { label: '阶段', steps })
  }
  return (
    <Text size="xs">
      {steps.map((step) => `${step.label} ${STEP_MARKS[step.status]}`).join(' ─ ')}
    </Text>
  )
}

export function SubtaskOverview({ task, sub }: { task: Task; sub: SubTask }) {
  const note = sub.progress
  const accept = acceptanceStep(task, sub)
  // 没汇报过阶段时，验收点亮或完成才显示步骤条。
  const steps = sub.stage || accept !== 'pending' ? stageSteps(sub.stage, sub.status, accept) : null
  if (!steps && !note) {
    return null
  }
  return (
    <Box background="muted" radius="md" padding="sm" gap="sm">
      {steps ? <StageSteps steps={steps} /> : null}
      {steps && note ? <Separator /> : null}
      {note ? (
        <Box gap="xs">
          <Text size="sm">{note.note}</Text>
          <Text size="xs" muted>
            {`${note.by} · `}
            <RelativeTime at={Date.parse(note.at)} muted />
          </Text>
        </Box>
      ) : null}
    </Box>
  )
}
