// 子任务详情的进展总览卡：阶段步骤与最新进展；两样都没有时整张卡不显示。
import { Box, RelativeTime, Separator, Text, h } from 'orca'
import {
  STAGE_LABELS,
  SUB_STAGES,
  type SubStage,
  type SubTask,
  type TaskStatus
} from './domain/task-model'
import { HAS_STEPS } from './panel-ui'

type StepStatus = 'done' | 'current' | 'pending'

/** 以最后一次汇报到的阶段为准，该阶段及其后各步怎么算由子任务状态决定。 */
function stageSteps(stage: SubStage, status: TaskStatus) {
  const reported = SUB_STAGES.indexOf(stage)
  const stepStatus = (index: number): StepStatus => {
    if (status === 'done' || status === 'review' || index < reported) {
      return 'done'
    }
    if (index > reported) {
      return 'pending'
    }
    return status === 'cancelled' ? 'done' : 'current'
  }
  return SUB_STAGES.map((key, index) => ({
    key,
    label: STAGE_LABELS[key],
    status: stepStatus(index)
  }))
}

const STEP_MARKS: Record<StepStatus, string> = { done: '✓', current: '●', pending: '○' }

function StageSteps({ stage, status }: { stage: SubStage; status: TaskStatus }) {
  const steps = stageSteps(stage, status)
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

export function SubtaskOverview({ sub }: { sub: SubTask }) {
  const stage = sub.stage
  const note = sub.progress
  if (!stage && !note) {
    return null
  }
  return (
    <Box background="muted" radius="md" padding="sm" gap="sm">
      {stage ? <StageSteps stage={stage} status={sub.status} /> : null}
      {stage && note ? <Separator /> : null}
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
