import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelation } from '../../../../../../shared/session-relations/session-relation-types'
import type { AiVaultSessionListGroup } from '../session-list/ai-vault-session-filters'
import { useTranslate } from '@/i18n/use-translate'
import {
  aiVaultResultCountLabel,
  aiVaultSessionCountLabel
} from '../session-list/AiVaultSessionListBar'
import { AiVaultRelationViewToggle, type AiVaultRelationMode } from './AiVaultRelationViewToggle'
import type { AiVaultRelationTree } from './ai-vault-relation-tree-context'
import {
  readAiVaultRelationMode,
  writeAiVaultRelationMode
} from './ai-vault-relation-mode-persistence'
import { AiVaultRelationEmptyNotice } from './AiVaultRelationEmptyNotice'
import {
  buildRelationForest,
  countRelationForest,
  flattenRelationForest,
  relationTreeEmptyState
} from './session-relation-tree'

const NO_RELATIONS: readonly SessionRelation[] = []

/** Reads the permanent records only while the tree shows, and again when the history reloads. */
function useSessionRelations(active: boolean, history: readonly AiVaultSession[]) {
  const [relations, setRelations] = useState<readonly SessionRelation[] | null>(null)
  useEffect(() => {
    if (!active) {
      return
    }
    let cancelled = false
    window.api.aiVault
      .listSessionRelations()
      .then((result) => {
        if (!cancelled) {
          setRelations(result.relations)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [active, history])
  return relations
}

/** The panel's List / Relation tree choice: the switch node, and, in tree mode, the rows and their tree context. */
export function useAiVaultRelationView(
  available: boolean,
  {
    sessions,
    history,
    query
  }: { sessions: readonly AiVaultSession[]; history: readonly AiVaultSession[]; query: string }
): {
  toggle: React.ReactNode
  groups: AiVaultSessionListGroup[] | null
  tree: AiVaultRelationTree | null
  /** Stands in for the list when the tree has nothing to show. */
  emptyNotice: React.ReactNode
  /** The count bar's text in tree mode: every session the tree holds; null in list mode. */
  countLabel: string | null
} {
  const t = useTranslate()
  const [mode, setMode] = useState<AiVaultRelationMode>(readAiVaultRelationMode)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const changeMode = useCallback((next: AiVaultRelationMode) => {
    setMode(next)
    writeAiVaultRelationMode(next)
  }, [])
  const active = available && mode === 'tree'
  const loadedRelations = useSessionRelations(active, history)
  const relations = loadedRelations ?? NO_RELATIONS
  const searching = query.trim() !== ''
  const flat = useMemo(() => {
    if (!active) {
      return null
    }
    const forest = buildRelationForest(sessions, history, relations, {
      includeAncestors: searching
    })
    return {
      ...flattenRelationForest(forest, collapsed, searching),
      count: countRelationForest(forest)
    }
  }, [active, sessions, history, relations, searching, collapsed])
  const onToggle = useCallback(
    (sessionId: string) =>
      setCollapsed((previous) => {
        const next = new Set(previous)
        if (!next.delete(sessionId)) {
          next.add(sessionId)
        }
        return next
      }),
    []
  )
  const tree = useMemo(() => (flat ? { rows: flat.info, onToggle } : null), [flat, onToggle])
  const groups = useMemo(
    () => (flat ? [{ key: 'relation-tree', label: null, sessions: flat.sessions }] : null),
    [flat]
  )
  const emptyState =
    flat && loadedRelations
      ? relationTreeEmptyState({
          relationCount: relations.length,
          rowCount: flat.sessions.length,
          historyCount: history.length
        })
      : null
  return {
    toggle: available ? <AiVaultRelationViewToggle mode={mode} onModeChange={changeMode} /> : null,
    groups,
    tree,
    countLabel: flat
      ? searching
        ? aiVaultResultCountLabel(flat.count, t)
        : aiVaultSessionCountLabel(flat.count, flat.count, t)
      : null,
    emptyNotice: emptyState ? <AiVaultRelationEmptyNotice state={emptyState} /> : null
  }
}
