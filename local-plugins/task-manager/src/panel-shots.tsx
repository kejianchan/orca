// 一条自动用例的截图清单。Image 只能显示插件包内文件，所以只列文件名。
import { Box, Button, Stack, Text, read } from 'orca'
import type { AcceptanceTarget } from './panel-acceptance-state'
import { hideHome } from './panel-format'
import { openShot, shotErrorsAtom, shotKey } from './panel-shots-state'

export function ShotList({
  target,
  runId,
  caseId,
  names
}: {
  target: AcceptanceTarget
  runId: string
  caseId: string
  names: string[]
}) {
  const errors = read(shotErrorsAtom)
  return (
    <Stack gap="xs">
      {names.map((name) => {
        const error = errors[shotKey(runId, caseId, name)]
        return (
          <Stack key={name} gap="none">
            <Box direction="row" gap="xs" wrap align="center">
              <Box grow minWidth={0}>
                <Text size="xs">{name}</Text>
              </Box>
              <Button
                size="xs"
                variant="ghost"
                onPress={() => void openShot(target, { runId, caseId, name })}
              >
                查看
              </Button>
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
