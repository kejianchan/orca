// 子任务详情的原型页：登记的图片按顺序排成网格。
import { Box, Button, Grid, Skeleton, Stack, Text, h, read } from 'orca'
import type { SubTask } from './domain/task-model'
import { hideHome } from './panel-format'
import {
  loadPlanFile,
  openPlanFile,
  planAtom,
  planFileKey,
  planFileVersion,
  planFilesAtom,
  planImageView,
  planOpenErrorAtom,
  reloadPlan
} from './panel-plan-state'
import { Failure } from './panel-subtask-plan'
import { SHOT_IMAGES } from './panel-ui'
import type { SubPlanList } from './protocol'

type PlanFileItem = SubPlanList['files'][number]

function Cell({ taskId, subId, file }: { taskId: string; subId: string; file: PlanFileItem }) {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  const stored = read(planFilesAtom)[key]
  const error = stored?.version === version ? stored.error : ''
  // 登记刚换、新图还没读到时继续显示旧图。
  const content = stored?.content
  const image = content?.kind === 'image' ? planImageView(content, SHOT_IMAGES) : null
  const failed = read(planOpenErrorAtom)[key]
  const openError = failed?.version === version ? failed.message : ''
  const name = file.path.split(/[/\\]/).at(-1) ?? file.path
  return (
    <Stack gap="xs">
      {error ? (
        <>
          <Text size="xs" tone="danger">
            {hideHome(error)}
          </Text>
          <Button
            size="xs"
            variant="outline"
            icon="refresh"
            onPress={() => void loadPlanFile(taskId, subId, file)}
          >
            重试
          </Button>
        </>
      ) : !image ? (
        <Skeleton shape="block" lines={4} label={`正在读取 ${name}`} />
      ) : 'src' in image ? (
        // 按名字创建：旧版的类型与宿主都没有 source / zoom。
        h('Image', {
          src: image.src,
          alt: name,
          source: 'data',
          zoom: true,
          size: 'full',
          fit: 'cover'
        })
      ) : (
        <Text size="xs" muted>
          {hideHome(image.notice)}
        </Text>
      )}
      <Box direction="row" gap="xs" align="center">
        <Box grow minWidth={0}>
          <Text size="xs" truncate>
            {name}
          </Text>
        </Box>
        {file.openable ? (
          <Box shrink={false}>
            <Button
              size="xs"
              variant="ghost"
              onPress={() => void openPlanFile(taskId, subId, file)}
            >
              打开
            </Button>
          </Box>
        ) : null}
      </Box>
      {openError ? (
        <Text size="xs" tone="danger">
          {`打开失败：${hideHome(openError)}`}
        </Text>
      ) : null}
    </Stack>
  )
}

const NoPrototype = () => (
  <Text size="xs" muted>
    还没有登记原型
  </Text>
)

export function PrototypeTab({ taskId, sub }: { taskId: string; sub: SubTask }) {
  if (!sub.plan) {
    return <NoPrototype />
  }
  const entry = read(planAtom)[sub.id]
  if (entry?.error) {
    return <Failure title="读不到原型" message={entry.error} retry={() => void reloadPlan()} />
  }
  const images = entry?.list?.files.filter((file) => file.kind === 'image')
  if (!images) {
    return <Skeleton shape="block" lines={3} label="正在读取原型" />
  }
  if (images.length === 0) {
    return <NoPrototype />
  }
  return (
    <Stack gap="sm">
      <Text size="xs" weight="semibold">
        {`原型（${images.length} 张）`}
      </Text>
      <Grid minItemWidth="sm" gap="sm">
        {images.map((file) => (
          <Cell key={file.path} taskId={taskId} subId={sub.id} file={file} />
        ))}
      </Grid>
    </Stack>
  )
}
