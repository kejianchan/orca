// The header of a review checklist: the front matter the reviewer's skill script writes (a small YAML subset), and
// the path aliases and commits an older hand-written header states in prose.
import type { ReviewPathAlias } from './review-checklist'

/** `uq/` 表示 `erp-framework/…/`, as the older header line writes it. */
export function aliasesFromHeaderLine(line: string): ReviewPathAlias[] {
  const out: ReviewPathAlias[] = []
  for (const match of line.matchAll(/`([^`]+\/)`\s*(?:表示|=|指|->|→)\s*`([^`]+)`/g)) {
    out.push({ alias: match[1], expansion: match[2] })
  }
  return out
}

export type FrontMatter = {
  fields: Record<string, string>
  nested: Record<string, Record<string, string>>
  bodyStart: number
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function inlineMap(value: string): Record<string, string> | null {
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null
  }
  const out: Record<string, string> = {}
  for (const part of trimmed.slice(1, -1).split(',')) {
    const at = part.indexOf(':')
    if (at > 0) {
      out[unquote(part.slice(0, at))] = unquote(part.slice(at + 1))
    }
  }
  return out
}

/** The small YAML subset the skill script writes: `key: value`, and one level of nested `key:` maps. */
export function readFrontMatter(lines: readonly string[]): FrontMatter | null {
  if (lines[0]?.trim() !== '---') {
    return null
  }
  const fields: Record<string, string> = {}
  const nested: Record<string, Record<string, string>> = {}
  let current: string | null = null
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim() === '---') {
      return { fields, nested, bodyStart: index + 1 }
    }
    if (!line.trim() || line.trim().startsWith('#')) {
      continue
    }
    const indented = /^\s+/.test(line)
    const at = line.indexOf(':')
    if (at <= 0) {
      continue
    }
    const key = unquote(line.slice(0, at))
    const value = line.slice(at + 1)
    if (indented && current) {
      nested[current] ??= {}
      nested[current][key] = unquote(value)
      continue
    }
    current = null
    const map = inlineMap(value)
    if (map) {
      nested[key] = map
    } else if (value.trim() === '') {
      current = key
    } else {
      fields[key] = unquote(value)
    }
  }
  return null
}

/** `abc1234` in `到 \`34c23ebf\`` lines of the older header: repo → commit. */
export function commitsFromHeader(lines: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of lines) {
    const match = /^\s*-\s*([\w.-]+)[：:].*?`([0-9a-f]{7,40})`/.exec(line)
    if (match) {
      out[match[1]] = match[2]
    }
  }
  return out
}
