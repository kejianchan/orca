// 子任务详情的方案页：已登记的各项，逐个查看、打开。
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
import { SHOT_IMAGES } from './panel-ui'
import type { SubPlanList } from './protocol'

type PlanFileItem = SubPlanList['files'][number]
type ItemProps = { taskId: string; subId: string; file: PlanFileItem; files: PlanFileItem[] }

function Failure({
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
  if (file.kind === 'image' && !SHOT_IMAGES) {
    return (
      <Text size="xs" muted>
        当前 Orca 版本不能在面板里显示图片
      </Text>
    )
  }
  if (entry?.error) {
    return <Failure title="读不到内容" message={entry.error} retry={retry} />
  }
  const content = entry?.content
  if (!content) {
    return <Skeleton shape="block" lines={3} label={`正在读取 ${name}`} />
  }
  if (content.kind === 'image') {
    return 'src' in content ? (
      // 按名字创建：旧版的类型与宿主都没有 source / zoom。
      h('Image', { src: content.src, alt: name, source: 'data', zoom: true, size: 'md' })
    ) : (
      <Text size="xs" muted>
        {hideHome(content.reason)}
      </Text>
    )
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
  const shown = isPlanFileShown(subId, files, file, read(planChoiceAtom))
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
                {file.kind === 'image' ? `原型图 ${name}` : name}
              </Text>
            )}
          </Box>
          <Box direction="row" gap="xs" shrink={false}>
            {!single && file.kind === 'text' ? (
              <Button
                size="xs"
                variant="ghost"
                onPress={() => void togglePlanFile(taskId, subId, file, !shown)}
              >
                {shown ? '收起' : '查看'}
              </Button>
            ) : null}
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

export function PlanTab({ taskId, sub }: { taskId: string; sub: SubTask }) {
  if (!sub.plan) {
    return (
      <Text size="xs" muted>
        还没有登记方案
      </Text>
    )
  }
  const entry = read(planAtom)[sub.id]
  if (entry?.error) {
    return <Failure title="读不到方案" message={entry.error} retry={() => void reloadPlan()} />
  }
  const files = entry?.list?.files
  if (!files) {
    return <Skeleton shape="block" lines={3} label="正在读取方案" />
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
