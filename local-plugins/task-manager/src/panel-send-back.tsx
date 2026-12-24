// 用例页整体结论下面的打回区：按钮、已打回、发不出去的原因。
import { Box, Button, Callout, Stack, Text, read } from 'orca'
import type { AcceptanceTarget } from './panel-acceptance-reads'
import { formatDateTime, hideHome } from './panel-format'
import { markStateAtom } from './panel-manual-state'
import {
  currentSendBack,
  isRecorded,
  isRepeat,
  seenOf,
  sendBack,
  sendBackAtom,
  staleHolds,
  unrecordedAtom
} from './panel-send-back-state'
import type { AcceptanceRef } from './protocol'

function ErrorLine({ message }: { message: string }) {
  return (
    <Text size="xs" tone="danger">
      {hideHome(message)}
    </Text>
  )
}

/** 后台再收到请求时先补记录、不重发。 */
function retryHint(repeated: boolean, pending: string[], sent: Record<string, string>): string {
  if (repeated) {
    return '重新打开面板后再点一次可补上记录，不会重发（插件重启过则会重发）'
  }
  return pending.some((id) => Object.hasOwn(sent, id))
    ? '现在点打回只补记录、不重发；新的失败和改过的原因要再点一次才发出'
    : '现在点打回会先补记录，只发还没发过的'
}

export function SendBack({
  target,
  ownerId,
  viewerId,
  registration
}: {
  target: AcceptanceTarget
  ownerId: string
  viewerId: string | null
  registration: AcceptanceRef
}) {
  const sending = read(sendBackAtom)[ownerId]
  const unrecorded = read(unrecordedAtom)[ownerId]
  const marking = read(markStateAtom)[ownerId]?.busy
  const current = currentSendBack(target, ownerId, viewerId, registration)
  const stale = sending?.stale && staleHolds(target, ownerId, sending.stale) ? sending.error : ''
  if (!current) {
    return stale ? <ErrorLine message={stale} /> : null
  }
  const { batch, to, state } = current
  const sent =
    unrecorded?.batch === batch && !isRecorded(to.item, unrecorded) ? unrecorded : undefined
  const shown = state && state.failed.length > 0 ? state : null
  const fresh = !sending?.stale && sending?.batch === batch && sending.seen === seenOf(state)
  const error = fresh ? sending.error : stale
  if (!shown && !sent && !error) {
    return null
  }
  const last = shown?.last
  const pending = shown?.pending ?? []
  const repeated = sent !== undefined && isRepeat(ownerId, sent, pending)
  return (
    <Stack gap="xs">
      {last ? (
        <Text size="xs" muted>
          {`已打回 ${formatDateTime(last.at)}，发给 ${last.bot}：${last.caseIds.join('、')}`}
        </Text>
      ) : null}
      {sent ? (
        <Callout tone="danger" title="已发出，但没记录成功">
          <Stack gap="xs">
            <Text size="xs">{hideHome(sent.message)}</Text>
            {pending.length > 0 ? (
              <Text size="xs">{retryHint(repeated, pending, sent.reasons)}</Text>
            ) : null}
          </Stack>
        </Callout>
      ) : null}
      {shown && pending.length > 0 ? (
        <Box direction="row" gap="xs" wrap align="center">
          <Button
            size="xs"
            variant="outline"
            disabled={!to.bot || repeated || Boolean(sending?.busy) || Boolean(marking)}
            onPress={() =>
              void sendBack({ target, ownerId, viewerId, registration, to, state: shown })
            }
          >
            {last ? `打回新的失败（${pending.length} 条）` : `打回修复（${pending.length} 条失败）`}
          </Button>
          {to.bot ? null : (
            <Text size="xs" tone="warning">
              还没有负责人，请先指派
            </Text>
          )}
          {shown.unmarked > 0 ? (
            <Text size="xs" muted>
              {`还有 ${shown.unmarked} 条没标`}
            </Text>
          ) : null}
        </Box>
      ) : null}
      {error ? <ErrorLine message={error} /> : null}
    </Stack>
  )
}
