// 子任务详情的原型页：网页原型在前，登记的图片按顺序排成网格。
import { Box, Button, Grid, Skeleton, Stack, Text, h, read } from 'orca'
import { isPrototype } from './domain/plan-review'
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
  reloadPlan
} from './panel-plan-state'
import { ChangePill, Failure, OpenResult } from './panel-subtask-plan'
import { SHOT_IMAGES } from './panel-ui'
import type { SubPlanList } from './protocol'

type PlanFileItem = SubPlanList['files'][number]

function Cell({ taskId, subId, file }: { taskId: string; subId: string; file: PlanFileItem }) {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  const stored = read(planFilesAtom)[key]
  const error = stored?.version === version ? stored.error : ''
  // 登记刚换、新图还没读到时继续显示旧图，但要写明。
  const content = stored?.content
  const old = stored !== undefined && (stored.version !== version || stored.old === true)
  const image = content?.kind === 'image' ? planImageView(content, SHOT_IMAGES) : null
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
      {old && image && !error ? (
        <Text size="xs" tone="warning">
          正在读新图，现在显示的还是改之前的
        </Text>
      ) : null}
      <Box direction="row" gap="xs" align="center">
        <Box grow minWidth={0}>
          <Text size="xs" truncate>
            {name}
          </Text>
        </Box>
        <ChangePill file={file} />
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
      <OpenResult subId={subId} file={file} />
    </Stack>
  )
}

/** 网页原型不在面板里画，点「打开」用浏览器看。 */
function PageCard({ taskId, subId, file }: { taskId: string; subId: string; file: PlanFileItem }) {
  const name = file.path.split(/[/\\]/).at(-1) ?? file.path
  return (
    <Box border radius="md" padding="sm" gap="xs" background="card">
      <Box direction="row" gap="xs" align="center">
        <Box grow minWidth={0} direction="row" gap="xs" align="center">
          <Box minWidth={0}>
            <Text size="xs" weight="medium" truncate>
              {name}
            </Text>
          </Box>
          <ChangePill file={file} />
        </Box>
        {file.openable ? (
          <Box shrink={false}>
            <Button
              size="xs"
              variant="outline"
              onPress={() => void openPlanFile(taskId, subId, file)}
            >
              打开
            </Button>
          </Box>
        ) : null}
      </Box>
      <Text size="xs" muted>
        网页原型，点「打开」用浏览器看
      </Text>
      <OpenResult subId={subId} file={file} />
    </Box>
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
  const prototypes = entry?.list?.files.filter(isPrototype)
  if (!prototypes) {
    return <Skeleton shape="block" lines={3} label="正在读取原型" />
  }
  if (prototypes.length === 0) {
    return <NoPrototype />
  }
  const images = prototypes.filter((file) => file.kind === 'image')
  const pages = prototypes.filter((file) => file.kind !== 'image')
  const counts = [
    pages.length && `${pages.length} 个网页`,
    images.length && `${images.length} 张图`
  ].filter(Boolean)
  return (
    <Stack gap="sm">
      <Text size="xs" weight="semibold">
        {`原型（${counts.join(' · ')}）`}
      </Text>
      {pages.map((file) => (
        <PageCard key={file.path} taskId={taskId} subId={sub.id} file={file} />
      ))}
      {images.length > 0 ? (
        <Grid minItemWidth="sm" gap="sm">
          {images.map((file) => (
            <Cell key={file.path} taskId={taskId} subId={sub.id} file={file} />
          ))}
        </Grid>
      ) : null}
    </Stack>
  )
}
