// 用例页整体结论下面的打回区：按钮、已打回、发不出去的原因。
import { Box, Button, Callout, Stack, Text, read } from 'orca'
import type { AcceptanceTarget } from './panel-acceptance-reads'
import { formatDateTime, hideHome } from './panel-format'
import { markStateAtom } from './panel-manual-state'
import {
  currentSendBack,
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

export function SendBack({
  target,
  ownerId,
  registration
}: {
  target: AcceptanceTarget
  ownerId: string
  registration: AcceptanceRef
}) {
  const sending = read(sendBackAtom)[ownerId]
  const unrecorded = read(unrecordedAtom)[ownerId]
  const marking = read(markStateAtom)[ownerId]?.busy
  const current = currentSendBack(target, ownerId, registration)
  const stale = sending?.stale && staleHolds(target, ownerId, sending.stale) ? sending.error : ''
  if (!current) {
    return stale ? <ErrorLine message={stale} /> : null
  }
  const { batch, to, state } = current
  const sent = unrecorded?.batch === batch ? unrecorded : undefined
  const shown = state && state.failed.length > 0 ? state : null
  const fresh = !sending?.stale && sending?.batch === batch && sending.seen === seenOf(state)
  const error = fresh ? sending.error : stale
  if (!shown && !sent && !error) {
    return null
  }
  const last = shown?.last
  const pending = shown?.pending ?? []
  const repeated = Boolean(sent) && pending.every((id) => sent?.caseIds.includes(id))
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
            {pending.length > 0 && !repeated ? (
              <Text size="xs">{`再点打回，会连同已发出的 ${sent.caseIds.join('、')} 一起发`}</Text>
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
            onPress={() => void sendBack({ target, ownerId, registration, to, state: shown })}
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
