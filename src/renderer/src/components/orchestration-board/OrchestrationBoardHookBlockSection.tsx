import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { whileBusy } from './orchestration-board-busy'
import type { BoardNode } from './orchestration-board-model'
import { hookBlockKindLabel, hookBlockNotifiedText } from './orchestration-board-hook-block'
import { formatBoardMarkedAt } from './orchestration-board-manual'

/** The drawer's details for a hook-blocked input, with the button that dismisses it. */
export function BoardDrawerHookBlock({
  node,
  onCleared
}: {
  node: BoardNode
  onCleared: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const block = node.hookBlock
  if (!block) {
    return null
  }
  const { source } = block
  const sourceRows: [string, string][] = []
  if (source?.dispatchId) {
    sourceRows.push([t('orchestrationBoard.hookBlock.dispatchId', 'Dispatch'), source.dispatchId])
  }
  if (source?.messageIds?.length) {
    sourceRows.push([
      t('orchestrationBoard.hookBlock.messageIds', 'Messages'),
      source.messageIds.join(', ')
    ])
  }
  if (source?.from?.length) {
    sourceRows.push([t('orchestrationBoard.hookBlock.from', 'From'), source.from.join(', ')])
  }
  if (source?.taskId) {
    sourceRows.push([t('orchestrationBoard.hookBlock.taskId', 'Task'), source.taskId])
  }

  const dismiss = async (): Promise<void> => {
    await whileBusy(setBusy, async () => {
      try {
        await window.api.aiVault.clearSessionHookBlock(node.id)
        onCleared()
      } catch (error) {
        console.warn('[orchestration-board] could not clear the hook block:', error)
      }
    })
  }

  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {t('orchestrationBoard.hookBlock.title', 'Input blocked')}
      </h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">{t('orchestrationBoard.hookBlock.type', 'Type')}</dt>
        <dd className="min-w-0 break-words">{hookBlockKindLabel(block, t)}</dd>
        {sourceRows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 font-mono break-all">{value}</dd>
          </div>
        ))}
        <dt className="text-muted-foreground">
          {t('orchestrationBoard.hookBlock.notice', 'Notice')}
        </dt>
        <dd className="min-w-0 break-words">{hookBlockNotifiedText(block, t)}</dd>
        <dt className="text-muted-foreground">{t('orchestrationBoard.hookBlock.time', 'Time')}</dt>
        <dd className="min-w-0">{formatBoardMarkedAt(block.latestAt)}</dd>
        <dt className="text-muted-foreground">
          {t('orchestrationBoard.hookBlock.count', 'Times')}
        </dt>
        <dd className="min-w-0">{block.count}</dd>
      </dl>
      <p className="mt-2 rounded-md border border-status-warning-border bg-status-warning-background px-2.5 py-2 text-xs break-words whitespace-pre-wrap text-status-warning-text">
        {block.reason}
      </p>
      <Button
        type="button"
        variant="outline"
        size="xs"
        className="mt-2"
        disabled={busy}
        onClick={() => void dismiss()}
      >
        {t('orchestrationBoard.hookBlock.dismiss', 'Mark as handled')}
      </Button>
    </section>
  )
}
