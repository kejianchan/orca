// The Project explorer's view state per bot: which folders are open and which row to show next.
// Why a standalone store: the panel unmounts with every tab switch, and a Project row on Home asks it
// to open at a folder before it is mounted.
import { create } from 'zustand'

export type BotProjectExplorerReveal = { path: string; requestId: number }

type BotProjectExplorerState = {
  expandedByBot: Record<string, readonly string[]>
  selectedByBot: Record<string, string | null>
  revealByBot: Record<string, BotProjectExplorerReveal | null>
  /** Opens `paths` the first time this bot's explorer is shown. */
  initExpanded: (botId: string, paths: readonly string[]) => void
  toggle: (botId: string, path: string) => void
  /** Opens every folder in `chain` and selects its last one. */
  expandChain: (botId: string, chain: readonly string[]) => void
  select: (botId: string, path: string | null) => void
  requestReveal: (botId: string, path: string) => void
  clearReveal: (botId: string, requestId: number) => void
}

let nextRequestId = 1

export const useBotProjectExplorerStore = create<BotProjectExplorerState>((set) => ({
  expandedByBot: {},
  selectedByBot: {},
  revealByBot: {},
  initExpanded: (botId, paths) =>
    set((state) =>
      state.expandedByBot[botId]
        ? state
        : { expandedByBot: { ...state.expandedByBot, [botId]: [...paths] } }
    ),
  toggle: (botId, path) =>
    set((state) => {
      const current = state.expandedByBot[botId] ?? []
      const next = current.includes(path)
        ? current.filter((entry) => entry !== path)
        : [...current, path]
      return { expandedByBot: { ...state.expandedByBot, [botId]: next } }
    }),
  expandChain: (botId, chain) =>
    set((state) => {
      const current = state.expandedByBot[botId] ?? []
      const missing = chain.filter((path) => !current.includes(path))
      return {
        expandedByBot:
          missing.length > 0
            ? { ...state.expandedByBot, [botId]: [...current, ...missing] }
            : state.expandedByBot,
        selectedByBot: { ...state.selectedByBot, [botId]: chain.at(-1) ?? null }
      }
    }),
  select: (botId, path) =>
    set((state) => ({ selectedByBot: { ...state.selectedByBot, [botId]: path } })),
  requestReveal: (botId, path) =>
    set((state) => ({
      revealByBot: { ...state.revealByBot, [botId]: { path, requestId: nextRequestId++ } }
    })),
  clearReveal: (botId, requestId) =>
    set((state) =>
      state.revealByBot[botId]?.requestId === requestId
        ? { revealByBot: { ...state.revealByBot, [botId]: null } }
        : state
    )
}))
