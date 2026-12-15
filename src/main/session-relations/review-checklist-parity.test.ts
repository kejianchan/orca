// The reviewer's own script (`render-checklist.mjs`) is what Orca's numbering and rendering replace; while it still
// exists on this machine, both must agree on a real checklist.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  parseReviewChecklist,
  reviewEntryFingerprint
} from '../../shared/session-relations/review-checklist'
import { assignReviewIds } from '../../shared/session-relations/review-checklist-ids'
import {
  renderReviewChecklist,
  reviewChecklistProse
} from '../../shared/session-relations/review-checklist-render'
import { ReviewChecklistDb } from './review-checklist-db'
import { importReviewFiles } from './review-checklist-submit'

const SCRIPT = join(
  homedir(),
  '.orca',
  'bots',
  'bot-3',
  'skills',
  'review-checklist',
  'render-checklist.mjs'
)
const CHECKLIST_NAME = 'dev_unified_query-TODO.md'
const CHECKLIST = join(homedir(), '.orca', 'bots', 'bot-3', 'reviews', '2026-12-15', CHECKLIST_NAME)
const available = existsSync(SCRIPT) && existsSync(CHECKLIST)

type ScriptEntry = {
  id: string
  mark: 'open' | 'fixed' | 'wontfix'
  tag: string
  group: 'severe' | 'advice' | 'smell'
  subgroup: string | null
  title: string
  location: string | null
  body: string
  fingerprint: string
  repos: string[]
}
type Script = {
  readChecklist: (text: string) => {
    front: Record<string, string>
    title: string
    aliases: Record<string, string>
    commits: Record<string, string>
    entries: ScriptEntry[]
    notes: string[]
  }
  assignIds: (
    entries: (Omit<ScriptEntry, 'id'> & { id: string | null; status: null })[],
    previous: ScriptEntry[],
    highest: number
  ) => { id: string; previous: ScriptEntry | null }[]
  renderChecklist: (doc: Record<string, unknown>) => string
  checkRepos: (
    entries: { repos: string[]; title: string }[],
    commits: Record<string, string>
  ) => void
}

async function loadScript(): Promise<Script> {
  const script: Script = await import(/* @vite-ignore */ pathToFileURL(SCRIPT).href)
  return script
}

describe.skipIf(!available)("parity with the reviewer's render-checklist script", () => {
  const text = available ? readFileSync(CHECKLIST, 'utf8') : ''

  it('reads and imports the 64 entries the way the script reads them', async () => {
    const script = await loadScript()
    const read = script.readChecklist(text)
    expect(read.entries).toHaveLength(64)

    const parsed = parseReviewChecklist(text, CHECKLIST)
    expect(
      parsed.entries.map((e) => [
        e.id,
        e.fingerprint,
        e.mark,
        e.group,
        e.title,
        e.location,
        e.tag,
        e.subgroup,
        e.body
      ])
    ).toEqual(
      read.entries.map((e) => [
        e.id,
        e.fingerprint,
        e.mark,
        e.group,
        e.title,
        e.location,
        e.tag,
        e.subgroup,
        e.body
      ])
    )

    const db = ReviewChecklistDb.open(':memory:')
    const [outcome] = importReviewFiles(
      db,
      [
        {
          text,
          sourcePath: `~/.orca/bots/bot-3/reviews/2026-12-15/${CHECKLIST_NAME}`,
          workspaceKey: null,
          reviewer: { botId: null, botName: '严谨哥', sessionId: null }
        }
      ],
      { dryRun: false, now: 0 }
    )
    expect(outcome.status).toBe('imported')
    const stored = db.entries(db.revisions(parsed.workspace ?? '')[0].id)
    const pick = (e: {
      id: string | null
      fingerprint: string
      mark: string
      group: string
      title: string
      location: string | null
    }) => [e.id, e.fingerprint, e.mark, e.group, e.title, e.location]
    expect(stored.map(pick)).toEqual(read.entries.map(pick))
  })

  it('renders the same document byte for byte', async () => {
    const script = await loadScript()
    const read = script.readChecklist(text)
    const parsed = parseReviewChecklist(text, CHECKLIST)
    const doc = {
      workspace: read.front.workspace,
      workspaceName: read.front.workspaceName,
      reviewedAt: read.front.reviewedAt,
      commits: read.commits,
      aliases: read.aliases,
      item: null,
      title: read.title,
      summary: reviewChecklistProse(text).summary,
      notes: read.notes,
      entries: read.entries
    }
    expect(
      renderReviewChecklist({
        ...doc,
        reviewerName: '严谨哥',
        entries: parsed.entries.map((e) => ({
          ...e,
          id: e.id ?? '',
          carried: false
        }))
      })
    ).toBe(script.renderChecklist(doc))
  })

  it('numbers a re-review of those entries the same way', async () => {
    const script = await loadScript()
    const previous = script.readChecklist(text).entries
    const reworded = previous
      .filter((_, index) => index % 7 !== 3)
      .map((entry, index) => {
        const title = index % 5 === 0 ? `${entry.title} (reworded)` : entry.title
        const location =
          index % 4 === 0 && entry.location
            ? entry.location.replace(/:(\d+)/, ':9$1')
            : entry.location
        return {
          ...entry,
          id: null,
          title,
          location,
          status: null,
          fingerprint: reviewEntryFingerprint(title, location, entry.body)
        }
      })
    const fresh = [
      ...reworded,
      { ...previous[0], id: null, title: 'A new finding', fingerprint: 'new-1', status: null }
    ]
    const highest = 64
    const mine = assignReviewIds(fresh, previous, highest)
    const theirs = script.assignIds(fresh, previous, highest)
    expect(Number(mine.at(-1)?.id.slice(2))).toBeGreaterThan(highest)
    expect(mine.filter((e) => e.previous).length).toBeGreaterThan(40)
    expect(mine.map((e) => [e.id, e.previous?.id ?? null])).toEqual(
      theirs.map((e) => [e.id, e.previous?.id ?? null])
    )
  })

  it('writes the repository mark the same way and reads it back', async () => {
    const script = await loadScript()
    const marked = text.replace('{R-0001} ', '{R-0001} {repo: erp-framework, erp} ')
    const read = script.readChecklist(marked)
    const parsed = parseReviewChecklist(marked, CHECKLIST)
    expect(read.entries[0].repos).toEqual(['erp-framework', 'erp'])
    expect(parsed.entries[0].repos).toEqual(['erp-framework', 'erp'])
    expect(parsed.entries[0].fingerprint).toBe(read.entries[0].fingerprint)
    expect(read.entries[0].fingerprint).toBe(script.readChecklist(text).entries[0].fingerprint)
    const doc = (entries: ScriptEntry[]) => ({
      workspace: read.front.workspace,
      workspaceName: read.front.workspaceName,
      reviewedAt: read.front.reviewedAt,
      commits: read.commits,
      aliases: read.aliases,
      item: null,
      title: read.title,
      summary: [],
      notes: [],
      entries
    })
    const theirs = script.renderChecklist(doc(read.entries))
    expect(theirs).toContain('{R-0001} {repo: erp-framework, erp} ')
    expect(
      renderReviewChecklist({
        ...doc(read.entries),
        reviewerName: '严谨哥',
        entries: parsed.entries.map((e) => ({ ...e, id: e.id ?? '', carried: false }))
      })
    ).toBe(theirs)
  })

  it('refuses a missing or foreign repository and lists every entry, as the board does', async () => {
    const script = await loadScript()
    const commits = { erp: 'c1', 'erp-html': 'c2' }
    expect(() =>
      script.checkRepos(
        [
          { title: '没写', repos: [] },
          { title: '写错', repos: ['erp-fw'] },
          { title: '合法', repos: ['erp'] }
        ],
        commits
      )
    ).toThrow(
      /共 2 条[\s\S]*entries\[0\]「没写」：缺少 repos[\s\S]*「erp-fw」[\s\S]*允许的仓库：erp、erp-html/
    )
    expect(() => script.checkRepos([{ title: 't', repos: ['erp'] }], {})).toThrow(/commits 是空的/)
    expect(() => script.checkRepos([{ title: 't', repos: ['erp'] }], commits)).not.toThrow()
  })
})
