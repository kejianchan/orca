// 子任务详情的方案页：已登记的文档和文字说明，逐个查看、打开；图片在原型页。
import {
  Box,
  Button,
  Callout,
  CodeView,
  Markdown,
  Separator,
  Skeleton,
  Stack,
  Text,
  h,
  read
} from 'orca'
import type { SubTask } from './domain/task-model'
import { formatDateTime, hideHome } from './panel-format'
import {
  isPlanFileShown,
  loadPlanFile,
  openPlanFile,
  planAtom,
  planChoiceAtom,
  planFileKey,
  planFileVersion,
  planFilesAtom,
  planOpenErrorAtom,
  reloadPlan,
  togglePlanFile,
  type PlanFileEntry
} from './panel-plan-state'
import type { SubPlanList } from './protocol'

type PlanFileItem = SubPlanList['files'][number]
type ItemProps = { taskId: string; subId: string; file: PlanFileItem; files: PlanFileItem[] }

export function Failure({
  title,
  message,
  retry
}: {
  title: string
  message: string
  retry: () => unknown
}) {
  return (
    <Callout tone="danger" title={title}>
      <Stack gap="xs">
        <Text size="xs">{hideHome(message)}</Text>
        <Button size="xs" variant="outline" icon="refresh" onPress={retry}>
          重试
        </Button>
      </Stack>
    </Callout>
  )
}

function FileBody({
  file,
  name,
  entry,
  retry
}: {
  file: PlanFileItem
  name: string
  entry: PlanFileEntry | undefined
  retry: () => unknown
}) {
  if (entry?.error) {
    return <Failure title="读不到内容" message={entry.error} retry={retry} />
  }
  const content = entry?.content
  if (!content) {
    return <Skeleton shape="block" lines={3} label={`正在读取 ${name}`} />
  }
  // 图片项不进方案页。
  if (content.kind === 'image') {
    return null
  }
  return (
    <>
      {file.path === '' || /\.(?:md|markdown)$/i.test(file.path) ? (
        <Markdown content={content.content} />
      ) : (
        <CodeView code={content.content} label={name} wrap maxHeight="lg" />
      )}
      {content.truncated ? (
        <Text size="xs" muted>
          {file.openable
            ? '内容过长，只显示前 60000 字，完整内容请点「打开」'
            : '内容过长，只显示前 60000 字'}
        </Text>
      ) : null}
    </>
  )
}

function PlanItem({ taskId, subId, file, files }: ItemProps) {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  const stored = read(planFilesAtom)[key]
  const entry = stored?.version === version ? stored : undefined
  const failed = read(planOpenErrorAtom)[key]
  const openError = failed?.version === version ? failed.message : ''
  const shown = isPlanFileShown(subId, file, read(planChoiceAtom))
  const single = files.length === 1
  const name = file.path ? (file.path.split(/[/\\]/).at(-1) ?? file.path) : '文字说明'
  const stamp = `${file.by} · ${formatDateTime(file.at)}`
  const open = (): Promise<void> => openPlanFile(taskId, subId, file)
  return (
    <Stack gap="xs">
      <Stack gap="none">
        <Box direction="row" gap="xs" align="center">
          <Box grow minWidth={0}>
            {single ? (
              <Text size="xs" muted>
                {`${name} · ${stamp}`}
              </Text>
            ) : (
              <Text size="xs" weight="medium" truncate>
                {name}
              </Text>
            )}
          </Box>
          <Box direction="row" gap="xs" shrink={false}>
            <Button
              size="xs"
              variant="ghost"
              onPress={() => void togglePlanFile(taskId, subId, file, !shown)}
            >
              {shown ? '收起' : '查看'}
            </Button>
            {file.openable ? (
              <Button size="xs" variant="ghost" onPress={() => void open()}>
                打开
              </Button>
            ) : null}
          </Box>
        </Box>
        {single ? (
          file.path ? (
            <Text size="xs" muted>
              {hideHome(file.path)}
            </Text>
          ) : null
        ) : (
          <Text size="xs" muted>
            {file.path ? `${hideHome(file.path)} · ${stamp}` : stamp}
          </Text>
        )}
      </Stack>
      {openError ? <Failure title="打开失败" message={openError} retry={open} /> : null}
      {shown ? (
        <FileBody
          file={file}
          name={name}
          entry={entry}
          retry={() => void loadPlanFile(taskId, subId, file)}
        />
      ) : null}
    </Stack>
  )
}

const NoPlan = () => (
  <Text size="xs" muted>
    还没有登记方案
  </Text>
)

export function PlanTab({ taskId, sub }: { taskId: string; sub: SubTask }) {
  if (!sub.plan) {
    return <NoPlan />
  }
  const entry = read(planAtom)[sub.id]
  if (entry?.error) {
    return <Failure title="读不到方案" message={entry.error} retry={() => void reloadPlan()} />
  }
  const files = entry?.list?.files.filter((file) => file.kind !== 'image')
  if (!files) {
    return <Skeleton shape="block" lines={3} label="正在读取方案" />
  }
  if (files.length === 0) {
    return <NoPlan />
  }
  return (
    <Stack gap="sm">
      {files.length > 1 ? (
        <Text size="xs" weight="semibold">
          {`方案（${files.length} 个文件）`}
        </Text>
      ) : null}
      {files.map((file, index) => (
        <Stack key={file.path || 'note'} gap="sm">
          {index > 0 ? <Separator /> : null}
          <PlanItem taskId={taskId} subId={sub.id} file={file} files={files} />
        </Stack>
      ))}
    </Stack>
  )
}
