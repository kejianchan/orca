import { CircleCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { walkBoardNode, type BoardNode } from './orchestration-board-model'
import { formatBoardAgo } from './orchestration-board-format'
import { boardNodeOpenable } from './orchestration-board-open'
import type { OrchestrationBoardSessionActions } from './use-orchestration-board-session-actions'
import type { OrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'

function helperNode(node: BoardNode, dispatchId: string): BoardNode | null {
  let found: BoardNode | null = null
  walkBoardNode(node, (visited) => {
    if (visited.dispatches.some((dispatch) => dispatch.dispatchId === dispatchId)) {
      found = visited
    }
  })
  return found
}

/** The drawer's list of what the helpers under this session still ask the owner to decide. */
export function OrchestrationBoardHelperDecisions({
  node,
  now,
  actions,
  manualActions
}: {
  node: BoardNode
  now: number
  actions: OrchestrationBoardSessionActions
  manualActions: OrchestrationBoardManualActions
}): React.JSX.Element | null {
  const t = useTranslate()
  if (node.helperDecisions.length === 0) {
    return null
  }
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {t('orchestrationBoard.helperDecisions.title', 'Sub-session decisions ({{count}})', {
          count: node.helperDecisions.length
        })}
      </h3>
      <ul className="flex flex-col gap-2">
        {node.helperDecisions.map((item) => {
          const helper = helperNode(node, item.dispatchId)
          return (
            <li
              key={item.dispatchId}
              className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs"
            >
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 font-semibold break-words">{item.title}</span>
                <span className="shrink-0 text-2xs text-muted-foreground">
                  {formatBoardAgo(item.at, now)}
                </span>
              </div>
              <p className="mt-1 max-h-40 overflow-y-auto break-words whitespace-pre-wrap scrollbar-sleek">
                {item.body}
              </p>
              <p className="mt-1 truncate font-mono text-2xs text-muted-foreground">
                {item.dispatchId}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {helper && boardNodeOpenable(helper) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => actions.openSession(helper)}
                  >
                    {t('orchestrationBoard.drawer.openSession', 'Open session')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={manualActions.busy.has(item.dispatchId)}
                  onClick={() => manualActions.setAccepted(item.dispatchId, true)}
                >
                  <CircleCheck aria-hidden />
                  {t('orchestrationBoard.accept.answered', 'Mark as answered')}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      {node.pendingHelperCount > 0 ? (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          {t(
            'orchestrationBoard.helperDecisions.note',
            'These sub-sessions wait for a reply that the parent session did not handle before delivering. Answer in the chat with your bot; this list clears once the answer is recorded.'
          )}
        </p>
      ) : null}
    </section>
  )
}
