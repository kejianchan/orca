// 方案确认的启用时间：<数据目录>/plan-review.json。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sinceOf } from '../../bin/task-plan-review.mjs'

const fileIn = (dataDir: string): string => join(dataDir, 'plan-review.json')

/** 读不出来返回 null。 */
export async function readReviewSince(dataDir: string): Promise<string | null> {
  try {
    return sinceOf(JSON.parse(await readFile(fileIn(dataDir), 'utf8')))
  } catch {
    return null
  }
}

const recording = new Map<string, Promise<string>>()

/** 已有且读得出来就不改；否则记下现在。同时来的几个请求共用一次，拿到同一个值。 */
export function ensureReviewSince(dataDir: string): Promise<string> {
  let pending = recording.get(dataDir)
  if (!pending) {
    pending = recordSince(dataDir).finally(() => recording.delete(dataDir))
    recording.set(dataDir, pending)
  }
  return pending
}

async function recordSince(dataDir: string): Promise<string> {
  const found = await readReviewSince(dataDir)
  if (found) {
    return found
  }
  const since = new Date().toISOString()
  await mkdir(dataDir, { recursive: true })
  const tmp = `${fileIn(dataDir)}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify({ schemaVersion: 1, since })}\n`, 'utf8')
  await rename(tmp, fileIn(dataDir))
  return since
}
