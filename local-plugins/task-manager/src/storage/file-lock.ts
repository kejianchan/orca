// 跨进程文件锁：worker 与 bin/task.mjs 的读-改-写共用同一把锁（tasks.json.lock）。
// 协议（bin/task.mjs 里有一份等价实现，两边必须一致）：
//   - 加锁：用 flag 'wx' 独占创建锁文件，内容 {"pid":…,"token":"…","at":毫秒时间戳}。
//   - 过期：持锁进程已不存在（kill -0 报 ESRCH），或锁龄超过 LOCK_STALE_MS，视为残留锁，可接管。
//   - 删锁（接管和解锁同一条路）：先独占创建该锁专属的标记 <锁>.takeover-<token>-<n>，拿到后重读、
//     确认仍是那把锁才删。持标记的进程挂了就用下一个 n；标记从不在争抢中删除。
//   - 解锁只删自己的锁（token 一致）。
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { errorCode, isRecord } from '../type-guards'

export const LOCK_SUFFIX = '.lock'
/** 一次读-改-写只需毫秒级；超过它仍未释放的锁视为持锁进程挂了。 */
export const LOCK_STALE_MS = 30_000
export const LOCK_WAIT_MS = 10_000
const POLL_MS = 25

export type LockInfo = { pid: number; token: string; at: number }

export type LockOptions = {
  staleMs?: number
  waitMs?: number
  /** 测试注入：判断进程是否存在。 */
  isAlive?: (pid: number) => boolean
}

export class LockTimeoutError extends Error {
  constructor(path: string) {
    super(`数据文件正被其他进程占用，等待超时，请稍后重试（锁文件：${path}）`)
    this.name = 'LockTimeoutError'
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM：进程存在但无权限发信号，仍算存活。
    return errorCode(error) === 'EPERM'
  }
}

async function readLock(path: string): Promise<{ info: LockInfo | null; raw: string } | null> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      isRecord(parsed) &&
      typeof parsed.pid === 'number' &&
      typeof parsed.token === 'string' &&
      typeof parsed.at === 'number'
    ) {
      return { info: { pid: parsed.pid, token: parsed.token, at: parsed.at }, raw }
    }
  } catch {
    // 创建者在写入内容前崩溃，或正在写：按文件时间判断。
  }
  return { info: null, raw }
}

async function isStale(
  path: string,
  held: { info: LockInfo | null },
  options: LockOptions
): Promise<boolean> {
  const staleMs = options.staleMs ?? LOCK_STALE_MS
  const alive = options.isAlive ?? isProcessAlive
  if (held.info) {
    return Date.now() - held.info.at > staleMs || !alive(held.info.pid)
  }
  try {
    return Date.now() - (await stat(path)).mtimeMs > staleMs
  } catch {
    return false
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 删掉仍是 seen 的那把锁；同一把锁同时只有一方能删，不会误删后来者的新锁。 */
async function removeLock(
  path: string,
  seen: { info: LockInfo | null; raw: string },
  options: LockOptions
): Promise<boolean> {
  const id = (seen.info?.token ?? 'unreadable').replace(/[^\w-]/g, '_').slice(0, 80)
  const markers: string[] = []
  for (;;) {
    const marker = `${path}.takeover-${id}-${markers.length}`
    markers.push(marker)
    try {
      const owner: LockInfo = { pid: process.pid, token: id, at: Date.now() }
      await writeFile(marker, JSON.stringify(owner), { encoding: 'utf8', flag: 'wx' })
      break
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    }
    const taken = await readLock(marker)
    if (!taken || !(await isStale(marker, taken, options))) {
      return false
    }
  }
  try {
    const again = await readLock(path)
    // 内容读不出的锁无法按 token 区分，删前再确认它确实过期。
    if (again?.raw !== seen.raw || (!again.info && !(await isStale(path, again, options)))) {
      return false
    }
    await rm(path, { force: true })
    return true
  } finally {
    await Promise.all(markers.map((marker) => rm(marker, { force: true })))
  }
}

/** 加锁，返回解锁函数。 */
export async function acquireLock(
  path: string,
  options: LockOptions = {}
): Promise<() => Promise<void>> {
  const deadline = Date.now() + (options.waitMs ?? LOCK_WAIT_MS)
  const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const body = JSON.stringify({ pid: process.pid, token, at: Date.now() } satisfies LockInfo)
  for (;;) {
    try {
      await writeFile(path, body, { encoding: 'utf8', flag: 'wx' })
      return async () => {
        const current = await readLock(path).catch(() => null)
        if (current?.info?.token === token) {
          await removeLock(path, current, options)
        }
      }
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    }
    const held = await readLock(path)
    if (held && (await isStale(path, held, options)) && (await removeLock(path, held, options))) {
      continue
    }
    if (Date.now() >= deadline) {
      throw new LockTimeoutError(path)
    }
    await sleep(POLL_MS + Math.floor(Math.random() * POLL_MS))
  }
}

export async function withLock<T>(
  path: string,
  fn: () => Promise<T>,
  options: LockOptions = {}
): Promise<T> {
  const release = await acquireLock(path, options)
  try {
    return await fn()
  } finally {
    await release()
  }
}
