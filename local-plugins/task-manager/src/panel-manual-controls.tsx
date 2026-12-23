// 人工用例的标记操作：通过 / 失败、失败原因输入。只在用例页出现。
import { Box, Button, Stack, Text, Textarea, read } from 'orca'
import type { AcceptanceTarget } from './panel-acceptance-state'
import { hideHome } from './panel-format'
import { failDraftAtom, markCase, markStateAtom, setFailDraft } from './panel-manual-state'
import type { AcceptanceManualMark, AcceptanceRef } from './protocol'

const REASON_MAX = 500

export function ManualControls({
  target,
  registration,
  caseId,
  mark
}: {
  target: AcceptanceTarget
  registration: AcceptanceRef
  caseId: string
  mark: AcceptanceManualMark | undefined
}) {
  const owner = target.subId ?? target.taskId
  const key = `${owner}:${caseId}`
  const draft = read(failDraftAtom)[key]
  const state = read(markStateAtom)[owner]
  const busy = state?.busy === true
  const error = state?.caseId === caseId && !state.stale ? state.error : ''
  return (
    <Stack gap="xs">
      {draft === undefined ? (
        <Box direction="row" gap="xs" wrap>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onPress={() => void markCase(target, registration, { caseId, status: 'passed' })}
          >
            通过
          </Button>
          <Button
            size="xs"
            variant="outline"
            tone="danger"
            disabled={busy}
            onPress={() => setFailDraft(key, mark?.status === 'failed' ? mark.reason : '')}
          >
            失败
          </Button>
        </Box>
      ) : (
        <>
          <Textarea
            label={`${caseId} 失败原因（选填）`}
            rows={2}
            maxLength={REASON_MAX}
            value={draft}
            onChange={(value) => setFailDraft(key, value)}
          />
          <Box direction="row" gap="xs" wrap>
            <Button
              size="xs"
              tone="danger"
              disabled={busy}
              onPress={() =>
                void markCase(target, registration, { caseId, status: 'failed', reason: draft })
              }
            >
              确认失败
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onPress={() => setFailDraft(key, undefined)}
            >
              取消
            </Button>
          </Box>
        </>
      )}
      {error ? (
        <Text size="xs" tone="danger">
          {hideHome(error)}
        </Text>
      ) : null}
    </Stack>
  )
}
