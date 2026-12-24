// 截图文件名与用例编号的对应。纯函数。
export const SHOT_MAX_BYTES = 8 * 1024 * 1024
export const SHOTS_PER_CASE = 20

const EXTENSION = /\.(png|jpe?g|webp)$/i
const ONLY_EXTENSION = /^\.(png|jpe?g|webp)$/i
const BY_NAME = new Intl.Collator('en', { numeric: true })

/** 编号后面必须直接是扩展名或 -，所以 T03 不会认到 T030.png。 */
export function isShotOf(caseId: string, name: string): boolean {
  if (caseId === '' || !name.startsWith(caseId) || !EXTENSION.test(name)) {
    return false
  }
  const rest = name.slice(caseId.length)
  return rest.startsWith('-') || ONLY_EXTENSION.test(rest)
}

/**
 * 用例编号 → 截图文件名（按名称排序，数字按大小）；没有截图的编号不出现。
 * 同时匹配多个编号的文件只归给最长的那个。
 */
export function groupShots(
  caseIds: readonly string[],
  names: readonly string[]
): Record<string, string[]> {
  const sorted = [...names].sort(BY_NAME.compare)
  const owners = new Map(
    sorted.map((name) => [
      name,
      caseIds
        .filter((id) => isShotOf(id, name))
        .reduce((longest, id) => (id.length > longest.length ? id : longest), '')
    ])
  )
  return Object.fromEntries(
    caseIds.flatMap((id) => {
      const own = sorted.filter((name) => owners.get(name) === id).slice(0, SHOTS_PER_CASE)
      return own.length > 0 ? [[id, own]] : []
    })
  )
}
