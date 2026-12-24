// 截图区：表单里添加与删除，详情里查看与打开原图。
import { Box, Button, Callout, Stack, Text, h, read, set, type OrcaNode } from 'orca'
import { MAX_SHOTS, type TaskShot } from './domain/task-model'
import { hideHome } from './panel-format'
import { formIdOf, saveNoticesAtom, savingAtom } from './panel-draft'
import type { Draft } from './panel-state'
import {
  addShot,
  draftShots,
  loadTaskShots,
  openTaskShot,
  ownerKey,
  rejectShot,
  removeShot,
  setShotBusy,
  savedItem,
  shotNoticesAtom,
  taskShotErrorsAtom,
  type ShotOwner,
  type TaskShotSet
} from './panel-task-shots-state'
import { SHOT_IMAGES, SHOT_INPUT } from './panel-ui'

function ShotRow({
  name,
  src,
  error,
  children
}: {
  name: string
  src: string
  error: string
  children?: OrcaNode
}) {
  return (
    <Stack gap="none">
      <Box direction="row" gap="sm" align="center">
        {src && SHOT_IMAGES ? (
          <Box shrink={false}>
            {/* 按名字创建：旧版的类型与宿主都没有 source / zoom。 */}
            {h('Image', { src, alt: name, source: 'data', zoom: true, size: 'xs', fit: 'cover' })}
          </Box>
        ) : null}
        <Box grow minWidth={0}>
          <Text size="xs" truncate>
            {name}
          </Text>
        </Box>
        <Box shrink={false}>{children}</Box>
      </Box>
      {error ? (
        <Text size="xs" tone="danger">
          {hideHome(error)}
        </Text>
      ) : null}
    </Stack>
  )
}

function imageOf(set: TaskShotSet | undefined, id: string): { src: string; error: string } {
  const image = set?.images.find((item) => item.id === id)
  if (!image) {
    return { src: '', error: '' }
  }
  return 'src' in image ? { src: image.src, error: '' } : { src: '', error: image.error }
}

/** 详情里的「截图（N）」；没有截图不显示。 */
export function TaskShots({ owner, shots }: { owner: ShotOwner; shots: TaskShot[] | undefined }) {
  if (!shots?.length) {
    return null
  }
  const loaded = SHOT_IMAGES ? loadTaskShots(owner, shots) : undefined
  const openErrors = read(taskShotErrorsAtom)
  return (
    <Stack gap="xs">
      <Text size="xs" weight="medium">
        {`截图（${shots.length}）`}
      </Text>
      {loaded?.error ? (
        <Text size="xs" tone="danger">
          {hideHome(loaded.error)}
        </Text>
      ) : null}
      {shots.map((shot) => {
        const image = imageOf(loaded, shot.id)
        return (
          <ShotRow
            key={shot.id}
            name={shot.name}
            src={image.src}
            error={openErrors[`${ownerKey(owner)}:${shot.id}`] || image.error}
          >
            <Button size="xs" variant="ghost" onPress={() => void openTaskShot(owner, shot.id)}>
              打开原图
            </Button>
          </ShotRow>
        )
      })}
    </Stack>
  )
}

function ownerOfDraft(draft: Draft): ShotOwner | null {
  if (draft.sub) {
    return draft.sub.subId === null ? null : { taskId: draft.sub.taskId, subId: draft.sub.subId }
  }
  return draft.id === null ? null : { taskId: draft.id, subId: null }
}

/** 表单里描述下面的截图区。 */
export function FormShots({ draft }: { draft: Draft }) {
  const formId = formIdOf(draft)
  const shots = draftShots(draft)
  const owner = ownerOfDraft(draft)
  const saved = savedItem(draft)?.shots
  const loaded = SHOT_IMAGES && owner && saved?.length ? loadTaskShots(owner, saved) : undefined
  const notices = read(shotNoticesAtom)
  const saving = read(savingAtom) === formId
  return (
    <Stack gap="xs">
      {SHOT_INPUT ? (
        // 按名字创建：旧版的类型与宿主都没有这个组件。key 带表单编号，换表单就换回调。
        h('ImageInput', {
          key: `shots-${formId}`,
          label: '截图',
          disabled: saving || shots.length >= MAX_SHOTS,
          maxFiles: Math.max(1, MAX_SHOTS - shots.length),
          onAdd: (shot: { src: string; preview: string; name: string }) => addShot(formId, shot),
          onReject: (rejection: Parameters<typeof rejectShot>[1]) => rejectShot(formId, rejection),
          onBusyChange: (busy: boolean) => setShotBusy(formId, busy)
        })
      ) : (
        <Stack gap="none">
          <Text size="sm" weight="medium">
            截图
          </Text>
          <Text size="xs" muted>
            当前 Orca 版本不支持添加截图，请更新 Orca
          </Text>
        </Stack>
      )}
      {shots.map((shot, index) => {
        const image = 'src' in shot ? { src: shot.preview, error: '' } : imageOf(loaded, shot.id)
        return (
          <ShotRow
            key={'src' in shot ? shot.src : shot.id}
            name={shot.name}
            src={image.src}
            error={image.error}
          >
            {SHOT_INPUT ? (
              <Button size="xs" variant="ghost" disabled={saving} onPress={() => removeShot(index)}>
                删除
              </Button>
            ) : null}
          </ShotRow>
        )
      })}
      {notices.formId === formId
        ? notices.items.map((item) => (
            <Text key={item.id} size="xs" tone="danger">
              {item.text}
            </Text>
          ))
        : null}
    </Stack>
  )
}

/** 列表与子任务详情顶上：表单关掉之后才知道的失败，点「知道了」收起。 */
export function SaveNotices() {
  const items = read(saveNoticesAtom)
  if (items.length === 0) {
    return null
  }
  return (
    <Callout tone="warning" title="有内容没有保存上">
      <Stack gap="xs">
        {items.map((item) => (
          <Text key={item.id} size="xs">
            {item.text}
          </Text>
        ))}
        <Button size="xs" variant="outline" onPress={() => set(saveNoticesAtom, [])}>
          知道了
        </Button>
      </Stack>
    </Callout>
  )
}
