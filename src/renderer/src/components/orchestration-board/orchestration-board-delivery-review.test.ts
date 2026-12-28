import { describe, expect, it } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard, walkBoardNode, type BoardNode } from './orchestration-board-model'

const delivered = { status: 'completed' as const, awaiting: 'review' as const, endedAt: 10 }

function rel(
  dispatchId: string,
  parent: string,
  child: string,
  over: Partial<SessionRelationView>
): SessionRelationView {
  return {
    dispatchId,
    parent: { agent: 'claude', sessionId: parent },
    child: { agent: 'claude', sessionId: child },
    recordedAt: Number(dispatchId.at(-1)),
    ...over
  }
}

/** A delivery whose follow-up failed, so nothing took it over. */
const failedFollowUp = (first: Partial<SessionRelationView> = {}): SessionRelationView[] => [
  rel('a1', 'main', 'A', {
    live: delivered,
    followUpDispatchId: 'a2',
    stillWaiting: true,
    ...first
  }),
  rel('a2', 'main', 'A', { live: { status: 'failed', failureReason: 'broke', endedAt: 20 } })
]

function board(relations: SessionRelationView[]) {
  const [root] = buildOrchestrationBoard(relations, [], 100)
  const nodes = new Map<string, BoardNode>()
  walkBoardNode(root.node, (node) => nodes.set(node.id, node))
  return { root, node: (id: string) => nodes.get(id)! }
}

describe('a delivery still waiting after its follow-up', () => {
  it('keeps waiting when the follow-up failed, and its card counts once', () => {
    const { root, node } = board(failedFollowUp())
    expect(node('A').dispatches.map((dispatch) => dispatch.status)).toEqual(['review', 'failed'])
    expect(node('A').openReview).toBe('a1')
    expect(root.attention).toBe(1)
  })

  it('reads handed on without the flag, as before', () => {
    const { node } = board(failedFollowUp({ stillWaiting: undefined }))
    expect(node('A').dispatches[0].status).toBe('handed_on')
    expect(node('A').openReview).toBeNull()
  })

  it('leaves how sub-sessions settle with their parent unchanged', () => {
    const sub = rel('c3', 'A', 'C', { live: { ...delivered, endedAt: 5 } })
    const flagged = board([...failedFollowUp(), sub])
    const plain = board([...failedFollowUp({ stillWaiting: undefined }), sub])
    expect(flagged.node('C').status).toBe(plain.node('C').status)
    expect(flagged.node('C').status).toBe('reported')
  })

  it('keeps the helpers’ decisions of a delivery whose follow-up failed', () => {
    const decisions = [{ dispatchId: 'c3', title: 'Audit', body: 'Which?', at: 5 }]
    const { node } = board(failedFollowUp({ helperDecisions: decisions }))
    expect(node('A').helperDecisions).toEqual(decisions)
    expect(node('A').pendingHelperCount).toBe(1)
  })
})
