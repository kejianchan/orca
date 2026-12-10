import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { boardAgentLabel, boardNodeTitle, type BoardNode } from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardStatusLabel } from './orchestration-board-status'
import { formatBoardAgo, formatBoardDuration, parseBoardTime } from './orchestration-board-format'
import type { OrchestrationBoardSessionActions } from './use-orchestration-board-session-actions'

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

type TimelineEntry = { key: string; tone: string; text: string; at: number | null }

/** Everything about one conversation, with the view-only actions; closes with Esc or its button. */
export function OrchestrationBoardDrawer({
  node,
  parent,
  now,
  actions,
  onSelect,
  onClose
}: {
  node: BoardNode
  parent: BoardNode | null
  now: number
  actions: OrchestrationBoardSessionActions
  onSelect: (id: string) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { session } = node
  const title = boardNodeTitle(node)
  const styles = node.status ? BOARD_STATUS_STYLE[node.status] : null
  const startedAt = parseBoardTime(session?.createdAt) ?? node.dispatchedAt
  const lastActivity = parseBoardTime(session?.updatedAt ?? session?.modifiedAt)
  const timeline: TimelineEntry[] = []
  if (parent && node.dispatchedAt) {
    timeline.push({
      key: 'dispatched',
      tone: 'bg-muted-foreground/60',
      text: t('orchestrationBoard.drawer.timeline.dispatched', 'Dispatched by {{parent}}', {
        parent: boardNodeTitle(parent)
      }),
      at: node.dispatchedAt
    })
  }
  if (node.status === 'waiting') {
    timeline.push(
      node.pendingQuestion
        ? {
            key: 'question',
            tone: BOARD_STATUS_STYLE.waiting.dot,
            text: t('orchestrationBoard.drawer.timeline.question', 'Worker asked a question'),
            at: null
          }
        : {
            key: 'awaitingReply',
            tone: BOARD_STATUS_STYLE.waiting.dot,
            text: t(
              'orchestrationBoard.drawer.timeline.awaitingReply',
              'Finished its turn and waits for your reply'
            ),
            at: node.endedAt
          }
    )
  }
  if (node.status === 'review') {
    timeline.push({
      key: 'review',
      tone: BOARD_STATUS_STYLE.review.dot,
      text: t('orchestrationBoard.drawer.timeline.review', 'Finished and waits for your review'),
      at: node.endedAt
    })
  }
  if (node.status === 'completed') {
    timeline.push({
      key: 'done',
      tone: BOARD_STATUS_STYLE.completed.dot,
      text: t('orchestrationBoard.drawer.timeline.completed', 'Finished'),
      at: node.endedAt
    })
  }
  if (node.status === 'failed') {
    timeline.push({
      key: 'failed',
      tone: BOARD_STATUS_STYLE.failed.dot,
      text: t('orchestrationBoard.drawer.timeline.failed', 'Failed'),
      at: node.endedAt
    })
  }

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
          </span>
        ) : (
          <span className="text-muted-foreground">
            {t('orchestrationBoard.rootLabel', 'Main session')}
          </span>
        )}
        <span className="rounded bg-muted px-1.5 py-px text-3xs font-semibold text-muted-foreground uppercase">
          {boardAgentLabel(node.agent)}
        </span>
        {session?.model ? <span className="text-muted-foreground">{session.model}</span> : null}
      </div>

      {node.pendingQuestion ? (
        <Section title={t('orchestrationBoard.drawer.question', 'Question waiting for a reply')}>
          <p className="rounded-md border border-agent-question/40 bg-muted/40 px-2.5 py-2 text-xs break-words whitespace-pre-wrap">
            {node.pendingQuestion}
          </p>
        </Section>
      ) : null}

      {node.status === 'failed' ? (
        <Section title={t('orchestrationBoard.drawer.failure', 'Failure reason')}>
          <p className="rounded-md border border-destructive/40 bg-muted/40 px-2.5 py-2 text-xs break-words whitespace-pre-wrap text-destructive">
            {node.failureReason ??
              (node.circuitBroken
                ? t(
                    'orchestrationBoard.drawer.circuitBroken',
                    'The circuit breaker tripped after repeated failures.'
                  )
                : t('orchestrationBoard.drawer.noReason', 'No failure reason was recorded.'))}
          </p>
        </Section>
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
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {formatBoardAgo(dispatch.dispatchedAt, now)}
                  </span>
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

      <div className="mt-5 flex flex-wrap gap-1.5">
        {session ? (
          <>
            <Button type="button" size="xs" onClick={() => actions.openSession(session)}>
              {t('orchestrationBoard.drawer.openSession', 'Open session')}
            </Button>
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
