#!/usr/bin/env node
// 任务状态回写命令：node bin/task.mjs status <T-n> <todo|doing|review|done|cancelled> [--note "..."] [--by "..."]
//
// 无构建步骤、无依赖，用系统 node（>=18）直接运行。与 Orca 插件 worker 读写同一个 tasks.json：
// 数据目录解析、原子写（tmp + rename）、.bak、损坏保护、schemaVersion 检查、跨进程文件锁都与
// src/storage/*.ts 保持一致（改那边时必须同步改这里；src/storage/task-cli.test.ts 有互通测试）。
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SCHEMA_VERSION = 2
const DATA_FILE = 'tasks.json'
const DATA_DIR_ENV = 'ORCA_TASK_MANAGER_DATA_DIR'
const STATUSES = ['todo', 'doing', 'review', 'done', 'cancelled']
const PRIORITIES = ['high', 'medium', 'low']
const STATUS_LABELS = {
  todo: '待处理',
  doing: '进行中',
  review: '待验收',
  done: '已完成',
  cancelled: '已取消'
}
const NOTE_MAX = 500
const ACTOR_MAX = 50
const DEFAULT_ACTOR = '命令行'
const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 10_000

class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message)
    this.exitCode = exitCode
  }
}

const HELP = `任务状态回写命令（Orca「任务管理」插件）

用法：
  node task.mjs status <编号> <状态> [--note "说明"] [--by "回写人"]
  node task.mjs --help

参数：
  <编号>   任务编号，如 T-3
  <状态>   todo(待处理) | doing(进行中) | review(待验收) | done(已完成) | cancelled(已取消)
  --note   本次变更的说明（可选，最多 ${NOTE_MAX} 字）
  --by     回写人（可选，最多 ${ACTOR_MAX} 字）；缺省取环境变量 ORCA_TASK_BY，都没有则记为「${DEFAULT_ACTOR}」

示例：
  node task.mjs status T-3 doing --note "开始处理" --by Chen
  node task.mjs status T-3 review --note "已交付：订单导出支持 Excel"

数据文件：默认在 Orca 用户数据目录下的 task-manager/tasks.json，可用环境变量 ${DATA_DIR_ENV} 指定目录。
退出码：0 成功；1 失败（编号不存在 / 数据损坏 / 版本过新 / 被占用等，原因见输出）；2 用法有误。
`

// ---------- 数据目录（同 resolveDataDir） ----------

function resolveDataDir(env = process.env, platform = process.platform, home = homedir()) {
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
          await rm(path, { force: true })
        }
      }
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    }
    const held = await readLock(path)
    if (held && (await isStale(path, held))) {
      const again = await readLock(path)
      if (again && again.raw === held.raw) {
        await rm(path, { force: true })
        continue
      }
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

function isTask(t) {
  if (!t || typeof t !== 'object') {
    return false
  }
  const nullableDate = (v) => v === null || typeof v === 'string'
  return (
    typeof t.id === 'string' &&
    typeof t.key === 'string' &&
    typeof t.title === 'string' &&
    typeof t.source === 'string' &&
    typeof t.description === 'string' &&
    PRIORITIES.includes(t.priority) &&
    STATUSES.includes(t.status) &&
    nullableDate(t.planDate) &&
    nullableDate(t.dueDate) &&
    Array.isArray(t.labels) &&
    (t.assignee === null || typeof t.assignee === 'string') &&
    isList(t.assignHistory, (r) => typeof r.bot === 'string' && typeof r.at === 'string') &&
    isList(
      t.activity,
      (r) =>
        typeof r.at === 'string' &&
        typeof r.by === 'string' &&
        (r.action === 'assign' || r.action === 'status') &&
        (r.from === null || typeof r.from === 'string') &&
        typeof r.to === 'string' &&
        typeof r.note === 'string'
    ) &&
    typeof t.createdAt === 'string' &&
    typeof t.updatedAt === 'string'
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

async function transact(dataDir, fn) {
  const filePath = join(dataDir, DATA_FILE)
  const tmpPath = `${filePath}.tmp`
  const bakPath = `${filePath}.bak`
  try {
    await mkdir(dataDir, { recursive: true })
  } catch (error) {
    throw new CliError(`写入任务数据失败：${error.message}`)
  }
  const release = await acquireLock(`${filePath}.lock`)
  try {
    let text
    try {
      text = await readFile(filePath, 'utf8')
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        throw new CliError(`读取任务数据失败：${error.message}`)
      }
      throw new CliError(`还没有任务数据文件（${filePath}），请先在「任务管理」面板里创建任务`)
    }
    const current = parseFile(text, filePath)
    const outcome = fn(current)
    if (outcome.data === null) {
      return outcome.result
    }
    try {
      await copyFile(filePath, bakPath)
      await writeFile(tmpPath, `${JSON.stringify(outcome.data, null, 2)}\n`, 'utf8')
      await rename(tmpPath, filePath)
    } catch (error) {
      throw new CliError(`写入任务数据失败：${error.message}`)
    }
    return outcome.result
  } finally {
    await release()
  }
}

// ---------- 命令 ----------

function parseArgs(argv) {
  const positional = []
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--note' || arg === '--by') {
      const value = argv[i + 1]
      if (value === undefined) {
        throw new CliError(`参数 ${arg} 缺少内容。用 --help 查看用法`, 2)
      }
      options[arg.slice(2)] = value
      i += 1
    } else if (arg.startsWith('--note=') || arg.startsWith('--by=')) {
      const eq = arg.indexOf('=')
      options[arg.slice(2, eq)] = arg.slice(eq + 1)
    } else if (arg.startsWith('-') && arg.length > 1) {
      throw new CliError(`不认识的参数：${arg}。用 --help 查看用法`, 2)
    } else {
      positional.push(arg)
    }
  }
  return { positional, options }
}

async function runStatus(positional, options, env) {
  if (positional.length !== 3) {
    throw new CliError(
      '用法：node task.mjs status <编号> <状态> [--note "说明"] [--by "回写人"]（--help 查看详情）',
      2
    )
  }
  const key = positional[1].toUpperCase()
  const status = positional[2]
  if (!/^T-\d+$/.test(key)) {
    throw new CliError(`任务编号格式不对：${positional[1]}（应为 T-1、T-2…）`, 2)
  }
  if (!STATUSES.includes(status)) {
    throw new CliError(`状态不正确：${status}。可用状态：${STATUSES.join(' / ')}`, 2)
  }
  const note = (options.note ?? '').trim()
  if (note.length > NOTE_MAX) {
    throw new CliError(`说明不能超过 ${NOTE_MAX} 字（当前 ${note.length} 字）`, 2)
  }
  const by = (options.by ?? env.ORCA_TASK_BY ?? '').trim() || DEFAULT_ACTOR
  if (by.length > ACTOR_MAX) {
    throw new CliError(`回写人不能超过 ${ACTOR_MAX} 字`, 2)
  }
  const result = await transact(resolveDataDir(env), (data) => {
    const current = data.tasks.find((t) => t.key === key)
    if (!current) {
      throw new CliError(`找不到任务 ${key}，请核对编号`)
    }
    if (current.status === status) {
      return { data: null, result: { unchanged: true, task: current } }
    }
    const now = new Date().toISOString()
    const next = {
      ...current,
      status,
      updatedAt: now,
      activity: [
        ...current.activity,
        { at: now, by, action: 'status', from: current.status, to: status, note }
      ]
    }
    return {
      data: { ...data, tasks: data.tasks.map((t) => (t.id === current.id ? next : t)) },
      result: { unchanged: false, task: next, from: current.status }
    }
  })
  return result
}

async function main(argv, env) {
  const { positional, options } = parseArgs(argv)
  if (options.help || positional.length === 0) {
    process.stdout.write(HELP)
    return positional.length === 0 && !options.help ? 2 : 0
  }
  if (positional[0] !== 'status') {
    throw new CliError(`不认识的命令：${positional[0]}。目前只支持 status（--help 查看用法）`, 2)
  }
  const result = await runStatus(positional, options, env)
  const task = result.task
  if (result.unchanged) {
    process.stdout.write(
      `任务 ${task.key}「${task.title}」已经是「${STATUS_LABELS[task.status]}」，无需更新\n`
    )
  } else {
    const last = task.activity.at(-1)
    process.stdout.write(
      `已更新 ${task.key}「${task.title}」：${STATUS_LABELS[result.from]} → ${STATUS_LABELS[task.status]}（回写人：${last.by}${last.note ? `；说明：${last.note}` : ''}）\n`
    )
  }
  return 0
}

main(process.argv.slice(2), process.env).then(
  (code) => {
    process.exitCode = code
  },
  (error) => {
    if (error instanceof CliError) {
      process.stderr.write(`失败：${error.message}\n`)
      process.exitCode = error.exitCode
    } else {
      process.stderr.write(`失败：${error && error.message ? error.message : String(error)}\n`)
      process.exitCode = 1
    }
  }
)
