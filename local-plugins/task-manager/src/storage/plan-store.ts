// 方案存档 <数据目录>/plans/<子任务 id>.md 的读取与删除；写入在 bin/task-data.mjs。
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** 面板 Markdown 组件上限 65536，留余量。 */
const CONTENT_MAX = 60_000
const PLAN_ID = /^[A-Za-z0-9_-]{1,100}$/

/** id 来自数据文件，可能被外部改过：不能当文件名时返回 null。 */
function planPath(dataDir: string, subId: string): string | null {
  return PLAN_ID.test(subId) ? join(dataDir, 'plans', `${subId}.md`) : null
}

/** 存档读不到返回 null。 */
export async function readPlan(
  dataDir: string,
  subId: string
): Promise<{ content: string; truncated: boolean } | null> {
  const path = planPath(dataDir, subId)
  if (!path) {
    return null
  }
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return null
  }
  const truncated = text.length > CONTENT_MAX
  // 不在代理对中间截断。
  const content = truncated ? text.slice(0, CONTENT_MAX).replace(/[\ud800-\udbff]$/, '') : text
  return { content, truncated }
}

/** 删不掉只写日志：任务数据已经改完，残留文件无害。 */
export async function removePlans(
  dataDir: string,
  subIds: readonly string[],
  log: (message: string) => void
): Promise<void> {
  for (const subId of subIds) {
    const path = planPath(dataDir, subId)
    if (path) {
      await rm(path, { force: true }).catch((error: unknown) =>
        log(`删除方案存档失败：${String(error)}`)
      )
    }
  }
}
