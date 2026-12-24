// 一条自动用例的截图：缩略图加文件名；旧版 Orca 或图片准备失败时给「查看」。
import { Box, Button, Skeleton, Stack, Text, h, read } from 'orca'
import type { AcceptanceTarget } from './panel-acceptance-state'
import { hideHome } from './panel-format'
import { loadShots, openShot, shotErrorsAtom, shotKey } from './panel-shots-state'
import { SHOT_IMAGES } from './panel-ui'

export function ShotList({
  target,
  runId,
  caseId,
  names,
  running
}: {
  target: AcceptanceTarget
  runId: string
  caseId: string
  names: string[]
  running: boolean
}) {
  const errors = read(shotErrorsAtom)
  const loaded = SHOT_IMAGES ? loadShots(target, { runId, caseId }, names, running) : null
  const thumbnails = loaded && !loaded.set?.unsupported ? loaded : null
  const failure = thumbnails?.set?.error
  return (
    <Stack gap="xs">
      {failure ? (
        <Text size="xs" tone="danger">
          {hideHome(failure)}
        </Text>
      ) : null}
      {names.map((name) => {
        const image = thumbnails?.set?.images.find((item) => item.name === name)
        const src = image && 'src' in image ? image.src : ''
        const answered = thumbnails?.set?.sig === thumbnails?.sig
        const loading = Boolean(thumbnails) && !image && !answered
        const unready = image && 'error' in image ? image.error : ''
        const error = errors[shotKey(runId, caseId, name)]
        return (
          <Stack key={name} gap="none">
            {src
              ? // 按名字创建：旧版的类型与宿主都没有 source / zoom。
                h('Image', {
                  src,
                  alt: `${caseId} 截图 ${name}`,
                  source: 'data',
                  zoom: true,
                  size: 'md'
                })
              : null}
            {loading ? <Skeleton shape="block" label={`正在读取截图 ${name}`} /> : null}
            {unready ? (
              <Text size="xs" tone="danger">
                {hideHome(unready)}
              </Text>
            ) : null}
            <Box direction="row" gap="xs" wrap align="center">
              <Box grow minWidth={0}>
                <Text size="xs">{name}</Text>
              </Box>
              {src || loading ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  onPress={() => void openShot(target, { runId, caseId, name })}
                >
                  查看
                </Button>
              )}
            </Box>
            {error ? (
              <Text size="xs" tone="danger">
                {hideHome(error)}
              </Text>
            ) : null}
          </Stack>
        )
      })}
    </Stack>
  )
}
