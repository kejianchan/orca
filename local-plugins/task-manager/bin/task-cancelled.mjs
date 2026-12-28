// status <编号> cancelled 之后列出还在跑的会话。只查询，不停任何会话。
// 归属规则与 src/domain/dispatch-view.ts 的 classifyDispatches 一致。
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { DISPATCH_ID, relationsPath } from './task-data.mjs'

const ORCA_TIMEOUT_MS = 10_000
const ENDED_STATES = ['succeeded', 'failed', 'circuit_broken', 'stopped', 'cancelled']

const chatsOf = (item) => (item.assignHistory ?? []).map((r) => r.chatId).filter(Boolean)

/** sub 为 null = 整条任务（含全部子任务和任务自己对话派出的）。 */
function ownedBy(task, sub, relations) {
  const before = new Map(relations.map((r) => [r.followUpDispatchId, r]))
  const subs = sub ? [sub] : (task.subtasks ?? [])
  const chats = new Set([...(sub ? [] : chatsOf(task)), ...subs.flatMap(chatsOf)])
  const ids = new Set(subs.flatMap((s) => s.dispatches))
  const owns = (r, seen) => {
    if (ids.has(r.dispatchId) || chats.has(r.parentOrcaSessionId)) {
      return true
    }
    const previous = before.get(r.dispatchId)
    if (!previous || seen.has(previous.dispatchId)) {
      return false
    }
    return owns(previous, seen.add(previous.dispatchId))
  }
  return relations.filter((r) => owns(r, new Set([r.dispatchId])))
}

/** 失败返回 null：查不到不能挡住取消。 */
function orca(env, args) {
  return new Promise((done) => {
    execFile('orca', args, { env, timeout: ORCA_TIMEOUT_MS }, (error, stdout) => {
      try {
        const answer = JSON.parse(stdout)
        done(error || answer.ok === false ? null : (answer.result ?? null))
      } catch {
        done(null)
      }
    })
  })
}

async function describe(env, id, runs) {
  const worker = await orca(env, ['orchestration', 'worker-show', '--dispatch', id, '--json'])
  if (!worker) {
    return `${id}（状态没查到）`
  }
  if (ENDED_STATES.includes(worker.state)) {
    return null
  }
  if (worker.runId && !runs.has(worker.runId)) {
    const args = ['orchestration', 'task-list', '--run', worker.runId, '--full', '--json']
    runs.set(worker.runId, (await orca(env, args))?.tasks ?? [])
  }
  const row = runs.get(worker.runId)?.find((t) => t.id === worker.taskId)
  const title = String(row?.task_title || row?.display_name || '').replace(
    /[\p{C}\p{Zl}\p{Zp}]/gu,
    ' '
  )
  return title ? `${id} ${title}` : id
}

export async function cancelledLines(task, sub, env) {
  const path = relationsPath(env)
  if (!path) {
    return []
  }
  let relations
  try {
    relations = JSON.parse(await readFile(path, 'utf8')).relations.filter(
      (r) => r && typeof r.dispatchId === 'string' && DISPATCH_ID.test(r.dispatchId)
    )
  } catch (error) {
    return error?.code === 'ENOENT' ? [] : ['派发记录读不出来，没法确认还有没有会话在跑']
  }
  const runs = new Map()
  const found = []
  for (const relation of ownedBy(task, sub, relations).filter((r) => !r.finalState)) {
    const line = await describe(env, relation.dispatchId, runs)
    if (line) {
      found.push(`  ${line}`)
    }
  }
  return found.length === 0 ? [] : [`还有 ${found.length} 个会话在跑，没有停：`, ...found]
}
