// 子任务详情的方案页：已登记的文档和文字说明，逐个查看、打开；网页和图片在原型页。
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
import { isPrototype } from './domain/plan-review'
import type { SubTask } from './domain/task-model'
import { Pill } from './panel-card-lines'
import { formatDateTime, hideHome } from './panel-format'
import {
  isPlanFileShown,
  loadMorePlanFile,
  loadPlanFile,
  openPlanFile,
  planAtom,
  planChoiceAtom,
  planFileKey,
  planFileVersion,
  planFilesAtom,
  planOpenAtom,
  reloadPlan,
  togglePlanFile,
  type PlanFileEntry
} from './panel-plan-state'
import type { SubPlanList } from './protocol'

type PlanFileItem = SubPlanList['files'][number]
type ItemProps = { taskId: string; subId: string; file: PlanFileItem; shownSize: Size }
type Size = { chars: number; bytes: number }

/**
 * 宿主一次最多收 640 KiB（UTF-8）、约 51 万字的画面；再接一段（最多 6 万字、18 万字节）会超的，
 * 就不给「继续显示」，免得整个面板画不出来。
 */
const ROOM = { chars: 380_000, bytes: 420_000 }

const CHANGE_PILLS = {
  new: ['info', '新增'],
  changed: ['warning', '改过'],
  same: ['neutral', '没变']
} as const

/** 打回后再次提交时，每份文件与上次打回时相比的标记。 */
export function ChangePill({ file }: { file: PlanFileItem }) {
  if (!file.change) {
    return null
  }
  const [tone, label] = CHANGE_PILLS[file.change]
  return (
    <Box shrink={false}>
      <Pill tone={tone}>{label}</Pill>
    </Box>
  )
}

/** 「打开」之后写在该文件下面的话：失败原因，或打开的是登记的那份。 */
export function OpenResult({ subId, file }: { subId: string; file: PlanFileItem }) {
  const result = read(planOpenAtom)[planFileKey(subId, file)]
  if (result?.version !== planFileVersion(file)) {
    return null
  }
  if (result.message) {
    return (
      <Text size="xs" tone="danger">
        {`打开失败：${hideHome(result.message)}`}
      </Text>
    )
  }
  return result.archived ? (
    <Text size="xs" muted>
      原文件登记后改过（或已不在），打开的是登记的那份
    </Text>
  ) : null
}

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
  taskId,
  subId,
  file,
  name,
  entry,
  shownSize
}: ItemProps & { name: string; entry: PlanFileEntry | undefined }) {
  if (entry?.error) {
    return (
      <Failure
        title="读不到内容"
        message={entry.error}
        retry={() => void loadPlanFile(taskId, subId, file)}
      />
    )
  }
  const content = entry?.content
  if (!content) {
    return <Skeleton shape="block" lines={3} label={`正在读取 ${name}`} />
  }
  // 图片项不进方案页。
  if (content.kind === 'image') {
    return null
  }
  // at 是这一段在全文里的起点，用作 key。
  let count = 0
  const parts = [content.content, ...(entry.rest ?? [])].map((text) => {
    const at = count
    count += text.length
    return { at, text }
  })
  const markdown = file.path === '' || /\.(?:md|markdown)$/i.test(file.path)
  const more = (): unknown => void loadMorePlanFile(taskId, subId, file)
  const room = shownSize.chars <= ROOM.chars && shownSize.bytes <= ROOM.bytes
  return (
    <>
      {/* 每段单独画：单个文档控件最多 64K 字，已显示的段也不用重画。 */}
      {parts.map(({ at, text }) =>
        markdown ? (
          <Markdown key={String(at)} content={text} />
        ) : (
          <CodeView key={String(at)} code={text} label={name} wrap maxHeight="lg" />
        )
      )}
      {entry.moreError ? (
        <Failure title="读不到后面的内容" message={entry.moreError} retry={more} />
      ) : null}
      {content.hasMore ? (
        <Box direction="row" gap="xs" align="center">
          <Box grow minWidth={0}>
            <Text size="xs" muted>
              {room
                ? `已显示前 ${count} 字`
                : `已显示前 ${count} 字，面板放不下更多了${file.openable ? '，完整内容请点「打开」' : ''}`}
            </Text>
          </Box>
          {room && !entry.moreError ? (
            <Box shrink={false}>
              <Button size="xs" variant="outline" onPress={more}>
                继续显示
              </Button>
            </Box>
          ) : null}
        </Box>
      ) : null}
    </>
  )
}

function PlanItem({ taskId, subId, file, shownSize }: ItemProps) {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  const stored = read(planFilesAtom)[key]
  const entry = stored?.version === version ? stored : undefined
  const shown = isPlanFileShown(subId, file, read(planChoiceAtom))
  const name = file.path ? (file.path.split(/[/\\]/).at(-1) ?? file.path) : '文字说明'
  const stamp = `${file.by} · ${formatDateTime(file.at)}`
  return (
    <Stack gap="xs">
      <Stack gap="none">
        <Box direction="row" gap="xs" align="center">
          <Box grow minWidth={0} direction="row" gap="xs" align="center">
            <Box minWidth={0}>
              <Text size="xs" weight="medium" truncate>
                {name}
              </Text>
            </Box>
            <ChangePill file={file} />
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
              <Button
                size="xs"
                variant="ghost"
                onPress={() => void openPlanFile(taskId, subId, file)}
              >
                打开
              </Button>
            ) : null}
          </Box>
        </Box>
        <Text size="xs" muted>
          {file.path ? `${hideHome(file.path)} · ${stamp}` : stamp}
        </Text>
      </Stack>
      <OpenResult subId={subId} file={file} />
      {shown ? (
        <FileBody
          taskId={taskId}
          subId={subId}
          file={file}
          name={name}
          entry={entry}
          shownSize={shownSize}
        />
      ) : null}
    </Stack>
  )
}

/** 当前展开的正文一共多大。 */
function shownSizeOf(subId: string, files: PlanFileItem[]): Size {
  const size = { chars: 0, bytes: 0 }
  for (const file of files) {
    const entry = read(planFilesAtom)[planFileKey(subId, file)]
    if (entry?.content?.kind !== 'text' || !isPlanFileShown(subId, file, read(planChoiceAtom))) {
      continue
    }
    for (const part of [entry.content.content, ...(entry.rest ?? [])]) {
      size.chars += part.length
      size.bytes += part.length + 2 * (part.match(/[\u0080-\uffff]/g)?.length ?? 0)
    }
  }
  return size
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
  const files = entry?.list?.files.filter((file) => !isPrototype(file))
  if (!files) {
    return <Skeleton shape="block" lines={3} label="正在读取方案" />
  }
  if (files.length === 0) {
    return <NoPlan />
  }
  const shownSize = shownSizeOf(sub.id, files)
  return (
    <Stack gap="sm">
      <Text size="xs" weight="semibold">
        {`方案（${files.length} 个文件）`}
      </Text>
      {files.map((file, index) => (
        <Stack key={file.path || 'note'} gap="sm">
          {index > 0 ? <Separator /> : null}
          <PlanItem taskId={taskId} subId={sub.id} file={file} shownSize={shownSize} />
        </Stack>
      ))}
    </Stack>
  )
}
