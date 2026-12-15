import { randomUUID } from 'node:crypto'
import type {
  BoardDispatchBlockedEvent,
  BoardDispatchRecord
} from '../../shared/session-relations/board-dispatch'
import type {
  ReviewDispatchSegment,
  ReviewDispatchTarget
} from '../../shared/session-relations/review-checklist-board'
import {
  blockedMailRecord,
  resendMailInput,
  type BlockedMail,
  type ResendMailInput
} from './board-dispatch-mail'
import type { BoardDispatchLedger } from './board-dispatch-ledger'
import type { BoardHookBlockStore } from './board-hook-block-store'
import { HOOK_BLOCK_MERGE_WINDOW_MS } from './board-hook-block-store'

/** A block this soon after a dispatch to the same chat is taken for it. */
const MATCH_WINDOW_MS = 10 * 60_000
/** When the blocked text reads as the dispatched text, the block may come this late. */
const TEXT_MATCH_WINDOW_MS = 60 * 60_000
const PENDING_LIMIT = 50

/** A blocked input that no dispatch claimed yet; a dispatch still waiting for its chat id may claim it later. */
export type BlockedCandidate = {
  sessionId: string
  at: number
  reason: string
  /** What the hook refused, when it could be read. */
  promptText: string | null
}

export type BoardDispatchReconcilerDeps = {
  ledger: BoardDispatchLedger
  store: BoardHookBlockStore
  /** A resolver from a chat to its /clear root; made anew per use because the lineage changes. */
  makeRootOf: () => (sessionId: string) => string
  botIdOf: (sessionId: string) => string | null
  /** The bot's name, for the banner of a blocked message; the id stands in when unknown. */
  botNameOf?: (sessionId: string) => string | null
  /** Files a message in the orchestration database and wakes its recipient; the new id, or null when it could not. */
  sendMail?: (mail: ResendMailInput) => string | null
  onBlocked: (event: BoardDispatchBlockedEvent) => void
  now?: () => number
}

export type { BlockedMail }

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()

function sameText(sent: string, refused: string | null): boolean {
  const a = squash(sent)
  const b = refused ? squash(refused) : ''
  return a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a))
}

function targetName(target: ReviewDispatchTarget): string {
  return target.kind === 'bot' ? target.botName : target.agent
}

/** Matches hook blocks to the dispatches the board sent, in either order of arrival. */
export class BoardDispatchReconciler {
  private pending: BlockedCandidate[] = []
  private readonly now: () => number

  constructor(private readonly deps: BoardDispatchReconcilerDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Writes the dispatch down before it goes out. */
  async register(args: {
    target: ReviewDispatchTarget
    subject: string
    text: string
    segments: ReviewDispatchSegment[]
    sessionId: string | null
  }): Promise<BoardDispatchRecord> {
    await this.deps.ledger.ready
    const record: BoardDispatchRecord = {
      id: `bd_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      at: this.now(),
      ...args,
      status: 'sent'
    }
    this.deps.ledger.add(record)
    return record
  }

  /** Files the chat that took the dispatch, then lets a block that came first claim it. */
  async attachSession(id: string, sessionId: string | null): Promise<void> {
    if (!sessionId || !this.deps.ledger.update(id, { sessionId })) {
      return
    }
    const rootOf = this.deps.makeRootOf()
    const horizon = this.now() - TEXT_MATCH_WINDOW_MS
    this.pending = this.pending.filter((candidate) => candidate.at >= horizon)
    for (const candidate of this.pending.toReversed()) {
      const hit = this.pick(candidate, rootOf)
      if (hit?.id === id) {
        this.pending = this.pending.filter((entry) => entry !== candidate)
        await this.confirm(hit, candidate)
        return
      }
    }
  }

  /** Claims a blocked input for the dispatch it refused; false when no dispatch fits. */
  async matchBlock(candidate: BlockedCandidate): Promise<boolean> {
    await Promise.all([this.deps.ledger.ready, this.deps.store.ready])
    const rootOf = this.deps.makeRootOf()
    const root = rootOf(candidate.sessionId)
    const again = this.deps.ledger
      .list()
      .find(
        (record) =>
          record.status === 'blocked' &&
          record.blockedSessionId !== undefined &&
          rootOf(record.blockedSessionId) === root &&
          candidate.at >= (record.blockedAt ?? 0) &&
          candidate.at - (record.blockedAt ?? 0) <= HOOK_BLOCK_MERGE_WINDOW_MS
      )
    if (again) {
      this.deps.store.merge(candidate.sessionId, candidate.reason, candidate.at, {
        inputKind: 'board-dispatch',
        source: { boardDispatchId: again.id }
      })
      return true
    }
    const hit = this.pick(candidate, rootOf)
    if (!hit) {
      this.pending.push(candidate)
      this.pending.splice(0, Math.max(0, this.pending.length - PENDING_LIMIT))
      return false
    }
    await this.confirm(hit, candidate)
    return true
  }

  /** Records each blocked message as its own banner; false when the chat's bot is unknown. */
  async recordBlockedMail(args: {
    sessionId: string
    at: number
    reason: string
    messages: readonly BlockedMail[]
  }): Promise<boolean> {
    await this.deps.ledger.ready
    const botId = this.deps.botIdOf(args.sessionId)
    if (!botId || args.messages.length === 0) {
      return false
    }
    const target: ReviewDispatchTarget = {
      kind: 'bot',
      botId,
      botName: this.deps.botNameOf?.(args.sessionId) ?? botId,
      chat: 'home'
    }
    for (const message of args.messages) {
      const known = this.deps.ledger
        .list()
        .some((record) => record.status === 'blocked' && record.mail?.messageId === message.id)
      if (known) {
        continue
      }
      const record = blockedMailRecord(
        `bd_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        message,
        {
          at: this.now(),
          blockedAt: args.at,
          reason: args.reason,
          sessionId: args.sessionId,
          target
        }
      )
      this.deps.ledger.add(record)
      this.deps.onBlocked({
        id: record.id,
        targetName: target.botName,
        subject: record.subject,
        reason: args.reason,
        from: message.from,
        messageId: message.id
      })
    }
    return true
  }

  /** Sends a blocked message again as the owner left it; the new message's id, or null when it could not go. */
  resendMail(id: string, subject: string, body: string): string | null {
    const mail = this.deps.ledger.get(id)?.mail
    if (!mail) {
      return null
    }
    return this.deps.sendMail?.(resendMailInput(mail, subject, body)) ?? null
  }

  list(): BoardDispatchRecord[] {
    return this.deps.ledger.list()
  }

  /** A dispatch whose send failed never reached anyone, so no block can belong to it. */
  abandon(id: string): void {
    this.deps.ledger.update(id, { status: 'dismissed' })
  }

  /** The owner closes a blocked dispatch's banner without sending it again. */
  async dismiss(id: string): Promise<boolean> {
    await this.deps.ledger.ready
    const record = this.deps.ledger.get(id)
    if (!record || record.status !== 'blocked') {
      return false
    }
    this.deps.ledger.update(id, { status: 'dismissed' })
    await this.clearMark(record)
    return true
  }

  /** Notes that a blocked dispatch went out again as `newId`. */
  async markResent(id: string, newId: string): Promise<void> {
    const record = this.deps.ledger.get(id)
    if (record && this.deps.ledger.update(id, { status: 'resent', resentAs: newId })) {
      await this.clearMark(record)
    }
  }

  get(id: string): BoardDispatchRecord | undefined {
    return this.deps.ledger.get(id)
  }

  private async clearMark(record: BoardDispatchRecord): Promise<void> {
    await this.deps.store.ready
    const sessionId = record.blockedSessionId
    const shown = this.deps.store
      .active()
      .some(
        (entry) =>
          entry.sessionId === sessionId &&
          (entry.source?.boardDispatchId === record.id ||
            (record.mail !== undefined &&
              !!entry.source?.messageIds?.includes(record.mail.messageId)))
      )
    if (sessionId && shown) {
      this.deps.store.clear(sessionId, this.now())
    }
  }

  private pick(
    candidate: BlockedCandidate,
    rootOf: (sessionId: string) => string
  ): BoardDispatchRecord | null {
    const root = rootOf(candidate.sessionId)
    const botId = this.deps.botIdOf(candidate.sessionId)
    const fits = this.deps.ledger
      .list()
      .filter(
        (record) =>
          record.status === 'sent' &&
          candidate.at >= record.at &&
          ((record.sessionId !== null && rootOf(record.sessionId) === root) ||
            (record.target.kind === 'bot' &&
              record.target.chat === 'home' &&
              botId !== null &&
              record.target.botId === botId))
      )
      .toReversed()
    return (
      fits.find(
        (record) =>
          candidate.at - record.at <= TEXT_MATCH_WINDOW_MS &&
          sameText(record.text, candidate.promptText)
      ) ??
      fits.find((record) => candidate.at - record.at <= MATCH_WINDOW_MS) ??
      null
    )
  }

  private async confirm(record: BoardDispatchRecord, candidate: BlockedCandidate): Promise<void> {
    this.deps.ledger.update(record.id, {
      status: 'blocked',
      blockedAt: candidate.at,
      blockReason: candidate.reason,
      blockedSessionId: candidate.sessionId
    })
    this.deps.store.add(candidate.sessionId, {
      count: 1,
      firstAt: candidate.at,
      latestAt: candidate.at,
      inputKind: 'board-dispatch',
      source: { boardDispatchId: record.id },
      reason: candidate.reason,
      notified: null,
      suppressed: 'board-banner'
    })
    this.deps.onBlocked({
      id: record.id,
      targetName: targetName(record.target),
      subject: record.subject,
      reason: candidate.reason
    })
  }
}

let shared: BoardDispatchReconciler | null = null

/** Set while the hook block escalation runs; the board's dispatches and the blocks it hears meet here. */
export function setBoardDispatchReconciler(next: BoardDispatchReconciler | null): void {
  shared = next
}

export function getBoardDispatchReconciler(): BoardDispatchReconciler | null {
  return shared
}
