// 通知与打回定会话要用的派发记录。
import { join } from 'node:path'
import { withKnownFollowUps, type Relation } from '../domain/dispatch-view'
import { CACHE_FILE, readCache, readRelations } from './dispatch-reader'

/**
 * 定会话用的派发记录：续派关系与「派发」页一样用缓存补齐。读不出来时 routing 为 null，
 * 消息里的派发编号按没有处理。
 */
export async function readRouting(
  dataDir: string
): Promise<{ relations: Relation[]; routing: Relation[] | null }> {
  const relations = await readRelations().catch(() => null)
  const cache = await readCache(join(dataDir, CACHE_FILE))
  return {
    relations: relations ?? [],
    routing: relations && withKnownFollowUps(relations, cache)
  }
}
