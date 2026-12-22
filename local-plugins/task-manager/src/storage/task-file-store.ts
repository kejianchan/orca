// 任务数据文件：Node fs 读写 tasks.json（原子写、.bak、损坏保护、schemaVersion 迁移入口）。
// 数据目录由调用方注入；测试一律用临时目录，不碰真实用户文件。
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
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

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

function isTask(value: unknown): value is Task {
  if (!value || typeof value !== 'object') {
    return false
  }
  const t = value as Record<string, unknown>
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
    typeof t.createdAt === 'string' &&
    typeof t.updatedAt === 'string'
  )
}

/** schemaVersion 迁移入口：目前只有 v1，未来在这里按版本逐级升级。 */
export function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  return raw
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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw corrupt('格式不对')
  }
  const obj = raw as Record<string, unknown>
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
  /** 读取当前数据；文件不存在返回空数据；损坏抛 StoreError('corrupt')。 */
  read(): Promise<TaskFile>
  /** 串行化的读-改-写：fn 返回新数据与结果；fn 抛错则不写盘。 */
  transact<T>(fn: (data: TaskFile) => { data: TaskFile; result: T }): Promise<T>
}

export function createTaskFileStore(options: { dataDir: string }): TaskFileStore {
  const dataDir = options.dataDir
  const filePath = join(dataDir, DATA_FILE)
  const tmpPath = `${filePath}.tmp`
  const bakPath = `${filePath}.bak`
  let queue: Promise<unknown> = Promise.resolve()

  async function read(): Promise<TaskFile> {
    let text: string
    try {
      text = await readFile(filePath, 'utf8')
    } catch (error) {
      if (isNotFound(error)) {
        return emptyTaskFile()
      }
      throw new StoreError('io', `读取任务数据失败：${(error as Error).message}`)
    }
    return parseFile(text, filePath)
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
      await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      await rename(tmpPath, filePath)
    } catch (error) {
      throw new StoreError('io', `写入任务数据失败：${(error as Error).message}`)
    }
  }

  function transact<T>(fn: (data: TaskFile) => { data: TaskFile; result: T }): Promise<T> {
    const run = async (): Promise<T> => {
      const current = await read()
      const { data, result } = fn(current)
      await write(data)
      return result
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  return { dataDir, filePath, read, transact }
}
