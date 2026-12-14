// The Orchestration Board's own workspace statuses. They are independent of Orca's workspace board status
// (`workspaceStatus` / `ui.workspaceStatuses`): the board records them in its own file and never reads or writes Orca's.

export const BOARD_WORKSPACE_STATUS_IDS = [
  'in-progress',
  'awaiting-acceptance',
  'pending-release',
  'released'
] as const

export type BoardWorkspaceStatusId = (typeof BOARD_WORKSPACE_STATUS_IDS)[number]

/** What a workspace with no record shows. */
export const DEFAULT_BOARD_WORKSPACE_STATUS: BoardWorkspaceStatusId = 'in-progress'

/** One workspace's recorded board status. */
export type BoardWorkspaceStatusRecord = {
  status: BoardWorkspaceStatusId
  updatedAt: number
  /** `board`: a person picked it on the board; `dispatch`: a new dispatch reopened the workspace. */
  source: 'board' | 'dispatch'
}

/** Recorded statuses keyed by workspace id in the relation-record form (`repoId::path` or `folder:<id>`). */
export type BoardWorkspaceStatusMap = Record<string, BoardWorkspaceStatusRecord>

export function isBoardWorkspaceStatusId(value: unknown): value is BoardWorkspaceStatusId {
  return (
    typeof value === 'string' && (BOARD_WORKSPACE_STATUS_IDS as readonly string[]).includes(value)
  )
}

/** Statuses a new dispatch moves back to in progress; "pending release" is the user's and stays. */
const REOPENED_BY_DISPATCH: ReadonlySet<BoardWorkspaceStatusId> = new Set([
  'awaiting-acceptance',
  'released'
])

/** The board status a workspace takes when new work is dispatched into it; null keeps its current status. */
export function boardWorkspaceStatusAfterDispatch(
  current: BoardWorkspaceStatusId | null | undefined
): BoardWorkspaceStatusId | null {
  return current && REOPENED_BY_DISPATCH.has(current) ? 'in-progress' : null
}

/** The status a workspace shows: its record, else the default. */
export function effectiveBoardWorkspaceStatus(
  record: BoardWorkspaceStatusRecord | null | undefined
): BoardWorkspaceStatusId {
  return record?.status ?? DEFAULT_BOARD_WORKSPACE_STATUS
}

// Why a local table, not the locale files: the board's statuses live entirely in fork-owned code.
const LABELS: Record<BoardWorkspaceStatusId, { zh: string; en: string }> = {
  'in-progress': { zh: '进行中', en: 'In progress' },
  'awaiting-acceptance': { zh: '待验收', en: 'Awaiting acceptance' },
  'pending-release': { zh: '待发布', en: 'Ready to release' },
  released: { zh: '已发布', en: 'Released' }
}

/** Chinese for any `zh` UI language, English for every other. */
export function boardWorkspaceStatusLabel(
  status: BoardWorkspaceStatusId,
  language: string | null | undefined
): string {
  const labels = LABELS[status]
  return language?.toLowerCase().startsWith('zh') ? labels.zh : labels.en
}

/** "Workspace status" hint text in the same two languages. */
export function boardWorkspaceStatusHint(
  label: string,
  language: string | null | undefined
): string {
  return language?.toLowerCase().startsWith('zh')
    ? `编排看板工作区状态：${label}（点击修改）`
    : `Board workspace status: ${label} (click to change)`
}
