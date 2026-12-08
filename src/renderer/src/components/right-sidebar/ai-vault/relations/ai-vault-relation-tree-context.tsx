import { createContext, useContext } from 'react'
import { ChevronRight, CornerDownRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { RelationRowInfo } from './session-relation-tree'

const INDENT_PX = 18

export type AiVaultRelationTree = {
  rows: ReadonlyMap<string, RelationRowInfo>
  onToggle: (sessionId: string) => void
}

/** Set only while the relation tree shows; list mode and the dialog never provide it. */
export const AiVaultRelationTreeContext = createContext<AiVaultRelationTree | null>(null)

/** The tree's view of one session row, or null outside tree mode. */
export function useRelationRowInfo(sessionId: string | undefined): RelationRowInfo | null {
  const tree = useContext(AiVaultRelationTreeContext)
  return (sessionId && tree?.rows.get(sessionId)) || null
}

export function relationRowIndentStyle(info: RelationRowInfo): { paddingLeft: number } {
  return { paddingLeft: (info.depth + 1) * INDENT_PX }
}

/** Expand toggle in the row's indent gutter, plus the "child of" note for a row whose parent is not shown. */
export function RelationRowAdornment({
  sessionId,
  info
}: {
  sessionId: string
  info: RelationRowInfo
}): React.JSX.Element {
  const t = useTranslate()
  const tree = useContext(AiVaultRelationTreeContext)
  return (
    <>
      {info.parentLabel ? (
        <div className="flex items-center gap-1 px-3 pt-1 text-[11px] text-muted-foreground">
          <CornerDownRight className="size-3 shrink-0" />
          <span className="min-w-0 truncate">
            {t('relationTree.childOf', 'Child of {{name}}', { name: info.parentLabel })}
          </span>
        </div>
      ) : null}
      {info.childCount > 0 ? (
        <button
          type="button"
          className="absolute z-10 flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          style={{ left: info.depth * INDENT_PX, top: info.parentLabel ? 28 : 12 }}
          aria-expanded={info.expanded}
          aria-label={
            info.expanded
              ? t('relationTree.collapse', 'Collapse child sessions')
              : t('relationTree.expand', 'Expand child sessions')
          }
          onClick={() => tree?.onToggle(sessionId)}
        >
          <ChevronRight
            className={cn('size-3 transition-transform', info.expanded && 'rotate-90')}
          />
        </button>
      ) : null}
    </>
  )
}
