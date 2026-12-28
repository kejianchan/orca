import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import {
  boardAgentLabel,
  boardManualPreviousStatus,
  boardNodeTitle,
  type BoardNode
} from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardStatusLabel } from './orchestration-board-status'
import { formatBoardAgo, formatBoardDuration, parseBoardTime } from './orchestration-board-format'
import type { OrchestrationBoardSessionActions } from './use-orchestration-board-session-actions'
import type { OrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'
import { boardManualOffer } from './orchestration-board-manual'
import { buildBoardTimeline } from './orchestration-board-timeline'
import { BoardHookBlockTag } from './OrchestrationBoardHookBlockTag'
import { BoardDrawerHookBlock } from './OrchestrationBoardHookBlockSection'
import { BoardManualTag } from './OrchestrationBoardManualTag'
import { BoardItemClosureTag } from './OrchestrationBoardItemClosureTag'
import { BoardAcceptanceTag } from './OrchestrationBoardAcceptanceTag'
import { BoardManualPanel, DispatchManualButton } from './OrchestrationBoardManualControls'
import { boardStopReason } from './orchestration-board-stop-reason'
import { BoardDrawerItems, BoardDrawerWorkerStatus } from './OrchestrationBoardDrawerFacts'
import { OrchestrationBoardReplyPanel } from './OrchestrationBoardReplyPanel'
import { boardNodeOpenable } from './orchestration-board-open'
import { OrchestrationBoardHelperDecisions } from './OrchestrationBoardHelperDecisions'
import { BoardChangesTag } from './OrchestrationBoardChangesTag'

function Section({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  )
}

function Fact({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </>
  )
}

const FAILURE_CLASS =
  'rounded-md border border-destructive/40 bg-muted/40 px-2.5 py-2 text-xs break-words whitespace-pre-wrap text-destructive'

/** Everything about one conversation, with the view-only actions; closes with Esc or its button. */
export function OrchestrationBoardDrawer({
  node,
  parent,
  now,
  actions,
  manualActions,
  onSelect,
  onClose,
  onHookBlockCleared
}: {
  node: BoardNode
  parent: BoardNode | null
  now: number
  actions: OrchestrationBoardSessionActions
  manualActions: OrchestrationBoardManualActions
  onSelect: (id: string) => void
  onClose: () => void
  /** The person dismissed the hook block; the board re-reads at once. */
  onHookBlockCleared: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { session } = node
  const title = boardNodeTitle(node)
  const styles = node.status ? BOARD_STATUS_STYLE[node.status] : null
  const startedAt = parseBoardTime(session?.createdAt) ?? node.dispatchedAt
  const lastActivity = parseBoardTime(session?.updatedAt ?? session?.modifiedAt)
  const { manual } = node
  const failedBeforeMark =
    manual !== null && boardManualPreviousStatus(manual.previous) === 'failed'
  const failureText =
    node.failureReason ??
    (node.circuitBroken
      ? t(
          'orchestrationBoard.drawer.circuitBroken',
          'The circuit breaker tripped after repeated failures.'
        )
      : t('orchestrationBoard.drawer.noReason', 'No failure reason was recorded.'))
  const timeline = buildBoardTimeline(node, parent, t)

  return (
    <aside
      aria-label={title}
      className="scrollbar-sleek h-full w-[21rem] shrink-0 overflow-y-auto border-l border-border bg-background px-4 pt-3.5 pb-5"
    >
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-[15px] leading-snug font-semibold break-words">
          {title}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label={t('orchestrationBoard.drawer.close', 'Close details')}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
        {node.status && styles ? (
          <span className={cn('inline-flex items-center gap-1', styles.text)}>
            <span aria-hidden className={cn('size-1.5 rounded-full', styles.dot)} />
            {boardStatusLabel(node.status, t)}
            {node.acceptance ? <BoardAcceptanceTag acceptance={node.acceptance} /> : null}
            {manual ? <BoardManualTag manual={manual} /> : null}
            {node.itemClosure ? <BoardItemClosureTag closure={node.itemClosure} /> : null}
            {node.hookBlock ? <BoardHookBlockTag block={node.hookBlock} /> : null}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            {t('orchestrationBoard.rootLabel', 'Main session')}
            {node.hookBlock ? <BoardHookBlockTag block={node.hookBlock} /> : null}
          </span>
        )}
        <span className="rounded bg-muted px-1.5 py-px text-3xs font-semibold text-muted-foreground uppercase">
          {boardAgentLabel(node.agent)}
        </span>
        {session?.model ? <span className="text-muted-foreground">{session.model}</span> : null}
      </div>

      <OrchestrationBoardHelperDecisions
        node={node}
        now={now}
        actions={actions}
        manualActions={manualActions}
      />
      <BoardDrawerHookBlock node={node} onCleared={onHookBlockCleared} />
      <BoardDrawerWorkerStatus node={node} now={now} />
      <BoardDrawerItems node={node} />

      {node.pendingQuestion ? (
        <Section title={t('orchestrationBoard.drawer.question', 'Question waiting for a reply')}>
          <p className="rounded-md border border-agent-question/40 bg-muted/40 px-2.5 py-2 text-xs break-words whitespace-pre-wrap">
            {node.pendingQuestion}
          </p>
        </Section>
      ) : null}

      <OrchestrationBoardReplyPanel
        node={node}
        parent={parent}
        onOpenSession={actions.openSession}
      />

      {node.status === 'failed' ? (
        <Section title={t('orchestrationBoard.drawer.failure', 'Failure reason')}>
          <p className={FAILURE_CLASS}>{failureText}</p>
        </Section>
      ) : null}

      {node.status === 'stopped' ? (
        <Section title={t('orchestrationBoard.drawer.stopped', 'Stopped')}>
          <p className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs break-words whitespace-pre-wrap text-muted-foreground">
            {boardStopReason(node.failureReason) === 'abandoned'
              ? t(
                  'orchestrationBoard.drawer.abandonedBody',
                  'The main session abandoned this worker (worker-abandon). This is not a failure.'
                )
              : t(
                  'orchestrationBoard.drawer.stoppedBody',
                  'The main session stopped this worker (worker-stop). This is not a failure.'
                )}
          </p>
        </Section>
      ) : null}

      {failedBeforeMark ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-2xs font-semibold tracking-wider text-muted-foreground uppercase select-none hover:text-foreground">
            {t('orchestrationBoard.drawer.previousFailure', 'Original failure reason')}
          </summary>
          <p className={cn('mt-1.5', FAILURE_CLASS)}>{failureText}</p>
        </details>
      ) : null}

      <Section title={t('orchestrationBoard.drawer.workspace', 'Workspace')}>
        <dl className="grid grid-cols-[4.75rem_1fr] gap-x-2 gap-y-1 text-xs">
          <Fact label={t('orchestrationBoard.drawer.branch', 'Branch')}>
            <span className="font-mono">{session?.branch ?? '—'}</span>
          </Fact>
          <Fact label={t('orchestrationBoard.drawer.directory', 'Directory')}>
            <span className="font-mono">{session?.cwd ?? '—'}</span>
          </Fact>
          {node.dispatchId ? (
            <Fact label={t('orchestrationBoard.drawer.dispatchId', 'Dispatch ID')}>
              <span className="font-mono">{node.dispatchId}</span>
            </Fact>
          ) : null}
          {parent ? (
            <Fact label={t('orchestrationBoard.drawer.parent', 'Parent session')}>
              <button
                type="button"
                onClick={() => onSelect(parent.id)}
                className="cursor-pointer text-left underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {boardNodeTitle(parent)}
              </button>
            </Fact>
          ) : null}
        </dl>
      </Section>

      {session ? (
        <Section title={t('orchestrationBoard.drawer.usage', 'Usage and time')}>
          <dl className="grid grid-cols-[4.75rem_1fr] gap-x-2 gap-y-1 text-xs">
            <Fact label={t('orchestrationBoard.drawer.messages', 'Messages')}>
              {session.messageCount}
            </Fact>
            <Fact label={t('orchestrationBoard.drawer.tokens', 'Tokens')}>
              {uiNumberFormat({}).format(session.totalTokens)}
            </Fact>
            {startedAt ? (
              <Fact label={t('orchestrationBoard.drawer.started', 'Started')}>
                {formatBoardAgo(startedAt, now)}
              </Fact>
            ) : null}
            {lastActivity ? (
              <Fact label={t('orchestrationBoard.drawer.lastActivity', 'Last activity')}>
                {formatBoardAgo(lastActivity, now)}
              </Fact>
            ) : null}
            {startedAt && lastActivity ? (
              <Fact label={t('orchestrationBoard.drawer.duration', 'Duration')}>
                {formatBoardDuration(startedAt, lastActivity)}
              </Fact>
            ) : null}
          </dl>
        </Section>
      ) : null}

      {timeline.length > 0 ? (
        <Section title={t('orchestrationBoard.drawer.timeline.heading', 'Timeline')}>
          <ol className="relative space-y-2 border-l border-border pl-3.5">
            {timeline.map((entry) => (
              <li key={entry.key} className="relative text-xs">
                <span
                  aria-hidden
                  className={cn(
                    'absolute top-1.5 -left-[1.1rem] size-1.5 rounded-full',
                    entry.tone
                  )}
                />
                {entry.text}
                {entry.at ? (
                  <span className="block text-2xs text-muted-foreground">
                    {formatBoardAgo(entry.at, now)}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      {node.dispatches.length > 1 ? (
        <Section
          title={t('orchestrationBoard.drawer.dispatches', 'Dispatch history ({{count}})', {
            count: node.dispatches.length
          })}
        >
          <ol className="flex flex-col gap-1">
            {node.dispatches.toReversed().map((dispatch) => {
              const dispatchStyles = BOARD_STATUS_STYLE[dispatch.status]
              const busy = manualActions.busy.has(dispatch.dispatchId)
              return (
                <li
                  key={dispatch.dispatchId}
                  className="flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate font-mono">{dispatch.dispatchId}</span>
                  <span
                    className={cn('inline-flex shrink-0 items-center gap-1', dispatchStyles.text)}
                  >
                    <span aria-hidden className={cn('size-1.5 rounded-full', dispatchStyles.dot)} />
                    {boardStatusLabel(dispatch.status, t)}
                  </span>
                  {dispatch.acceptance ? (
                    <BoardAcceptanceTag acceptance={dispatch.acceptance} />
                  ) : null}
                  {dispatch.reviewDecision === 'changes' ? <BoardChangesTag /> : null}
                  {dispatch.manual ? <BoardManualTag manual={dispatch.manual} /> : null}
                  {dispatch.itemClosure ? (
                    <BoardItemClosureTag closure={dispatch.itemClosure} />
                  ) : null}
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {formatBoardAgo(dispatch.dispatchedAt, now)}
                  </span>
                  <DispatchManualButton
                    offer={boardManualOffer(dispatch, t)}
                    busy={busy}
                    onAct={(offer) => manualActions.act(dispatch.dispatchId, offer)}
                  />
                </li>
              )
            })}
          </ol>
        </Section>
      ) : null}

      {node.children.length > 0 ? (
        <Section
          title={t('orchestrationBoard.drawer.children', 'Sub-sessions ({{count}})', {
            count: node.children.length
          })}
        >
          <ul className="flex flex-col gap-1">
            {node.children.map((child) => {
              const childStyles = child.status ? BOARD_STATUS_STYLE[child.status] : null
              return (
                <li key={child.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(child.id)}
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-left text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1 truncate">{boardNodeTitle(child)}</span>
                    {child.status && childStyles ? (
                      <span
                        className={cn('inline-flex shrink-0 items-center gap-1', childStyles.text)}
                      >
                        <span
                          aria-hidden
                          className={cn('size-1.5 rounded-full', childStyles.dot)}
                        />
                        {boardStatusLabel(child.status, t)}
                      </span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        </Section>
      ) : null}

      {node.dispatchId ? (
        <BoardManualPanel dispatchId={node.dispatchId} facts={node} manualActions={manualActions} />
      ) : null}

      <div className="mt-5 flex flex-wrap gap-1.5">
        {boardNodeOpenable(node) ? (
          <Button type="button" size="xs" onClick={() => actions.openSession(node)}>
            {t('orchestrationBoard.drawer.openSession', 'Open session')}
          </Button>
        ) : null}
        {session ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!session.cwd}
              onClick={() => actions.openDirectory(session)}
            >
              {t('orchestrationBoard.drawer.openDirectory', 'Open branch directory')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={Boolean(session.structuredSession)}
              onClick={() => actions.copyResumeCommand(session)}
            >
              {t('orchestrationBoard.drawer.copyResume', 'Copy resume command')}
            </Button>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t(
              'orchestrationBoard.drawer.unavailable',
              'This session is no longer in Session History, so session actions are unavailable.'
            )}
          </p>
        )}
      </div>
    </aside>
  )
}
