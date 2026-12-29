// 验收设置：按项目管理用例仓库与验收脚本。
import { Box, Button, Callout, Input, Row, Skeleton, Stack, Text, read } from 'orca'
import { DEFAULT_CASES_DIR, PROJECT_FIELDS, type ProjectField } from './domain/acceptance-project'
import { tildePath } from './panel-format'
import {
  addProject,
  closeSettings,
  detectFields,
  editProject,
  formBusyAtom,
  leaveForm,
  loadProjects,
  pressRemoveProject,
  projectsAtom,
  reviewSuggestion,
  saveProject,
  setField,
  type ProjectForm
} from './panel-settings-state'
import { deleteArmAtom } from './panel-state'
import { SyncSection } from './panel-sync'

const LABELS: Record<ProjectField, string> = {
  root: '项目根目录',
  qaName: '用例仓库名',
  qaPath: '用例仓库位置',
  casesDir: '用例目录',
  profile: '环境配置',
  envFile: '环境变量文件',
  runnerSource: '验收脚本位置',
  runnerSha: '验收脚本版本',
  evidenceDir: '证据目录'
}

const HINTS: Partial<Record<ProjectField, string>> = {
  casesDir: '相对用例仓库的目录，默认 cases',
  evidenceDir: '绝对路径或以 ~ 开头；不填则用「项目根目录/.qa/evidence」'
}

function Header({ onBack, add }: { onBack: () => void; add: boolean }) {
  return (
    <Row justify="between" align="center" gap="xs">
      <Button size="xs" variant="ghost" onPress={onBack}>
        ‹ 返回
      </Button>
      <Text size="sm" weight="semibold">
        验收设置
      </Text>
      {add ? (
        <Button size="xs" variant="outline" icon="add" onPress={addProject}>
          添加
        </Button>
      ) : (
        <Box width={48} />
      )}
    </Row>
  )
}

function ProjectRows() {
  const list = read(projectsAtom)
  if (!list) {
    return <Skeleton shape="block" lines={3} label="正在读取验收设置" />
  }
  if (list.error) {
    return (
      <Callout tone="danger" title="验收设置读取失败">
        <Stack gap="xs">
          <Text size="xs">{tildePath(list.error)}</Text>
          <Button size="xs" variant="outline" icon="refresh" onPress={() => void loadProjects()}>
            重试
          </Button>
        </Stack>
      </Callout>
    )
  }
  if (list.projects.length === 0 && list.suggestions.length === 0) {
    return (
      <Text size="xs" muted>
        还没有设置任何项目，点「添加」填写后，任务里才能运行验收。
      </Text>
    )
  }
  return (
    <Stack gap="xs">
      {list.projects.map((project) => (
        <Box key={project.id} border radius="md" padding="sm" direction="column" gap="xs">
          <Row justify="between" align="center" gap="xs">
            <Box grow minWidth={0}>
              <Text size="sm" weight="semibold" truncate>
                {project.root.replace(/\/+$/, '').split('/').at(-1) || project.root}
              </Text>
            </Box>
            <Button size="xs" variant="outline" onPress={() => editProject(project)}>
              编辑
            </Button>
          </Row>
          <Text size="xs" muted truncate>
            {tildePath(project.root)}
          </Text>
          <Text size="xs" muted truncate>
            {`用例仓库 ${project.qaName} · 验收脚本 ${project.runnerSha.slice(0, 7)}`}
          </Text>
          {project.casesDir === DEFAULT_CASES_DIR ? null : (
            <Text size="xs" muted truncate>
              {`用例目录 ${project.casesDir}`}
            </Text>
          )}
        </Box>
      ))}
      {list.suggestions.map((draft) => (
        <Row key={`${draft.root}|${draft.qaName}`} justify="between" align="center" gap="xs">
          <Box grow minWidth={0}>
            <Text size="xs" truncate>
              {`发现旧配置：${draft.qaName || tildePath(draft.root)}`}
            </Text>
          </Box>
          <Button size="xs" variant="outline" onPress={() => reviewSuggestion(draft)}>
            核对并保存
          </Button>
        </Row>
      ))}
    </Stack>
  )
}

function FormView({ form }: { form: ProjectForm }) {
  const busy = read(formBusyAtom)
  const kind = busy?.token === form.token ? busy.kind : null
  const armed = form.id !== null && read(deleteArmAtom)?.id === form.id
  const { error, values } = form
  return (
    <Stack gap="xs">
      <Header onBack={leaveForm} add={false} />
      {PROJECT_FIELDS.map((field) => (
        <Stack key={field} gap="none">
          <Row gap="xs" align="end">
            <Box grow minWidth={0}>
              <Input
                label={LABELS[field]}
                value={values[field]}
                invalid={error?.field === field}
                onChange={(value) => setField(form.token, field, value)}
              />
            </Box>
            {field === 'root' ? (
              <Button
                size="sm"
                variant="outline"
                disabled={kind !== null || !values.root.trim()}
                onPress={() => void detectFields(form)}
              >
                {kind === 'detect' ? '识别中…' : '识别'}
              </Button>
            ) : null}
          </Row>
          {HINTS[field] && error?.field !== field ? (
            <Text size="xs" muted>
              {HINTS[field]}
            </Text>
          ) : null}
          {error?.field === field ? (
            <Text size="xs" tone="danger">
              {tildePath(error.message)}
            </Text>
          ) : null}
        </Stack>
      ))}
      {error && !error.field ? (
        <Text size="xs" tone="danger">
          {tildePath(error.message)}
        </Text>
      ) : null}
      <Row justify="between" align="center" gap="xs">
        <Row gap="xs">
          <Button size="xs" disabled={kind !== null} onPress={() => void saveProject()}>
            {kind === 'save' ? '保存中…' : '保存'}
          </Button>
          <Button size="xs" variant="outline" onPress={leaveForm}>
            取消
          </Button>
        </Row>
        {form.id === null ? null : (
          <Box width={88}>
            <Button
              size="xs"
              variant={armed ? 'solid' : 'outline'}
              tone="danger"
              icon="delete"
              onPress={() => void pressRemoveProject(form.token, form.id ?? '')}
            >
              {armed ? '确认删除' : '删除'}
            </Button>
          </Box>
        )}
      </Row>
    </Stack>
  )
}

export function AcceptanceSettings({ form }: { form: ProjectForm | null }) {
  if (form) {
    return <FormView form={form} />
  }
  return (
    <Stack gap="xs">
      <Header onBack={closeSettings} add />
      <ProjectRows />
      <SyncSection />
    </Stack>
  )
}
