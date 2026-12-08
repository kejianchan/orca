import { describe, expect, it } from 'vitest'
import type { SessionRelation } from '../../../../../../shared/session-relations/session-relation-types'
import {
  buildRelationForest,
  flattenRelationForest,
  countRelationForest,
  relationTreeEmptyState,
  type RelationTreeNode
} from './session-relation-tree'

type S = { id: string; sessionId: string; title: string }
const s = (id: string): S => ({ id: `row-${id}`, sessionId: id, title: `T${id}` })
const rel = (parent: string, child: string, at = 1): SessionRelation => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'claude', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: at
})
const shape = (nodes: readonly RelationTreeNode<S>[]): unknown[] =>
  nodes.map((node) =>
    node.children.length
      ? { [node.session.sessionId]: shape(node.children) }
      : node.session.sessionId
  )

describe('buildRelationForest', () => {
  const all = ['a', 'b', 'c', 'd', 'x'].map(s)

  it('nests multiple levels and leaves out sessions no record names', () => {
    const forest = buildRelationForest(all, all, [rel('a', 'b'), rel('b', 'c'), rel('a', 'd')], {
      includeAncestors: false
    })
    expect(shape(forest)).toEqual([{ a: [{ b: ['c'] }, 'd'] }])
  })

  it('shows a child whose parent is not in the results as a root naming that parent', () => {
    const visible = [s('c'), s('x')]
    const forest = buildRelationForest(visible, visible, [rel('p', 'c')], {
      includeAncestors: false
    })
    expect(shape(forest)).toEqual(['c'])
    expect(forest[0].missingParent).toEqual({ end: rel('p', 'c').parent, title: null })
    expect(flattenRelationForest(forest, new Set(), false).info.get('row-c')?.parentLabel).toBe('p')
  })

  it('keeps a parent whose children were all filtered out', () => {
    const visible = [s('a'), s('x')]
    const forest = buildRelationForest(visible, visible, [rel('a', 'b')], {
      includeAncestors: false
    })
    expect(shape(forest)).toEqual(['a'])
  })

  it('cuts a cycle instead of looping', () => {
    const two = [s('a'), s('b')]
    const forest = buildRelationForest(two, two, [rel('a', 'b'), rel('b', 'a')], {
      includeAncestors: false
    })
    expect(forest.map((node) => node.session.sessionId).sort()).toEqual(['a', 'b'])
  })

  it('keeps ancestors of a match only when asked', () => {
    const match = [s('c')]
    const relations = [rel('a', 'b'), rel('b', 'c')]
    expect(shape(buildRelationForest(match, all, relations, { includeAncestors: true }))).toEqual([
      { a: [{ b: ['c'] }] }
    ])
    expect(shape(buildRelationForest(match, all, relations, { includeAncestors: false }))).toEqual([
      'c'
    ])
  })
})

describe('relationTreeEmptyState', () => {
  it('tells no records from no match, and stays quiet with rows or no history', () => {
    const state = (relationCount: number, rowCount: number, historyCount: number) =>
      relationTreeEmptyState({ relationCount, rowCount, historyCount })
    expect(state(0, 0, 5)).toBe('no-records')
    expect(state(2, 0, 5)).toBe('no-match')
    expect(state(2, 1, 5)).toBeNull()
    expect(state(0, 0, 0)).toBeNull()
  })
})

describe('flattenRelationForest', () => {
  it('hides a collapsed subtree unless everything is expanded', () => {
    const rows = ['a', 'b'].map(s)
    const forest = buildRelationForest(rows, rows, [rel('a', 'b')], { includeAncestors: false })
    expect(flattenRelationForest(forest, new Set(['row-a']), false).sessions).toHaveLength(1)
    expect(flattenRelationForest(forest, new Set(['row-a']), true).sessions).toHaveLength(2)
  })
})

describe('countRelationForest', () => {
  it('counts every session in the tree, ancestors pulled in by a match included, collapsed or not', () => {
    const all = ['a', 'b', 'c', 'x'].map(s)
    const relations = [rel('a', 'b'), rel('b', 'c')]
    expect(
      countRelationForest(buildRelationForest(all, all, relations, { includeAncestors: false }))
    ).toBe(3)
    expect(
      countRelationForest(buildRelationForest([s('c')], all, relations, { includeAncestors: true }))
    ).toBe(3)
    expect(
      countRelationForest(
        buildRelationForest([s('c')], all, relations, { includeAncestors: false })
      )
    ).toBe(1)
  })
})
