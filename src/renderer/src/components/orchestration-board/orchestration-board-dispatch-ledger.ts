// The window's copy of the board's dispatch ledger: which review dispatches a hook blocked, and which one the
// edit-and-resend dialog is open for. Shared by the app-root banner, the dialog and the checklist rows.
import { useEffect, useSyncExternalStore } from 'react'
import type { BoardDispatchRecord } from '../../../../shared/session-relations/board-dispatch'

const NONE: readonly BoardDispatchRecord[] = []

let records: readonly BoardDispatchRecord[] = NONE
let loaded = false
let resendId: string | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reads the ledger again; a failed read keeps what the window already has. */
export async function refreshBoardDispatches(): Promise<readonly BoardDispatchRecord[]> {
  try {
    records = await window.api.aiVault.listBoardDispatches()
    loaded = true
    emit()
  } catch (error) {
    console.warn('[orchestration-board] could not read board dispatches:', error)
  }
  return records
}

/** The ledger, oldest first; the first reader loads it when nothing else has. */
export function useBoardDispatchRecords(): readonly BoardDispatchRecord[] {
  useEffect(() => {
    if (!loaded) {
      void refreshBoardDispatches()
    }
  }, [])
  return useSyncExternalStore(subscribe, () => records)
}

export function openBoardDispatchResend(id: string): void {
  resendId = id
  emit()
}

export function closeBoardDispatchResend(): void {
  resendId = null
  emit()
}

export function useBoardDispatchResendId(): string | null {
  return useSyncExternalStore(subscribe, () => resendId)
}

/** The target's name as the owner knows it: the bot, or the agent a worker runs. */
export function boardDispatchTargetName(record: BoardDispatchRecord): string {
  return record.target.kind === 'bot' ? record.target.botName : record.target.agent
}

export function boardBlockedToastId(id: string): string {
  return `board-dispatch-blocked:${id}`
}
