// task.mjs 的数据层：数据目录、文件锁、读写与校验。与 src/storage/*.ts 保持一致（改那边时必须同步改这里；
// src/storage/task-cli.test.ts 有互通测试）。随 task.mjs 一起复制到固定位置。
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const SCHEMA_VERSION = 2
export const DATA_FILE = 'tasks.json'
export const DATA_DIR_ENV = 'ORCA_TASK_MANAGER_DATA_DIR'
export const STATUSES = ['todo', 'doing', 'review', 'release', 'done', 'cancelled']
const PRIORITIES = ['high', 'medium', 'low']
const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 10_000
export const STAGES = ['plan', 'dev', 'test', 'review']
export const RELATIONS_ENV = 'ORCA_TASK_MANAGER_RELATIONS_FILE'
const SESSION_ENV = 'CLAUDE_CODE_SESSION_ID'
export const DISPATCH_ID = /^ctx_[A-Za-z0-9_-]{1,100}$/
// 同 src/storage/plan-store.ts：id 来自数据文件，可能被外部改过，不能带出 plans 目录。
const PLAN_ID = /^[A-Za-z0-9_-]{1,100}$/

export class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message)
    this.exitCode = exitCode
  }
}

// ---------- 数据目录（同 resolveDataDir） ----------

export function resolveDataDir(env = process.env, platform = process.platform, home = homedir()) {
  if (env[DATA_DIR_ENV]) {
    return env[DATA_DIR_ENV]
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'orca', 'task-manager')
  }
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'orca', 'task-manager')
  }
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca', 'task-manager')
}

// ---------- 派发记录（只读） ----------

/** 设了数据目录却没指定记录文件时返回 null：避免测试数据认到真实派发。 */
function relationsPath(env) {
  if (env[RELATIONS_ENV]) {
    return env[RELATIONS_ENV]
  }
  return env[DATA_DIR_ENV] ? null : join(dirname(resolveDataDir(env)), 'session-relations.json')
}

/** 当前 Claude 会话自己的最新一条派发编号；认不出或读不了返回 null，不影响回写。 */
export async function findOwnDispatch(env) {
  const session = env[SESSION_ENV]
  const path = session ? relationsPath(env) : null
  if (!path) {
    return null
  }
  try {
    let latest = null
    for (const r of JSON.parse(await readFile(path, 'utf8')).relations) {
      if (
        r?.child?.sessionId === session &&
        typeof r.recordedAt === 'number' &&
        typeof r.dispatchId === 'string' &&
        DISPATCH_ID.test(r.dispatchId) &&
        (!latest || r.recordedAt > latest.recordedAt)
      ) {
        latest = r
      }
    }
    return latest?.dispatchId ?? null
  } catch {
    return null
  }
}

// ---------- 方案存档 ----------

/** <数据目录>/plans/<子任务 id>.md；id 不能当文件名时返回 null。 */
function planPath(dataDir, subId) {
  return PLAN_ID.test(subId) ? join(dataDir, 'plans', `${subId}.md`) : null
}

/** 清理用：删不掉返回 false，不抛错。 */
const tryRemove = (path) =>
  rm(path, { force: true }).then(
    () => true,
    () => false
  )

/** 新正文先写到临时文件；数据写成功后再 commit 落位，最后总要 discard 清掉临时文件。 */
export async function stagePlan(dataDir, subId, content) {
  const path = planPath(dataDir, subId)
  if (!path) {
    throw new CliError('子任务内部编号异常，无法保存方案')
  }
  const tmp = `${path}.${process.pid}.tmp`
  const failed = (error) => new CliError(`保存方案失败：${error.message}`)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(tmp, content, 'utf8')
  } catch (error) {
    await tryRemove(tmp)
    throw failed(error)
  }
  return {
    commit: () =>
      rename(tmp, path).catch((error) => {
        throw failed(error)
      }),
    discard: () => tryRemove(tmp)
  }
}

/** 返回没删掉的存档路径；删掉了或本来就没有返回 null。 */
export async function removePlan(dataDir, subId) {
  const path = planPath(dataDir, subId)
  return !path || (await tryRemove(path)) ? null : path
}

// ---------- 文件锁（同 src/storage/file-lock.ts） ----------

const errorCode = (error) => error && error.code

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

async function readLock(path) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  }
  try {
    const parsed = JSON.parse(raw)
    if (
      typeof parsed.pid === 'number' &&
      typeof parsed.token === 'string' &&
      typeof parsed.at === 'number'
    ) {
      return { info: parsed, raw }
    }
  } catch {
    // 内容不完整：按文件时间判断。
  }
  return { info: null, raw }
}

async function isStale(path, held) {
  if (held.info) {
    return Date.now() - held.info.at > LOCK_STALE_MS || !isProcessAlive(held.info.pid)
  }
  try {
    return Date.now() - (await stat(path)).mtimeMs > LOCK_STALE_MS
  } catch {
    return false
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 删掉仍是 seen 的那把锁（同 file-lock.ts：接管标记保证只有一方能删）。 */
async function removeLock(path, seen) {
  const id = (seen.info?.token ?? 'unreadable').replace(/[^\w-]/g, '_').slice(0, 80)
  const markers = []
  for (;;) {
    const marker = `${path}.takeover-${id}-${markers.length}`
    markers.push(marker)
    try {
      const owner = JSON.stringify({ pid: process.pid, token: id, at: Date.now() })
      await writeFile(marker, owner, { encoding: 'utf8', flag: 'wx' })
      break
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    }
    const taken = await readLock(marker)
    if (!taken || !(await isStale(marker, taken))) {
      return false
    }
  }
  try {
    const again = await readLock(path)
    if (again?.raw !== seen.raw || (!again.info && !(await isStale(path, again)))) {
      return false
    }
    await rm(path, { force: true })
    return true
  } finally {
    await Promise.all(markers.map((marker) => rm(marker, { force: true })))
  }
}

async function acquireLock(path) {
  const deadline = Date.now() + LOCK_WAIT_MS
  const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const body = JSON.stringify({ pid: process.pid, token, at: Date.now() })
  for (;;) {
    try {
      await writeFile(path, body, { encoding: 'utf8', flag: 'wx' })
      return async () => {
        const current = await readLock(path).catch(() => null)
        if (current && current.info && current.info.token === token) {
          await removeLock(path, current)
        }
      }
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    }
    const held = await readLock(path)
    if (held && (await isStale(path, held)) && (await removeLock(path, held))) {
      continue
    }
    if (Date.now() >= deadline) {
      throw new CliError(`数据文件正被其他进程占用，等待超时，请稍后重试（锁文件：${path}）`)
    }
    await sleep(25 + Math.floor(Math.random() * 25))
  }
}

// ---------- 数据文件读写（同 src/storage/task-file-store.ts） ----------

const keySeq = (key) => {
  const match = /^T-(\d+)$/.exec(key)
  return match ? Number(match[1]) : 0
}

const isList = (value, check) =>
  Array.isArray(value) && value.every((item) => item && typeof item === 'object' && check(item))

const isString = (v) => typeof v === 'string'
const allStrings = (r, names) => names.every((name) => isString(r[name]))
const isStrings = (v) => Array.isArray(v) && v.every(isString)

const isAcceptance = (v) =>
  v === null ||
  Boolean(
    v &&
    typeof v === 'object' &&
    allStrings(v, ['ref', 'by', 'at']) &&
    (v.workdir === undefined || isString(v.workdir)) &&
    isStrings(v.products)
  )

const isPlan = (v) =>
  v === undefined ||
  v === null ||
  Boolean(typeof v === 'object' && allStrings(v, ['path', 'by', 'at']))

const isSubTask = (s) =>
  allStrings(s, ['id', 'key', 'title', 'description', 'createdAt', 'updatedAt']) &&
  STATUSES.includes(s.status) &&
  (s.stage === null || STAGES.includes(s.stage)) &&
  (s.assignee === null || isString(s.assignee)) &&
  isList(s.assignHistory, (r) => allStrings(r, ['bot', 'at', 'chatId'])) &&
  (s.progress === null ||
    Boolean(
      s.progress && typeof s.progress === 'object' && allStrings(s.progress, ['note', 'by', 'at'])
    )) &&
  isStrings(s.dispatches) &&
  isAcceptance(s.acceptance) &&
  isPlan(s.plan) &&
  isList(
    s.activity,
    (r) =>
      allStrings(r, ['at', 'by', 'to', 'note']) &&
      ['create', 'assign', 'status', 'progress'].includes(r.action) &&
      (r.from === null || isString(r.from))
  )

function isTask(t) {
  if (!t || typeof t !== 'object') {
    return false
  }
  const nullableDate = (v) => v === null || typeof v === 'string'
  return (
    allStrings(t, ['id', 'key', 'title', 'source', 'description', 'createdAt', 'updatedAt']) &&
    PRIORITIES.includes(t.priority) &&
    STATUSES.includes(t.status) &&
    nullableDate(t.planDate) &&
    nullableDate(t.dueDate) &&
    Array.isArray(t.labels) &&
    (t.assignee === null || typeof t.assignee === 'string') &&
    isList(
      t.assignHistory,
      (r) => allStrings(r, ['bot', 'at']) && (r.chatId === undefined || isString(r.chatId))
    ) &&
    isList(
      t.activity,
      (r) =>
        allStrings(r, ['at', 'by', 'to', 'note']) &&
        (r.action === 'assign' || r.action === 'status') &&
        (r.from === null || typeof r.from === 'string')
    ) &&
    (t.nextSubSeq === undefined || typeof t.nextSubSeq === 'number') &&
    (t.subtasks === undefined || isList(t.subtasks, isSubTask)) &&
    (t.acceptance === undefined || isAcceptance(t.acceptance)) &&
    (t.needsRelease === undefined || typeof t.needsRelease === 'boolean')
  )
}

function migrate(raw) {
  let current = raw
  if (current.schemaVersion < 2) {
    const tasks = Array.isArray(current.tasks)
      ? current.tasks.map((task) =>
          task && typeof task === 'object' && !Array.isArray(task)
            ? { assignee: null, assignHistory: [], activity: [], ...task }
            : task
        )
      : current.tasks
    current = { ...current, schemaVersion: 2, tasks }
  }
  return current
}

function parseFile(text, path) {
  const corrupt = (reason) =>
    new CliError(
      `任务数据文件已损坏（${reason}），为避免丢数据未做任何修改。可把同目录的 ${DATA_FILE}.bak 复制为 ${DATA_FILE} 恢复：${path}`
    )
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    throw corrupt('不是合法 JSON')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw corrupt('格式不对')
  }
  if (typeof raw.schemaVersion !== 'number') {
    throw corrupt('缺少 schemaVersion')
  }
  if (raw.schemaVersion > SCHEMA_VERSION) {
    throw new CliError(
      `任务数据文件来自更新版本（schemaVersion ${raw.schemaVersion}），请先更新「任务管理」插件`
    )
  }
  const migrated = migrate(raw)
  const tasks = migrated.tasks
  if (!Array.isArray(tasks) || !tasks.every(isTask)) {
    throw corrupt('任务列表格式不对')
  }
  const maxSeq = tasks.reduce((max, task) => Math.max(max, keySeq(task.key)), 0)
  const nextSeq = typeof migrated.nextSeq === 'number' ? migrated.nextSeq : 1
  return { schemaVersion: SCHEMA_VERSION, nextSeq: Math.max(nextSeq, maxSeq + 1), tasks }
}

/** 读数据；没有数据文件时报错。 */
export async function readData(filePath) {
  let text
  try {
    text = await readFile(filePath, 'utf8')
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      throw new CliError(`读取任务数据失败：${error.message}`)
    }
    throw new CliError(`还没有任务数据文件（${filePath}），请先在「任务管理」面板里创建任务`)
  }
  return parseFile(text, filePath)
}

/** fn 在锁内执行，可以是异步的；返回的 after 在数据写完后、解锁前执行，它抛错则数据退回原样。 */
export async function transact(dataDir, fn) {
  const filePath = join(dataDir, DATA_FILE)
  // 临时文件名带进程号：0.3.0 旧脚本固定写 tasks.json.tmp，撞名会写坏文件。
  const tmpPath = `${filePath}.${process.pid}.tmp`
  const bakPath = `${filePath}.bak`
  try {
    await mkdir(dataDir, { recursive: true })
  } catch (error) {
    throw new CliError(`写入任务数据失败：${error.message}`)
  }
  const release = await acquireLock(`${filePath}.lock`)
  try {
    const current = await readData(filePath)
    const outcome = await fn(current)
    if (outcome.data === null) {
      return outcome.result
    }
    const write = async (data) => {
      await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      await rename(tmpPath, filePath)
    }
    try {
      await copyFile(filePath, bakPath)
      await write(outcome.data)
    } catch (error) {
      throw new CliError(`写入任务数据失败：${error.message}`)
    }
    try {
      await outcome.after?.()
    } catch (error) {
      await write(current).catch((restoreError) => {
        throw new CliError(`${error.message}；任务数据也没能退回：${restoreError.message}`)
      })
      throw error
    }
    return outcome.result
  } finally {
    await release()
  }
}

// ---------- 方案文档 ----------

const PLAN_MAX_BYTES = 1024 * 1024

/** 读方案文档；任何不合格都按用法有误处理，此时数据还没动。 */
export async function readPlanFile(file) {
  const path = resolve(file)
  let info
  let bytes
  try {
    info = await stat(path)
    // 先看类型与大小再读：管道会卡住，超大文件不必读进来。
    bytes = info.isFile() && info.size <= PLAN_MAX_BYTES ? await readFile(path) : null
  } catch (error) {
    throw new CliError(`读不到方案文档：${path}（${error.code ?? error.message}）`, 2)
  }
  if (!info.isFile()) {
    throw new CliError(`--file 须是普通文件：${path}`, 2)
  }
  if (!bytes || bytes.length > PLAN_MAX_BYTES) {
    throw new CliError('方案文档不能超过 1 MB', 2)
  }
  let content
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new CliError('方案文档须是 UTF-8 文本', 2)
  }
  if (content.trim() === '') {
    throw new CliError('方案文档内容为空', 2)
  }
  return { path, content }
}
