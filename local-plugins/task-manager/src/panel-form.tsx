// 新建 / 编辑表单视图。
import {
  Button,
  Callout,
  Heading,
  Input,
  RadioGroup,
  Row,
  Select,
  Stack,
  Text,
  Textarea,
  read
} from 'orca'
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus
} from './domain/task-model'
import { shotBusyAtom } from './panel-draft'
import { FormShots } from './panel-task-shots'
import { formIdOf } from './panel-task-shots-state'
import { cancelForm, patchDraft, saveDraft, tasksAtom, type Draft } from './panel-state'

const STATUS_OPTIONS = TASK_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))
const PRIORITY_OPTIONS = TASK_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))
const RELEASE_OPTIONS = [
  { value: 'no', label: '不需要' },
  { value: 'yes', label: '需要' }
]

function FormActions({ draft }: { draft: Draft }) {
  const adding = read(shotBusyAtom) === formIdOf(draft)
  return (
    <>
      {draft.error ? (
        <Callout tone="danger" icon="error">
          <Text size="xs">{draft.error}</Text>
        </Callout>
      ) : null}
      <Row gap="xs" align="center" wrap>
        <Button disabled={adding} onPress={() => void saveDraft()}>
          保存
        </Button>
        <Button variant="outline" onPress={cancelForm}>
          取消
        </Button>
        {adding ? (
          <Text size="xs" muted>
            正在添加图片…
          </Text>
        ) : null}
      </Row>
    </>
  )
}

function TitleInput({ draft }: { draft: Draft }) {
  return (
    <Input
      label="标题（必填）"
      placeholder="一句话说明要做什么"
      maxLength={200}
      value={draft.title}
      invalid={draft.error === '请填写标题'}
      onChange={(value) => patchDraft({ title: value })}
    />
  )
}

function DescriptionInput({ draft }: { draft: Draft }) {
  return (
    <Textarea
      label="描述"
      placeholder="详细说明（支持 Markdown）"
      rows={4}
      maxLength={5000}
      value={draft.description}
      onChange={(value) => patchDraft({ description: value })}
    />
  )
}

/** 「待发布」只给需要发版、或任务当前就在待发布的情况；改选项不联动改状态。 */
function ReleaseAndStatus({ draft }: { draft: Draft }) {
  const saved = read(tasksAtom).find((task) => task.id === draft.id)
  const needsRelease = draft.needsRelease ?? saved?.needsRelease === true
  const releasable = needsRelease || draft.status === 'release' || saved?.status === 'release'
  return (
    <>
      <RadioGroup
        label="是否需要发版"
        orientation="horizontal"
        value={needsRelease ? 'yes' : 'no'}
        options={RELEASE_OPTIONS}
        onChange={(value) => patchDraft({ needsRelease: value === 'yes' })}
      />
      <Select
        label="状态"
        value={draft.status}
        options={STATUS_OPTIONS.filter((option) => option.value !== 'release' || releasable)}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are built from TASK_STATUSES, so the emitted value is always a TaskStatus.
        onChange={(value) => patchDraft({ status: value as TaskStatus })}
      />
    </>
  )
}

export function FormView({ draft }: { draft: Draft }) {
  if (draft.sub) {
    return (
      <Stack gap="sm">
        <Heading level={2}>{draft.sub.subId === null ? '添加子任务' : '编辑子任务'}</Heading>
        <TitleInput draft={draft} />
        <DescriptionInput draft={draft} />
        <FormShots draft={draft} />
        <FormActions draft={draft} />
      </Stack>
    )
  }
  const editing = draft.id !== null
  return (
    <Stack gap="sm">
      <Heading level={2}>{editing ? '编辑任务' : '新建任务'}</Heading>
      <TitleInput draft={draft} />
      <Input
        label="来源"
        placeholder="谁提的 / 从哪来"
        maxLength={50}
        value={draft.source}
        onChange={(value) => patchDraft({ source: value })}
      />
      <RadioGroup
        label="优先级"
        orientation="horizontal"
        value={draft.priority}
        options={PRIORITY_OPTIONS}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are built from TASK_PRIORITIES, so the emitted value is always a TaskPriority.
        onChange={(value) => patchDraft({ priority: value as TaskPriority })}
      />
      <ReleaseAndStatus draft={draft} />
      <Input
        label="计划日期"
        placeholder="YYYY-MM-DD"
        maxLength={10}
        value={draft.planDate}
        invalid={draft.error.startsWith('计划日期')}
        onChange={(value) => patchDraft({ planDate: value })}
      />
      <Input
        label="截止日期"
        placeholder="YYYY-MM-DD"
        maxLength={10}
        value={draft.dueDate}
        invalid={draft.error.startsWith('截止日期')}
        onChange={(value) => patchDraft({ dueDate: value })}
      />
      <DescriptionInput draft={draft} />
      <FormShots draft={draft} />
      <FormActions draft={draft} />
    </Stack>
  )
}
