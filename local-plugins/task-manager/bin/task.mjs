#!/usr/bin/env node
// 任务回写命令：status / add / progress / show / acceptance / link（node bin/task.mjs --help）。
//
// 无构建步骤、无依赖，用系统 node（>=18）直接运行；与 Orca 插件 worker 读写同一个 tasks.json。
import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  CliError,
  DATA_DIR_ENV,
  DATA_FILE,
  STAGES,
  STATUSES,
  readData,
  resolveDataDir,
  transact
} from './task-data.mjs'

const STATUS_LABELS = {
  todo: '待处理',
  doing: '进行中',
  review: '待验收',
  done: '已完成',
  cancelled: '已取消'
}
const STAGE_LABELS = { plan: '方案', dev: '开发', test: '测试', review: '审查' }
const NOTE_MAX = 500
const ACTOR_MAX = 50
const DEFAULT_ACTOR = '命令行'
const TITLE_MAX = 200
const DESCRIPTION_MAX = 5000
const MAX_SUBTASKS = 50
// 标题只能一行（同 task-model.ts 的 singleLine）。
// oxlint-disable-next-line no-control-regex -- 正是要替换控制字符
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g
const DISPATCH_ID = /^ctx_[A-Za-z0-9_-]{1,100}$/
// 与 src/domain/acceptance.ts 一致。
const ACCEPTANCE_REF = /^[a-z0-9][a-z0-9_-]*@[0-9a-f]{40}:cases\/[a-z0-9][a-z0-9-]*$/
const PRODUCT = /^[a-z0-9][a-z0-9_-]*=[0-9a-f]{40}$/

const HELP = `任务回写命令（Orca「任务管理」插件）

用法：
  node task.mjs status <T-3 或 T-3.1> <状态> [--note "说明"] [--by "回写人"]
  node task.mjs add <T-3> --title "标题" [--desc "描述"] [--by "回写人"]
  node task.mjs progress <T-3.1> [--stage plan|dev|test|review] --note "说明" [--by "回写人"]
  node task.mjs show <T-3> [--json]
  node task.mjs acceptance <T-3 或 T-3.1> --ref <引用> --product <仓库>=<40位SHA> [--product …] [--workdir <目录>] [--by "回写人"]
  node task.mjs acceptance <T-3 或 T-3.1> --remove
  node task.mjs link <T-3.1> --dispatch <ctx_…> [--remove]
  node task.mjs --help

参数：
  <状态>     todo(待处理) | doing(进行中) | review(待验收) | done(已完成) | cancelled(已取消)
  --note     说明（status 可省略，progress 必填，最多 ${NOTE_MAX} 字）
  --by       回写人（可选，最多 ${ACTOR_MAX} 字）；缺省取环境变量 ORCA_TASK_BY，都没有则记为「${DEFAULT_ACTOR}」
  --ref      验收引用：<QA仓库名>@<40位SHA>:cases/<用例名>
  --product  待验收的提交，可写 1–5 个
  --workdir  登记所在的项目目录，面板据此认项目；缺省为当前目录

示例：
  node task.mjs status T-3 doing --note "开始处理" --by Chen
  node task.mjs progress T-3.1 --stage test --note "在跑交互测试" --by Chen

数据文件：默认在 Orca 用户数据目录下的 task-manager/tasks.json，可用环境变量 ${DATA_DIR_ENV} 指定目录。
退出码：0 成功；1 失败（编号不存在 / 数据损坏 / 版本过新 / 被占用等，原因见输出）；2 用法有误。
`

// ---------- 命令 ----------

const VALUE_OPTIONS = [
  'note',
  'by',
  'title',
  'desc',
  'stage',
  'ref',
  'product',
  'workdir',
  'dispatch'
]
const FLAGS = ['remove', 'json']

function parseArgs(argv) {
  const positional = []
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const eq = arg.indexOf('=')
    const name = arg.startsWith('--') ? arg.slice(2, eq === -1 ? undefined : eq) : ''
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (VALUE_OPTIONS.includes(name)) {
      let value = arg.slice(eq + 1)
      if (eq === -1) {
        value = argv[i + 1]
        i += 1
      }
      if (value === undefined) {
        throw new CliError(`参数 ${arg} 缺少内容。用 --help 查看用法`, 2)
      }
      if (name === 'product') {
        options.product = [...(options.product ?? []), value]
      } else {
        options[name] = value
      }
    } else if (eq === -1 && FLAGS.includes(name)) {
      options[name] = true
    } else if (arg.startsWith('-') && arg.length > 1) {
      throw new CliError(`不认识的参数：${arg}。用 --help 查看用法`, 2)
    } else {
      positional.push(arg)
    }
  }
  return { positional, options }
}

const usage = (message) => new CliError(message, 2)
const print = (line) => process.stdout.write(`${line}\n`)
const isClosed = (status) => status === 'done' || status === 'cancelled'

function actorOf(options, env) {
  const by = (options.by ?? env.ORCA_TASK_BY ?? '').trim() || DEFAULT_ACTOR
  if (by.length > ACTOR_MAX) {
    throw usage(`回写人不能超过 ${ACTOR_MAX} 字`)
  }
  return by
}

function noteOf(options) {
  const note = (options.note ?? '').trim()
  if (note.length > NOTE_MAX) {
    throw usage(`说明不能超过 ${NOTE_MAX} 字（当前 ${note.length} 字）`)
  }
  return note
}

/** 解析编号；kind：'task' 只要父任务，'sub' 只要子任务，'any' 都行。 */
function keyOf(command, raw, kind) {
  const key = (raw ?? '').toUpperCase()
  if (!/^T-\d+(\.\d+)?$/.test(key)) {
    throw usage(`任务编号格式不对：${raw}（应为 T-1、T-2…，子任务如 T-1.1）`)
  }
  if (kind === 'sub' && !key.includes('.')) {
    throw usage(`${command} 需要子任务编号（如 ${key}.1），${key} 是父任务`)
  }
  if (kind === 'task' && key.includes('.')) {
    throw usage(`${command} 需要任务编号（如 ${key.split('.')[0]}），${key} 是子任务`)
  }
  return key
}

/** item 是编号指向的那一条（任务或子任务）。 */
function find(data, key) {
  const task = data.tasks.find((t) => t.key === key.split('.')[0])
  if (!task) {
    throw new CliError(`找不到任务 ${key.split('.')[0]}，请核对编号`)
  }
  const item = key.includes('.') ? (task.subtasks ?? []).find((s) => s.key === key) : task
  if (!item) {
    throw new CliError(`找不到子任务 ${key}，请核对编号`)
  }
  return { task, item }
}

const withTask = (data, task) => ({
  ...data,
  tasks: data.tasks.map((t) => (t.id === task.id ? task : t))
})

/** 写回任务或子任务；子任务变为 doing 且父任务待处理时，父任务一并开工。 */
function replaceItem(task, before, after, by) {
  if (before === task) {
    return after
  }
  const now = after.updatedAt
  const next = {
    ...task,
    subtasks: task.subtasks.map((s) => (s.id === after.id ? after : s)),
    updatedAt: now
  }
  if (before.status !== 'doing' && after.status === 'doing' && task.status === 'todo') {
    const note = `${after.key} 开工`
    next.status = 'doing'
    next.activity = [
      ...task.activity,
      { at: now, by, action: 'status', from: 'todo', to: 'doing', note }
    ]
  }
  return next
}

async function runStatus([, rawKey, status], options, env) {
  const key = keyOf('status', rawKey, 'any')
  if (!STATUSES.includes(status)) {
    throw usage(`状态不正确：${status}。可用状态：${STATUSES.join(' / ')}`)
  }
  const note = noteOf(options)
  const by = actorOf(options, env)
  const result = await transact(resolveDataDir(env), (data) => {
    const { task, item } = find(data, key)
    if (item.status === status) {
      return { data: null, result: { unchanged: true, item } }
    }
    const now = new Date().toISOString()
    const entry = { at: now, by, action: 'status', from: item.status, to: status, note }
    const after = { ...item, status, updatedAt: now, activity: [...item.activity, entry] }
    return {
      data: withTask(data, replaceItem(task, item, after, by)),
      result: { unchanged: false, item: after, from: item.status }
    }
  })
  const { item } = result
  const label = `${item.key}「${item.title}」`
  if (result.unchanged) {
    const kind = key.includes('.') ? '子任务' : '任务'
    print(`${kind} ${label}已经是「${STATUS_LABELS[item.status]}」，无需更新`)
  } else {
    print(
      `已更新 ${label}：${STATUS_LABELS[result.from]} → ${STATUS_LABELS[item.status]}（回写人：${by}${note ? `；说明：${note}` : ''}）`
    )
  }
}

async function runAdd([, rawKey], options, env) {
  const key = keyOf('add', rawKey, 'task')
  const title = (options.title ?? '').replace(CONTROL_CHARS, ' ').trim()
  const description = options.desc ?? ''
  if (title === '') {
    throw usage('请用 --title 填写标题')
  }
  if (title.length > TITLE_MAX) {
    throw usage(`标题不能超过 ${TITLE_MAX} 字`)
  }
  if (description.length > DESCRIPTION_MAX) {
    throw usage(`描述不能超过 ${DESCRIPTION_MAX} 字`)
  }
  const by = actorOf(options, env)
  const sub = await transact(resolveDataDir(env), (data) => {
    const { task } = find(data, key)
    if (isClosed(task.status)) {
      throw new CliError('任务已完成或已取消，请先改回进行中')
    }
    const subtasks = task.subtasks ?? []
    if (subtasks.length >= MAX_SUBTASKS) {
      throw new CliError(`一条任务最多 ${MAX_SUBTASKS} 个子任务`)
    }
    const seq = subtasks.reduce(
      (max, s) => Math.max(max, Number(/\.(\d+)$/.exec(s.key)?.[1] ?? 0) + 1),
      task.nextSubSeq ?? 1
    )
    const now = new Date().toISOString()
    const created = {
      id: `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      key: `${task.key}.${seq}`,
      title,
      description,
      status: 'todo',
      stage: null,
      assignee: null,
      assignHistory: [],
      progress: null,
      dispatches: [],
      acceptance: null,
      activity: [{ at: now, by, action: 'create', from: null, to: 'todo', note: '' }],
      createdAt: now,
      updatedAt: now
    }
    const next = { ...task, nextSubSeq: seq + 1, subtasks: [...subtasks, created], updatedAt: now }
    return { data: withTask(data, next), result: created }
  })
  print(`已添加子任务 ${sub.key}「${sub.title}」（回写人：${by}）`)
}

async function runProgress([, rawKey], options, env) {
  const key = keyOf('progress', rawKey, 'sub')
  const { stage } = options
  if (stage !== undefined && !STAGES.includes(stage)) {
    throw usage(`阶段不正确：${stage}。可用阶段：${STAGES.join(' / ')}`)
  }
  const note = noteOf(options)
  if (note === '') {
    throw usage('请用 --note 写一句进展说明')
  }
  const by = actorOf(options, env)
  const sub = await transact(resolveDataDir(env), (data) => {
    const { task, item } = find(data, key)
    const now = new Date().toISOString()
    const next = stage ?? item.stage
    const entry = { at: now, by, action: 'progress', from: item.stage, to: next ?? '', note }
    const after = {
      ...item,
      stage: next,
      progress: { note, by, at: now },
      activity: [...item.activity, entry],
      updatedAt: now
    }
    return { data: withTask(data, replaceItem(task, item, after, by)), result: after }
  })
  print(
    `已记录 ${sub.key}「${sub.title}」的进展：阶段 ${STAGE_LABELS[sub.stage] ?? '未设置'}；说明：${note}（回写人：${by}）`
  )
}

function describeTask(task) {
  const acceptance = (a, pad) => (a ? [`${pad}验收用例：${a.ref}（${a.products.join(' ')}）`] : [])
  const lines = [
    `${task.key}「${task.title}」 ${STATUS_LABELS[task.status]}`,
    `负责人：${task.assignee ?? '未指派'}`,
    `描述：${task.description || '（无）'}`,
    ...acceptance(task.acceptance, ''),
    `子任务（${(task.subtasks ?? []).length}）：`
  ]
  for (const s of task.subtasks ?? []) {
    const owner = s.assignee ?? (task.assignee ? `跟随父任务（${task.assignee}）` : '未指派')
    const stage = s.stage ? ` · 阶段：${STAGE_LABELS[s.stage]}` : ''
    lines.push(`${s.key}「${s.title}」 ${STATUS_LABELS[s.status]}${stage} · 负责人：${owner}`)
    if (s.description) {
      lines.push(`  描述：${s.description}`)
    }
    if (s.progress) {
      lines.push(`  进展：${s.progress.note}（${s.progress.by}，${s.progress.at}）`)
    }
    if (s.dispatches.length > 0) {
      lines.push(`  关联派发：${s.dispatches.join(' ')}`)
    }
    lines.push(...acceptance(s.acceptance, '  '))
  }
  return lines.join('\n')
}

async function runShow([, rawKey], options, env) {
  const key = keyOf('show', rawKey, 'task')
  // 只读：写入是原子替换，不需要加锁。
  const { task } = find(await readData(join(resolveDataDir(env), DATA_FILE)), key)
  print(options.json ? JSON.stringify(task, null, 2) : describeTask(task))
}

/** 面板靠它认项目：存绝对路径，目录必须存在。 */
function workdirOf(options) {
  const dir = resolve(options.workdir ?? process.cwd())
  let isDir = false
  try {
    isDir = statSync(dir).isDirectory()
  } catch {
    // 不存在。
  }
  if (!isDir || options.workdir === '' || dir.search(CONTROL_CHARS) !== -1) {
    throw usage(`--workdir 指定的目录不存在或不可用：${options.workdir ?? dir}`)
  }
  return dir
}

async function runAcceptance([, rawKey], options, env) {
  const key = keyOf('acceptance', rawKey, 'any')
  const { ref, product: products = [], remove } = options
  if (remove) {
    if (ref !== undefined || products.length > 0 || options.workdir !== undefined) {
      throw usage('--remove 不能和 --ref / --product / --workdir 一起用')
    }
  } else {
    if (!ref || !ACCEPTANCE_REF.test(ref)) {
      throw usage(
        '--ref 格式应为 <QA仓库名>@<40位SHA>:cases/<用例名>（小写字母、数字、-、_，以字母或数字开头；用例名不能含 _）'
      )
    }
    if (products.length < 1 || products.length > 5 || !products.every((p) => PRODUCT.test(p))) {
      throw usage('--product 需要 1–5 个 <仓库名>=<40位小写SHA>')
    }
  }
  const by = actorOf(options, env)
  const workdir = remove ? '' : workdirOf(options)
  const changed = await transact(resolveDataDir(env), (data) => {
    const { task, item } = find(data, key)
    if (remove && !item.acceptance) {
      return { data: null, result: false }
    }
    const now = new Date().toISOString()
    const acceptance = remove ? null : { ref, products, workdir, by, at: now }
    const after = { ...item, acceptance, updatedAt: now }
    return { data: withTask(data, replaceItem(task, item, after, by)), result: true }
  })
  if (!remove) {
    print(`已登记 ${key} 的验收用例（回写人：${by}）：${ref}`)
  } else {
    print(changed ? `已取消 ${key} 的验收用例登记` : `${key} 没有登记验收用例，无需取消`)
  }
}

async function runLink([, rawKey], options, env) {
  const key = keyOf('link', rawKey, 'sub')
  const { dispatch, remove } = options
  if (!dispatch || !DISPATCH_ID.test(dispatch)) {
    throw usage('请用 --dispatch 给出派发编号（ctx_…）')
  }
  const changed = await transact(resolveDataDir(env), (data) => {
    const target = find(data, key).item
    const now = new Date().toISOString()
    let touched = false
    // 一条派发只属于一个子任务：关联时从其他子任务移除。
    const tasks = data.tasks.map((task) => {
      let hit = false
      const subtasks = task.subtasks?.map((s) => {
        const has = s.dispatches.includes(dispatch)
        const wanted = remove ? has && s.id !== target.id : s.id === target.id
        if (has === wanted) {
          return s
        }
        hit = true
        const dispatches = wanted
          ? [...s.dispatches, dispatch]
          : s.dispatches.filter((id) => id !== dispatch)
        return { ...s, dispatches, updatedAt: now }
      })
      touched ||= hit
      return hit ? { ...task, subtasks, updatedAt: now } : task
    })
    return { data: touched ? { ...data, tasks } : null, result: touched }
  })
  if (remove) {
    print(
      changed ? `已取消派发 ${dispatch} 与 ${key} 的关联` : `${key} 没有关联 ${dispatch}，无需取消`
    )
  } else {
    print(changed ? `已把派发 ${dispatch} 关联到 ${key}` : `派发 ${dispatch} 已经关联在 ${key}`)
  }
}

const COMMANDS = {
  status: {
    run: runStatus,
    args: 3,
    options: ['note', 'by'],
    usage: 'status <编号> <状态> [--note "说明"] [--by "回写人"]'
  },
  add: {
    run: runAdd,
    args: 2,
    options: ['title', 'desc', 'by'],
    usage: 'add <编号> --title "标题" [--desc "描述"] [--by "回写人"]'
  },
  progress: {
    run: runProgress,
    args: 2,
    options: ['stage', 'note', 'by'],
    usage: 'progress <子任务编号> [--stage plan|dev|test|review] --note "说明" [--by "回写人"]'
  },
  show: { run: runShow, args: 2, options: ['json'], usage: 'show <编号> [--json]' },
  acceptance: {
    run: runAcceptance,
    args: 2,
    options: ['ref', 'product', 'workdir', 'by', 'remove'],
    usage:
      'acceptance <编号> --ref <引用> --product <仓库>=<SHA> [--workdir <目录>] [--by "回写人"] | --remove'
  },
  link: {
    run: runLink,
    args: 2,
    options: ['dispatch', 'remove'],
    usage: 'link <子任务编号> --dispatch <ctx_…> [--remove]'
  }
}

async function main(argv, env) {
  const { positional, options } = parseArgs(argv)
  if (options.help || positional.length === 0) {
    process.stdout.write(HELP)
    return positional.length === 0 && !options.help ? 2 : 0
  }
  const name = positional[0]
  if (!Object.hasOwn(COMMANDS, name)) {
    throw usage(
      `不认识的命令：${name}。支持 ${Object.keys(COMMANDS).join(' / ')}（--help 查看用法）`
    )
  }
  const command = COMMANDS[name]
  const extra = Object.keys(options).find((option) => !command.options.includes(option))
  if (extra) {
    throw usage(`不认识的参数：--${extra}。用 --help 查看用法`)
  }
  if (positional.length !== command.args) {
    throw usage(`用法：node task.mjs ${command.usage}（--help 查看详情）`)
  }
  await command.run(positional, options, env)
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
