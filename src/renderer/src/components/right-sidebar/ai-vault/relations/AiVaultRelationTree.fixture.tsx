import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { AiVaultRelationEmptyNotice } from './AiVaultRelationEmptyNotice'
import { AiVaultRelationViewToggle } from './AiVaultRelationViewToggle'
import {
  AiVaultRelationTreeContext,
  RelationRowAdornment,
  relationRowIndentStyle
} from './ai-vault-relation-tree-context'
import { buildRelationForest, flattenRelationForest } from './session-relation-tree'

const sessions = [
  { id: 'r1', sessionId: 'coord', title: 'Plan the release' },
  { id: 'r2', sessionId: 'w1', title: 'Write migration' },
  { id: 'r3', sessionId: 'w2', title: 'Review worker' },
  { id: 'r4', sessionId: 'w3', title: 'Check lint' },
  { id: 'r5', sessionId: 'solo', title: 'Unrelated session' },
  { id: 'r6', sessionId: 'orphan', title: 'Child with hidden parent' }
]
const relation = (parent: string, child: string) => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'claude', sessionId: child },
  dispatchId: child,
  recordedAt: 1
})
const forest = buildRelationForest(
  sessions,
  sessions,
  [
    relation('coord', 'w1'),
    relation('coord', 'w2'),
    relation('w2', 'w3'),
    relation('gone', 'orphan')
  ],
  { includeAncestors: false }
)
const flat = flattenRelationForest(forest, new Set(), false)

export const tree = defineFixture({
  width: 320,
  render: () => (
    <AiVaultRelationTreeContext value={{ rows: flat.info, onToggle: () => {} }}>
      <div className="space-y-2 bg-sidebar p-2">
        <AiVaultRelationViewToggle mode="tree" onModeChange={() => {}} />
        {flat.sessions.map((session) => {
          const info = flat.info.get(session.id)!
          return (
            <div
              key={session.id}
              className="relative border-b border-sidebar-border py-3 text-sm"
              style={relationRowIndentStyle(info)}
            >
              <RelationRowAdornment sessionId={session.id} info={info} />
              {session.title}
            </div>
          )
        })}
      </div>
    </AiVaultRelationTreeContext>
  )
})

export const emptyNoRecords = defineFixture({
  width: 320,
  render: () => (
    <div className="flex h-60 flex-col bg-sidebar">
      <AiVaultRelationEmptyNotice state="no-records" />
    </div>
  )
})

export const emptyNoMatch = defineFixture({
  width: 320,
  render: () => (
    <div className="flex h-60 flex-col bg-sidebar">
      <AiVaultRelationEmptyNotice state="no-match" />
    </div>
  )
})
