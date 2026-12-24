// 任务数据文件：Node fs 读写 tasks.json（原子写、.bak、损坏保护、schemaVersion 迁移入口）。
// 数据目录由调用方注入；测试一律用临时目录，不碰真实用户文件。
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  SCHEMA_VERSION,
  emptyTaskFile,
  isTaskPriority,
  isTaskStatus,
  type Task,
  type TaskFile
} from '../domain/task-model'
import { keySeq } from '../domain/task-rules'
import { isRecord } from '../type-guards'
import { LOCK_SUFFIX, withLock, type LockOptions } from './file-lock'
import { hasValidSubtaskFields, isListOf } from './task-file-schema'

export const DATA_FILE = 'tasks.json'
export const DATA_DIR_ENV = 'ORCA_TASK_MANAGER_DATA_DIR'

export type StoreErrorCode = 'corrupt' | 'unsupported' | 'io'

export class StoreError extends Error {
  code: StoreErrorCode
  constructor(code: StoreErrorCode, message: string) {
    super(message)
    this.name = 'StoreError'
    this.code = code
  }
}

/** 数据目录：Orca 用户数据目录下、插件目录之外的独立子目录。 */
export function resolveDataDir(
  options: {
    env?: Record<string, string | undefined>
    platform?: string
    home?: string
  } = {}
): string {
  const env = options.env ?? process.env
  const override = env[DATA_DIR_ENV]
  if (override) {
    return override
  }
  const platform = options.platform ?? process.platform
  const home = options.home ?? homedir()
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'orca', 'task-manager')
  }
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'orca', 'task-manager')
  }
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca', 'task-manager')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

function isAssignRecord(r: Record<string, unknown>): boolean {
  return (
    typeof r.bot === 'string' &&
    typeof r.at === 'string' &&
    (r.chatId === undefined || typeof r.chatId === 'string')
  )
}

function isActivityEntry(r: Record<string, unknown>): boolean {
  return (
    typeof r.at === 'string' &&
    typeof r.by === 'string' &&
    (r.action === 'assign' || r.action === 'status') &&
    (r.from === null || typeof r.from === 'string') &&
    typeof r.to === 'string' &&
    typeof r.note === 'string'
  )
}

function isTask(value: unknown): value is Task {
  if (!isRecord(value)) {
    return false
  }
  const t = value
  const nullableDate = (v: unknown): boolean => v === null || typeof v === 'string'
  return (
    typeof t.id === 'string' &&
    typeof t.key === 'string' &&
    typeof t.title === 'string' &&
    typeof t.source === 'string' &&
    typeof t.description === 'string' &&
    isTaskPriority(t.priority) &&
    isTaskStatus(t.status) &&
    nullableDate(t.planDate) &&
    nullableDate(t.dueDate) &&
    Array.isArray(t.labels) &&
    (t.assignee === null || typeof t.assignee === 'string') &&
    isListOf(t.assignHistory, isAssignRecord) &&
    isListOf(t.activity, isActivityEntry) &&
    typeof t.createdAt === 'string' &&
    typeof t.updatedAt === 'string' &&
    (t.needsRelease === undefined || typeof t.needsRelease === 'boolean') &&
    hasValidSubtaskFields(t)
  )
}

/** schemaVersion 迁移入口：逐级升级到当前版本；不丢字段，只补默认值。 */
export function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  let current = raw
  if (typeof current.schemaVersion === 'number' && current.schemaVersion < 2) {
    // v1 -> v2：任务新增 assignee / assignHistory / activity。
    const tasks = Array.isArray(current.tasks)
      ? current.tasks.map((task: unknown) =>
          isRecord(task) ? { assignee: null, assignHistory: [], activity: [], ...task } : task
        )
      : current.tasks
    current = { ...current, schemaVersion: 2, tasks }
  }
  return current
}

function parseFile(text: string, path: string): TaskFile {
  const corrupt = (reason: string): StoreError =>
    new StoreError(
      'corrupt',
      `任务数据文件已损坏（${reason}），为避免丢数据未做任何修改。可把同目录的 ${DATA_FILE}.bak 复制为 ${DATA_FILE} 恢复：${path}`
    )
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw corrupt('不是合法 JSON')
  }
  if (!isRecord(raw)) {
    throw corrupt('格式不对')
  }
  const obj = raw
  if (typeof obj.schemaVersion !== 'number') {
    throw corrupt('缺少 schemaVersion')
  }
  if (obj.schemaVersion > SCHEMA_VERSION) {
    throw new StoreError(
      'unsupported',
      `任务数据文件来自更新版本（schemaVersion ${obj.schemaVersion}），请先更新「任务管理」插件`
    )
  }
  const migrated = migrate(obj)
  const tasks = migrated.tasks
  if (!Array.isArray(tasks) || !tasks.every(isTask)) {
    throw corrupt('任务列表格式不对')
  }
  const maxSeq = tasks.reduce((max, task) => Math.max(max, keySeq(task.key)), 0)
  const nextSeq = typeof migrated.nextSeq === 'number' ? migrated.nextSeq : 1
  return { schemaVersion: SCHEMA_VERSION, nextSeq: Math.max(nextSeq, maxSeq + 1), tasks }
}

export type TaskFileStore = {
  readonly dataDir: string
  readonly filePath: string
  /** 本进程最近一次写入的文件全文（监听外部修改时用来识别自己的写入）。 */
  readonly lastWrittenText: string | null
  /** 文件原文；不存在返回 null。 */
  readRaw(): Promise<string | null>
  /** 读取当前数据；文件不存在返回空数据；损坏抛 StoreError('corrupt')。 */
  read(): Promise<TaskFile>
  /** 串行化的读-改-写（进程内排队 + 跨进程文件锁）：fn 返回新数据与结果；data 为 null 或 fn 抛错则不写盘。 */
  transact<T>(fn: (data: TaskFile) => Transaction<T> | Promise<Transaction<T>>): Promise<T>
}

export type Transaction<T> = { data: TaskFile | null; result: T }

export function createTaskFileStore(options: {
  dataDir: string
  lock?: LockOptions
}): TaskFileStore {
  const dataDir = options.dataDir
  let lastWrittenText: string | null = null
  const filePath = join(dataDir, DATA_FILE)
  // 临时文件名带进程号：0.3.0 旧脚本固定写 tasks.json.tmp，撞名会写坏文件。
  const tmpPath = `${filePath}.${process.pid}.tmp`
  const bakPath = `${filePath}.bak`
  const lockPath = `${filePath}${LOCK_SUFFIX}`
  let queue: Promise<unknown> = Promise.resolve()

  async function readRaw(): Promise<string | null> {
    try {
      return await readFile(filePath, 'utf8')
    } catch (error) {
      if (isNotFound(error)) {
        return null
      }
      throw new StoreError('io', `读取任务数据失败：${errorMessage(error)}`)
    }
  }

  async function read(): Promise<TaskFile> {
    const text = await readRaw()
    return text === null ? emptyTaskFile() : parseFile(text, filePath)
  }

  async function write(data: TaskFile): Promise<void> {
    try {
      await mkdir(dataDir, { recursive: true })
      try {
        await copyFile(filePath, bakPath)
      } catch (error) {
        if (!isNotFound(error)) {
          throw error
        }
      }
      const text = `${JSON.stringify(data, null, 2)}\n`
      await writeFile(tmpPath, text, 'utf8')
      await rename(tmpPath, filePath)
      lastWrittenText = text
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => {})
      throw new StoreError('io', `写入任务数据失败：${errorMessage(error)}`)
    }
  }

  function transact<T>(
    fn: (data: TaskFile) => Transaction<T> | Promise<Transaction<T>>
  ): Promise<T> {
    const run = async (): Promise<T> => {
      try {
        await mkdir(dataDir, { recursive: true })
      } catch (error) {
        throw new StoreError('io', `写入任务数据失败：${errorMessage(error)}`)
      }
      try {
        return await withLock(
          lockPath,
          async () => {
            const current = await read()
            const { data, result } = await fn(current)
            if (data) {
              await write(data)
            }
            return result
          },
          options.lock
        )
      } catch (error) {
        if (error instanceof Error && error.name === 'LockTimeoutError') {
          throw new StoreError('io', error.message)
        }
        throw error
      }
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  return {
    dataDir,
    filePath,
    get lastWrittenText() {
      return lastWrittenText
    },
    readRaw,
    read,
    transact
  }
}
