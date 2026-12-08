import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type {
  SessionRelation,
  SessionRelationEnd
} from '../../../../../../shared/session-relations/session-relation-types'

type TreeSession = Pick<AiVaultSession, 'id' | 'sessionId' | 'title'>

export type RelationTreeNode<S extends TreeSession> = {
  session: S
  children: RelationTreeNode<S>[]
  /** The recorded parent when it is not in the tree, so the row can say whose child it is. */
  missingParent: { end: SessionRelationEnd; title: string | null } | null
}

export type RelationRowInfo = {
  depth: number
  childCount: number
  expanded: boolean
  parentLabel: string | null
}

/** Earliest record wins when a child somehow has several parents. */
function parentByChild(relations: readonly SessionRelation[]): Map<string, SessionRelationEnd> {
  const parents = new Map<string, SessionRelationEnd>()
  const ordered = [...relations].sort((a, b) => a.recordedAt - b.recordedAt)
  for (const relation of ordered) {
    if (!parents.has(relation.child.sessionId)) {
      parents.set(relation.child.sessionId, relation.parent)
    }
  }
  return parents
}

/** True when following parents from `start` returns to it. */
function entersCycle(start: string, parents: ReadonlyMap<string, SessionRelationEnd>): boolean {
  const seen = new Set<string>()
  let current = parents.get(start)?.sessionId
  while (current !== undefined && !seen.has(current)) {
    if (current === start) {
      return true
    }
    seen.add(current)
    current = parents.get(current)?.sessionId
  }
  return false
}

/**
 * Builds main→child trees over the recorded sessions of `visible` (in list order). With `includeAncestors`, parents found in
 * `pool` join the tree even when `visible` dropped them, so a search hit keeps its place. A child
 * whose parent is not in the tree becomes a root that names it; a cycle is cut at its first member.
 */
export function buildRelationForest<S extends TreeSession>(
  visible: readonly S[],
  pool: readonly S[],
  relations: readonly SessionRelation[],
  { includeAncestors }: { includeAncestors: boolean }
): RelationTreeNode<S>[] {
  const parents = parentByChild(relations)
  // Only sessions a record names belong in the tree; the rest stay in the list view.
  const recorded = new Set<string>()
  for (const relation of relations) {
    recorded.add(relation.parent.sessionId)
    recorded.add(relation.child.sessionId)
  }
  const poolBySessionId = new Map<string, S>()
  for (const session of [...pool, ...visible]) {
    poolBySessionId.set(session.sessionId, session)
  }
  const included = new Map<string, S>()
  const rank = new Map<string, number>()
  visible.forEach((session, index) => {
    if (recorded.has(session.sessionId)) {
      included.set(session.sessionId, session)
      rank.set(session.sessionId, index)
    }
  })
  if (includeAncestors) {
    visible.forEach((session, index) => {
      if (!recorded.has(session.sessionId)) {
        return
      }
      const seen = new Set([session.sessionId])
      let parentId = parents.get(session.sessionId)?.sessionId
      while (parentId !== undefined && !seen.has(parentId)) {
        seen.add(parentId)
        const parent = poolBySessionId.get(parentId)
        if (!parent) {
          break
        }
        included.set(parentId, parent)
        rank.set(parentId, Math.min(rank.get(parentId) ?? index, index))
        parentId = parents.get(parentId)?.sessionId
      }
    })
  }

  const nodes = new Map<string, RelationTreeNode<S>>()
  for (const [sessionId, session] of included) {
    nodes.set(sessionId, { session, children: [], missingParent: null })
  }
  const roots: RelationTreeNode<S>[] = []
  for (const [sessionId, node] of nodes) {
    const parent = parents.get(sessionId)
    const parentNode = parent ? nodes.get(parent.sessionId) : undefined
    if (parent && parentNode && parentNode !== node && !entersCycle(sessionId, parents)) {
      parentNode.children.push(node)
      continue
    }
    if (parent && !parentNode) {
      node.missingParent = {
        end: parent,
        title: poolBySessionId.get(parent.sessionId)?.title ?? null
      }
    }
    roots.push(node)
  }
  const byRank = (a: RelationTreeNode<S>, b: RelationTreeNode<S>): number =>
    (rank.get(a.session.sessionId) ?? 0) - (rank.get(b.session.sessionId) ?? 0)
  for (const node of nodes.values()) {
    node.children.sort(byRank)
  }
  return roots.sort(byRank)
}

/** Visible rows in tree order; a collapsed node hides its subtree unless `expandAll`. */
export function flattenRelationForest<S extends TreeSession>(
  forest: readonly RelationTreeNode<S>[],
  collapsed: ReadonlySet<string>,
  expandAll: boolean
): { sessions: S[]; info: Map<string, RelationRowInfo> } {
  const sessions: S[] = []
  const info = new Map<string, RelationRowInfo>()
  const visit = (node: RelationTreeNode<S>, depth: number): void => {
    const expanded = expandAll || !collapsed.has(node.session.id)
    const missing = node.missingParent
    info.set(node.session.id, {
      depth,
      childCount: node.children.length,
      expanded,
      parentLabel: missing ? (missing.title ?? missing.end.sessionId) : null
    })
    sessions.push(node.session)
    if (expanded) {
      for (const child of node.children) {
        visit(child, depth + 1)
      }
    }
  }
  for (const root of forest) {
    visit(root, 0)
  }
  return { sessions, info }
}

export type RelationTreeEmptyState = 'no-records' | 'no-match'

/** Why the tree has no rows; null while there is something to show or no history to judge by. */
export function relationTreeEmptyState({
  relationCount,
  rowCount,
  historyCount
}: {
  relationCount: number
  rowCount: number
  historyCount: number
}): RelationTreeEmptyState | null {
  if (rowCount > 0 || historyCount === 0) {
    return null
  }
  return relationCount === 0 ? 'no-records' : 'no-match'
}

/** Every session the tree holds, collapsed or not. */
export function countRelationForest<S extends TreeSession>(
  forest: readonly RelationTreeNode<S>[]
): number {
  return forest.reduce((sum, node) => sum + 1 + countRelationForest(node.children), 0)
}
