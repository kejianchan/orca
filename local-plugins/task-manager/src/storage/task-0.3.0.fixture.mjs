// 摘自 0.3.0（a39c41da9f）的 bin/task.mjs：读校验与改状态原样保留，用来证明旧版能读写新数据。
// 用法：node task-0.3.0.fixture.mjs <tasks.json> <编号> <状态>
import { readFile, writeFile } from 'node:fs/promises'

const SCHEMA_VERSION = 2
const STATUSES = ['todo', 'doing', 'review', 'done', 'cancelled']
const PRIORITIES = ['high', 'medium', 'low']
const DATA_FILE = 'tasks.json'
class CliError extends Error {}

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

const [path, key, status] = process.argv.slice(2)
const data = parseFile(await readFile(path, 'utf8'), path)
const current = data.tasks.find((t) => t.key === key)
const by = '旧脚本'
const note = ''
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
await writeFile(
  path,
  JSON.stringify({ ...data, tasks: data.tasks.map((t) => (t.id === current.id ? next : t)) })
)
