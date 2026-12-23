// 解析执行中的 progress.tap 与结束后的 JUnit 报告。纯函数。

export type ReportedTest = { name: string; passed: boolean; reason: string }

const UNESCAPED: Record<string, string> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v'
}

/** 反转义测试名；未转义的 # 起是 SKIP / TODO 之类指令。 */
function readDescription(raw: string): { name: string; directive: string } {
  let name = ''
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      i += 1
      name += UNESCAPED[raw[i]] ?? raw[i]
    } else if (raw[i] === '#') {
      return { name: name.trim(), directive: raw.slice(i + 1).trim() }
    } else {
      name += raw[i]
    }
  }
  return { name: name.trim(), directive: '' }
}

/** not ok 后 YAML 块里的 error 字段。 */
function errorAfter(lines: readonly string[], start: number): string {
  if (lines[start]?.trim() !== '---') {
    return ''
  }
  for (let i = start + 1; i < lines.length && lines[i].trim() !== '...'; i += 1) {
    const match = /^ {2}error: (.*)$/.exec(lines[i])
    if (!match) {
      continue
    }
    if (!/^[|>]-?$/.test(match[1])) {
      return match[1].replace(/^(['"])(.*)\1$/, '$2')
    }
    const block: string[] = []
    for (let j = i + 1; j < lines.length && /^( {4}|$)/.test(lines[j]); j += 1) {
      block.push(lines[j].slice(4))
    }
    return block.join('\n').trim()
  }
  return ''
}

/** 只认顶层且写完整的 ok / not ok 行；跳过与待办不算结果。 */
export function parseTap(tap: string): ReportedTest[] {
  const lines = tap.split('\n')
  // 最后一段没有换行结尾 = 还没写完。
  lines.pop()
  const tests: ReportedTest[] = []
  lines.forEach((line, index) => {
    const match = /^(not )?ok \d+ - (.*?)\r?$/.exec(line)
    if (!match) {
      return
    }
    const { name, directive } = readDescription(match[2])
    if (/^(skip|todo)/i.test(directive)) {
      return
    }
    const passed = !match[1]
    tests.push({ name, passed, reason: passed ? '' : errorAfter(lines, index + 1) })
  })
  return tests
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

function unescapeXml(value: string): string {
  return value.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (whole, entity: string) => {
    const key = entity.toLowerCase()
    if (!key.startsWith('#')) {
      return ENTITIES[key]
    }
    const code = key.startsWith('#x')
      ? Number.parseInt(key.slice(2), 16)
      : Number.parseInt(key.slice(1), 10)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

function attribute(attributes: string, name: string): string {
  const match = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`).exec(attributes)
  return match ? unescapeXml(match[1] ?? match[2]) : ''
}

// 属性值里可能出现 >，按引号整体跳过（与 Runner 的解析一致）。
const ATTRIBUTES = `((?:[^>"']|"[^"]*"|'[^']*')*?)`
const TESTCASE = new RegExp(`<testcase\\b${ATTRIBUTES}(\\/>|>([\\s\\S]*?)<\\/testcase>)`, 'g')
const FAILURE = new RegExp(`<(failure|error)\\b${ATTRIBUTES}(\\/>|>([\\s\\S]*?)<\\/\\1>)`)

/** 失败的用例：classname#name、name 与失败信息。 */
export function parseJUnitFailures(xml: string): { key: string; name: string; reason: string }[] {
  const failures: { key: string; name: string; reason: string }[] = []
  for (const [, attributes, , body = ''] of xml.matchAll(TESTCASE)) {
    const failure = FAILURE.exec(body)
    if (!failure) {
      continue
    }
    const name = attribute(attributes, 'name')
    failures.push({
      key: `${attribute(attributes, 'classname')}#${name}`,
      name,
      reason: attribute(failure[2], 'message') || unescapeXml(failure[4] ?? '').trim()
    })
  }
  return failures
}
