// worker 处理器：数据目录用环境变量指向临时目录，绝不写真实用户文件。
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  afterEach,
  assert,
  beforeEach,
  hostError,
  mockHost,
  mountWorker,
  test,
  type MockHostOptions,
  type TestWorker
} from 'orca/testing'
import * as main from './worker'
import { errorCode } from './type-guards'
import type { Task } from './domain/task-model'
import { DATA_DIR_ENV } from './storage/task-file-store'
import { registrationOf, writeFakeRun } from './storage/task-cli-gate.fixture'

// 真实插件目录（含 bin/task.mjs）；回写脚本会被复制到临时数据目录下。
const PLUGIN_DIR = dirname(import.meta.dirname)
let dir = ''
let worker: TestWorker | undefined
let previous: string | undefined
let calls: string[][] = []
let postMark = 0

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'task-manager-worker-'))
  previous = process.env[DATA_DIR_ENV]
  process.env[DATA_DIR_ENV] = dir
  calls = []
  postMark = 0
  // 测试绝不真的执行 orca：orca 调用全部走替身。
  main.setWorkerDeps({
    pluginDir: PLUGIN_DIR,
    runOrca: async (args) => {
      calls.push(args)
      if (args[0] === 'bot') {
        return JSON.stringify({
          ok: true,
          result: {
            bots: [
              { id: '1', name: 'Chen', agent: 'claude', paused: false, specialty: '主会话' },
              { id: '2', name: 'Starting Bot', agent: 'codex', paused: true, specialty: '' }
            ],
            unreachable: []
          }
        })
      }
      // 指派不再走命令行：除读 Bot 列表外任何 orca 调用都是错。
      throw new Error(`不该执行的 orca 命令：${args.join(' ')}`)
    }
  })
  worker = await mountWorker(main)
})
afterEach(async () => {
  main.setWorkerDeps(null)
  await worker?.deactivate()
  if (previous === undefined) {
    delete process.env[DATA_DIR_ENV]
  } else {
    process.env[DATA_DIR_ENV] = previous
  }
  await rm(dir, { recursive: true, force: true })
})

/** 换一个宿主替身重新挂载 worker：测试没权限、旧版 Orca、宿主拒绝等情形。 */
async function remount(options: MockHostOptions = {}, hasHandoff = true): Promise<TestWorker> {
  await worker?.deactivate()
  const module = hasHandoff
    ? main
    : {
        ...main,
        // 旧版 Orca：宿主没有 bots.handoff（orca.host.has 答 false）。
        default: (orca: Parameters<typeof main.default>[0]) =>
          main.default({
            ...orca,
            host: {
              ...orca.host,
              has: (name: string) => name !== 'bots.handoff' && orca.host.has(name)
            }
          })
      }
  worker = await mountWorker(module, { host: mockHost(options) })
  return worker
}

/** worker 抛出的错误带 code 与中文 message。 */
function failedWith(code: string, message: string): (e: unknown) => boolean {
  return (e) => e instanceof Error && 'code' in e && e.code === code && e.message === message
}

type Handoff = { bot: string; title: string; body: string }
function handoffs(): Handoff[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: params the worker passed to bots.handoff.
  return w().host.callsOf('bots.handoff') as Handoff[]
}

function w(): TestWorker {
  if (!worker) {
    throw new Error('worker not mounted')
  }
  return worker
}

test('空数据：列表为空，不创建文件', async () => {
  const { planReviewSince, ...listed } = await w().request('tasks.list')
  assert.deepEqual(listed, { tasks: [] })
  assert.ok(planReviewSince)
  await assert.rejects(readFile(join(dir, 'tasks.json'), 'utf8'))
})

test('新建：默认中 / 待处理，key 递增，推送 tasks.changed，写入文件', async () => {
  const a = await w().request('tasks.create', {
    title: '订单导出',
    source: '张三',
    priority: 'high',
    dueDate: '2026-12-30'
  })
  assert.equal(a.key, 'T-1')
  assert.equal(a.status, 'todo')
  assert.equal(a.priority, 'high')
  assert.equal(a.createdAt, a.updatedAt)
  const b = await w().request('tasks.create', { title: '报表合计' })
  assert.equal(b.key, 'T-2')
  assert.equal(b.priority, 'medium')
  assert.deepEqual(
    w().posts.map((p) => p.event),
    ['tasks.changed', 'tasks.changed']
  )
  assert.deepEqual(w().posts[1].payload, { count: 2 })
  const onDisk = JSON.parse(await readFile(join(dir, 'tasks.json'), 'utf8'))
  assert.equal(onDisk.tasks.length, 2)
  assert.equal(onDisk.nextSeq, 3)
  assert.equal((await w().request('tasks.list')).tasks.length, 2)
})

test('校验失败：code invalid + 中文提示，不写盘', async () => {
  await assert.rejects(w().request('tasks.create', { title: '' }), (e: unknown) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    const err = e as { code?: string; message: string }
    return err.code === 'invalid' && err.message.includes('请填写标题')
  })
  await assert.rejects(
    w().request('tasks.create', { title: 'x', dueDate: '2026-13-40' }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => errorCode(e) === 'invalid'
  )
  await assert.rejects(
    w().request('tasks.create', { title: 'x', planDate: '2026-12-26', dueDate: '2026-12-25' }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => errorCode(e) === 'invalid'
  )
  await assert.rejects(readFile(join(dir, 'tasks.json'), 'utf8'))
  assert.deepEqual(w().posts, [])
})

test('更新：刷新 updatedAt，createdAt 不变；不存在的 id 报 not_found', async () => {
  const t = await w().request('tasks.create', { title: '订单导出', source: '张三' })
  await new Promise((r) => setTimeout(r, 5))
  const u = await w().request('tasks.update', {
    id: t.id,
    patch: { source: '李四', description: '补充说明' }
  })
  assert.equal(u.source, '李四')
  assert.equal(u.description, '补充说明')
  assert.equal(u.createdAt, t.createdAt)
  assert.notEqual(u.updatedAt, t.updatedAt)
  assert.equal(u.title, '订单导出')
  await assert.rejects(
    w().request('tasks.update', { id: 'nope', patch: { title: 'x' } }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => errorCode(e) === 'not_found'
  )
  await assert.rejects(
    w().request('tasks.update', { id: t.id, patch: { title: ' ' } }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => errorCode(e) === 'invalid'
  )
})

test('改状态与删除', async () => {
  const t = await w().request('tasks.create', { title: 'A' })
  const s = await w().request('tasks.setStatus', { id: t.id, status: 'doing' })
  assert.equal(s.status, 'doing')
  assert.notEqual(s.updatedAt, undefined)
  await assert.rejects(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    w().request('tasks.setStatus', { id: t.id, status: 'x' as never }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => errorCode(e) === 'invalid'
  )
  await w().request('tasks.setStatus', { id: t.id, status: 'todo' })
  assert.deepEqual(await w().request('tasks.delete', { id: t.id }), { ok: true })
  assert.deepEqual((await w().request('tasks.list')).tasks, [])
  await assert.rejects(
    w().request('tasks.delete', { id: t.id }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => errorCode(e) === 'not_found'
  )
  const next = await w().request('tasks.create', { title: 'B' })
  assert.equal(next.key, 'T-2')
})

test('数据文件损坏：list 返回错误提示，写操作被拒绝且文件不变', async () => {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(join(dir, 'tasks.json'), 'garbage', 'utf8')
  const listed = await w().request('tasks.list')
  assert.deepEqual(listed.tasks, [])
  assert.ok(listed.error?.includes('损坏'))
  await assert.rejects(
    w().request('tasks.create', { title: 'x' }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the thrown worker error carries a string code, and the invalid-input cases deliberately bypass the types.
    (e: unknown) => (e as { code?: string }).code === 'corrupt'
  )
  assert.equal(await readFile(join(dir, 'tasks.json'), 'utf8'), 'garbage')
})

test('没有被宿主拒绝的调用', async () => {
  await w().request('tasks.create', { title: 'x' })
  assert.deepEqual(w().refusals, [])
})

function newPosts(): TestWorker['posts'] {
  return w().posts.slice(postMark)
}

async function seed(status: Task['status'] = 'todo'): Promise<Task> {
  const t = await w().request('tasks.create', {
    title: '订单导出支持 Excel',
    source: '张三',
    priority: 'high',
    planDate: '2026-12-20',
    dueDate: '2026-12-25',
    description: '导出要带合计行',
    status
  })
  postMark = w().posts.length
  return t
}

test('tasks.bots：读取 orca bot list，返回名字 / 用途 / 是否暂停', async () => {
  const r = await w().request('tasks.bots')
  assert.deepEqual(r.bots, [
    { name: 'Chen', agent: 'claude', specialty: '主会话', paused: false },
    { name: 'Starting Bot', agent: 'codex', specialty: '', paused: true }
  ])
  assert.deepEqual(calls, [['bot', 'list', '--json']])
})

test('tasks.bots：orca 调用失败给中文错误', async () => {
  main.setWorkerDeps({
    pluginDir: '/p',
    runOrca: async () => {
      throw new Error('找不到 orca 命令行工具')
    }
  })
  await assert.rejects(w().request('tasks.bots'), (e: unknown) => {
    return (
      errorCode(e) === 'orca_unavailable' &&
      e instanceof Error &&
      e.message.includes('读取 Bot 列表失败')
    )
  })
})

test('指派：待处理 -> 经宿主方法发 handoff -> assignee、进行中、历史与操作记录各 1 条，推送 tasks.changed', async () => {
  const t = await seed('todo')
  const r = await w().request('tasks.assign', { id: t.id, bot: 'Chen' })
  // 发送走宿主方法 bots.handoff：不带任何发件人字段，也不执行 orca 命令行。
  assert.equal(handoffs().length, 1)
  assert.deepEqual(Object.keys(handoffs()[0]).sort(), ['body', 'bot', 'title'])
  assert.deepEqual(calls, [])
  assert.equal(handoffs()[0].bot, 'Chen')
  assert.ok(handoffs()[0].title.includes('T-1'))
  const body = handoffs()[0].body
  for (const part of [
    'T-1',
    '订单导出支持 Excel',
    '张三',
    '高',
    '2026-12-20',
    '2026-12-25',
    '导出要带合计行',
    '此消息由任务管理插件发送，插件不接收回复，进展请用下面的回写命令',
    `node '${join(dir, 'bin', 'task.mjs')}' status T-1 doing`,
    'status T-1 review',
    'status T-1 done',
    '待验收',
    '已完成'
  ]) {
    assert.ok(body.includes(part), `正文缺少：${part}\n${body}`)
  }
  assert.equal(r.assignee, 'Chen')
  assert.equal(r.status, 'doing')
  assert.equal(r.assignHistory.length, 1)
  assert.equal(r.assignHistory[0].bot, 'Chen')
  assert.equal(r.activity.length, 1)
  assert.equal(r.activity[0].action, 'assign')
  assert.deepEqual(
    newPosts().map((p) => p.event),
    ['tasks.changed']
  )
  const onDisk = JSON.parse(await readFile(join(dir, 'tasks.json'), 'utf8'))
  assert.equal(onDisk.tasks[0].assignee, 'Chen')
  assert.deepEqual(w().refusals, [])
})

test('指派：清空终端 / 会话相关环境变量后仍走宿主方法，不调用命令行', async () => {
  const names = Object.keys(process.env).filter((name) => /^ORCA_|TERMINAL|SESSION/i.test(name))
  const saved = names.map((name) => [name, process.env[name]] as const)
  for (const name of [
    'ORCA_TERMINAL_HANDLE',
    'ORCA_SESSION_ID',
    'ORCA_AGENT_SESSION_ID',
    'ORCA_PANE_KEY',
    'ORCA_TAB_ID'
  ]) {
    delete process.env[name]
  }
  for (const name of names) {
    if (name !== DATA_DIR_ENV) {
      delete process.env[name]
    }
  }
  try {
    const t = await seed('todo')
    const r = await w().request('tasks.assign', { id: t.id, bot: 'Chen' })
    assert.equal(r.assignee, 'Chen')
    assert.equal(handoffs().length, 1)
    assert.deepEqual(calls, [])
  } finally {
    for (const [name, value] of saved) {
      if (value !== undefined) {
        process.env[name] = value
      }
    }
  }
})

test('指派：非「待处理」状态保持不变，其余同上', async () => {
  const t = await seed('review')
  const r = await w().request('tasks.assign', { id: t.id, bot: 'Chen' })
  assert.equal(r.status, 'review')
  assert.equal(r.assignee, 'Chen')
  assert.equal(r.assignHistory.length, 1)
  assert.equal(r.activity.length, 1)
  assert.equal(handoffs().length, 1)
})

const FAILURES: {
  name: string
  code: string
  message: string
  options?: MockHostOptions
  hasHandoff?: boolean
  logged: string
}[] = [
  {
    name: 'Bot 不存在',
    code: 'bot_not_found',
    message: '发送失败：找不到这个 Bot',
    options: {
      results: {
        'bots.handoff': { sent: false, reason: 'bot-not-found', message: 'no bot Nobody' }
      }
    },
    logged: 'bot-not-found'
  },
  {
    name: 'Bot 已暂停',
    code: 'bot_paused',
    message: '发送失败：Bot 已暂停',
    options: {
      results: {
        'bots.handoff': { sent: false, reason: 'bot-paused', message: 'Nobody is paused' }
      }
    },
    logged: 'bot-paused'
  },
  {
    name: 'Bot 功能被关闭',
    code: 'bots_disabled',
    message: '发送失败：Bot 功能已关闭',
    options: {
      results: { 'bots.handoff': { sent: false, reason: 'bots-disabled', message: 'Bots are off' } }
    },
    logged: 'bots-disabled'
  },
  {
    name: '没有权限',
    code: 'capability_denied',
    message: '发送失败：没有权限，请在 Orca 里给插件开启「给 Bot 发消息」',
    options: { capabilities: ['storage:own'] },
    logged: 'capability_denied'
  },
  {
    name: '宿主其他失败',
    code: 'send_failed',
    message: '发送失败：Orca 没能完成发送',
    options: {
      results: {
        'bots.handoff': () => {
          throw hostError('action_failed', 'Orca could not complete this action')
        }
      }
    },
    logged: 'action_failed'
  },
  {
    name: '旧版 Orca 没有这个宿主方法',
    code: 'orca_outdated',
    message: '当前 Orca 版本不支持指派，请更新 Orca',
    hasHandoff: false,
    logged: 'bots.handoff'
  }
]

for (const failure of FAILURES) {
  test(`指派失败（${failure.name}）：中文提示，数据文件逐字不变，不推送，原因写日志`, async () => {
    const t = await seed('todo')
    const before = await readFile(join(dir, 'tasks.json'), 'utf8')
    await remount(failure.options, failure.hasHandoff ?? true)
    postMark = w().posts.length
    await assert.rejects(
      w().request('tasks.assign', { id: t.id, bot: 'Nobody' }),
      failedWith(failure.code, failure.message)
    )
    assert.equal(await readFile(join(dir, 'tasks.json'), 'utf8'), before)
    assert.deepEqual(newPosts(), [])
    assert.deepEqual(calls, [])
    assert.ok(
      w().logs.some((line) => line.includes('Nobody') && line.includes(failure.logged)),
      `日志里应有原始原因：${w().logs.join(' | ')}`
    )
  })
}

test('tasks.bots：旧版 Orca 没有发消息的宿主方法 -> orca_outdated + 中文提示；任务照常可用', async () => {
  await remount({}, false)
  await assert.rejects(
    w().request('tasks.bots'),
    failedWith('orca_outdated', '当前 Orca 版本不支持指派，请更新 Orca')
  )
  assert.deepEqual(calls, [])
  const created = await w().request('tasks.create', { title: '仍可管理' })
  assert.equal(created.key, 'T-1')
  assert.equal((await w().request('tasks.list')).tasks.length, 1)
})

test('重新指派给别的 Bot：assignee 更新，历史保留 2 条', async () => {
  const t = await seed('todo')
  await w().request('tasks.assign', { id: t.id, bot: 'A' })
  const r = await w().request('tasks.assign', { id: t.id, bot: 'B' })
  assert.equal(r.assignee, 'B')
  assert.deepEqual(
    r.assignHistory.map((h) => h.bot),
    ['A', 'B']
  )
  assert.equal(r.activity.length, 2)
  assert.equal(r.activity[1].from, 'A')
  assert.equal(r.status, 'doing')
  assert.equal(handoffs().length, 2)
})

test('指派：任务不存在 / Bot 名为空，不发送', async () => {
  await assert.rejects(
    w().request('tasks.assign', { id: 'nope', bot: 'A' }),
    (e: unknown) => errorCode(e) === 'not_found'
  )
  const t = await seed('todo')
  await assert.rejects(
    w().request('tasks.assign', { id: t.id, bot: '  ' }),
    (e: unknown) => errorCode(e) === 'invalid'
  )
  assert.deepEqual(handoffs(), [])
})

test('面板改状态 / 编辑改状态：记一条操作记录，操作人「主人」', async () => {
  const t = await seed('todo')
  const s = await w().request('tasks.setStatus', { id: t.id, status: 'doing' })
  assert.equal(s.activity.length, 1)
  assert.equal(s.activity[0].by, '主人')
  assert.equal(s.activity[0].from, 'todo')
  assert.equal(s.activity[0].to, 'doing')
  const u = await w().request('tasks.update', {
    id: t.id,
    patch: { status: 'done', title: '新标题' }
  })
  assert.equal(u.activity.length, 2)
  assert.equal(u.activity[1].to, 'done')
  const noStatus = await w().request('tasks.update', { id: t.id, patch: { source: '李四' } })
  assert.equal(noStatus.activity.length, 2)
})

test('外部改了数据文件（如回写命令）：worker 推送 tasks.changed；自己的写入不重复推送', async () => {
  const t = await seed('todo')
  // 自己写入引起的文件事件：等一会儿，不应额外推送（只有 setStatus 本身的 1 次）。
  await w().request('tasks.setStatus', { id: t.id, status: 'doing' })
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(newPosts().filter((p) => p.event === 'tasks.changed').length, 1)
  postMark = w().posts.length
  const data = JSON.parse(await readFile(join(dir, 'tasks.json'), 'utf8'))
  data.tasks[0].status = 'review'
  await writeFile(join(dir, 'tasks.json'), JSON.stringify(data, null, 2), 'utf8')
  for (let i = 0; i < 40 && newPosts().length === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.deepEqual(
    newPosts().map((p) => p.event),
    ['tasks.changed']
  )
  assert.deepEqual(newPosts()[0].payload, { count: 1 })
})

test('回写脚本复制到数据目录固定位置：内容一致；被改动后指派前恢复；消息不含插件目录', async () => {
  const t = await seed('todo')
  const fixed = join(dir, 'bin', 'task.mjs')
  const original = await readFile(join(PLUGIN_DIR, 'bin', 'task.mjs'), 'utf8')
  await mkdir(join(dir, 'bin'), { recursive: true })
  await writeFile(fixed, 'stale', 'utf8')
  await w().request('tasks.assign', { id: t.id, bot: 'A' })
  assert.equal(await readFile(fixed, 'utf8'), original)
  const body = handoffs()[0].body
  assert.ok(body.includes(fixed))
  assert.ok(!body.includes(PLUGIN_DIR))
})

test('首次读列表把固定位置的旧命令更新到新版', async () => {
  const bin = join(dir, 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'task.mjs'), 'stale', 'utf8')
  const { planReviewSince, ...listed } = await w().request('tasks.list')
  assert.deepEqual(listed, { tasks: [] })
  assert.ok(planReviewSince)
  for (const name of ['task.mjs', 'task-data.mjs', 'task-gate.mjs']) {
    assert.equal(
      await readFile(join(bin, name), 'utf8'),
      await readFile(join(PLUGIN_DIR, 'bin', name), 'utf8')
    )
  }
})

test('首次读列表时命令写不进去：列表照常返回，原因写日志', async () => {
  await seed('todo')
  // bin 是个文件，建不了目录。
  await writeFile(join(dir, 'bin'), '', 'utf8')
  assert.equal((await w().request('tasks.list')).tasks.length, 1)
  assert.ok(w().logs.some((line) => line.includes('同步回写命令失败')))
})

test('激活 worker 不写数据目录（避免 plugin test / check 写真实目录）', async () => {
  await assert.rejects(readFile(join(dir, 'bin', 'task.mjs'), 'utf8'))
})

test('回写脚本复制失败：指派报错，不发送，数据不变', async () => {
  const t = await seed('todo')
  main.setWorkerDeps({
    pluginDir: join(dir, 'no-such-plugin'),
    runOrca: async (a) => {
      calls.push(a)
      return ''
    }
  })
  const before = await readFile(join(dir, 'tasks.json'), 'utf8')
  await assert.rejects(w().request('tasks.assign', { id: t.id, bot: 'A' }), (e: unknown) => {
    return (
      errorCode(e) === 'cli_install_failed' &&
      e instanceof Error &&
      e.message.includes('状态回写命令')
    )
  })
  assert.deepEqual(handoffs(), [])
  assert.equal(await readFile(join(dir, 'tasks.json'), 'utf8'), before)
})

test('acceptance.mark：面板拿的是旧登记时 code 为 stale，没有写入', async () => {
  const task = await worker!.request('tasks.create', { title: '任务' })
  const request = {
    taskId: task.id,
    subId: null,
    ref: `q@${'c'.repeat(40)}:cases/demo`,
    products: [`orca=${'a'.repeat(40)}`],
    caseId: 'M01',
    status: 'passed' as const
  }
  let code = ''
  try {
    await worker!.request('acceptance.mark', request)
  } catch (error) {
    code = error instanceof Error && 'code' in error ? String(error.code) : String(error)
  }
  assert.equal(code, 'stale')
  assert.equal(await readdir(join(dir, 'acceptance-manual')).catch(() => null), null)
})

test('验收联动：标完最后一条即完成并推送；改回后不覆盖；截图在旧版 Orca 上 unsupported', async () => {
  const task = await w().request('tasks.create', { title: '人工验收', status: 'review' })
  const file = join(dir, 'tasks.json')
  const data = JSON.parse(await readFile(file, 'utf8'))
  const acceptance = registrationOf()
  data.tasks[0].acceptance = acceptance
  await writeFile(file, JSON.stringify(data))
  await mkdir(join(dir, 'acceptance-manual'), { recursive: true })
  const { ref, products } = acceptance
  await writeFile(
    join(dir, 'acceptance-manual', `${task.id}.json`),
    JSON.stringify({
      registrations: [{ ref, products, manual: ['M1'], manualOnly: true, marks: {} }]
    })
  )
  const listed = async (): Promise<Task> => {
    await w().request('tasks.list')
    await main.linkSettled()
    return (await w().request('tasks.list')).tasks[0]
  }
  assert.equal((await listed()).status, 'review')
  await main.linkSettled()
  const posts = w().posts.length

  await writeFile(
    join(dir, 'acceptance-manual', `${task.id}.json`),
    JSON.stringify({
      registrations: [
        {
          ref,
          products,
          manual: ['M1'],
          manualOnly: true,
          marks: {
            M1: {
              status: 'passed',
              reason: '',
              by: '主人',
              at: new Date(Date.now() + 1).toISOString()
            }
          }
        }
      ]
    })
  )
  await new Promise((r) => setTimeout(r, 5))
  const done = await listed()
  assert.equal(done.status, 'done')
  assert.equal(done.activity.at(-1)?.link?.kind, 'passed')
  assert.equal(w().posts.length, posts + 1)

  await new Promise((r) => setTimeout(r, 5))
  await w().request('tasks.setStatus', { id: task.id, status: 'review' })
  assert.equal((await listed()).status, 'review')

  // 截图：宿主没有 storage.imagesDir 时 unsupported；有时给出可直接用的 src。
  await writeFakeRun(dir, { taskId: task.id, itemId: task.id })
  const shots = join(dir, 'acceptance-runs/acc-1/evidence/demo/r1/raw/s/screenshots')
  await mkdir(shots, { recursive: true })
  await writeFile(join(shots, 'T1.png'), 'not an image')
  const input = { taskId: task.id, subId: null, runId: 'acc-1', caseId: 'T1' }
  const images = join(dir, 'images')
  const withImagesDir = async (has: boolean): Promise<TestWorker> => {
    await worker?.deactivate()
    worker = await mountWorker({
      ...main,
      default: (orca: Parameters<typeof main.default>[0]) =>
        main.default({
          ...orca,
          host: {
            ...orca.host,
            has: (name: string) => (name === 'storage.imagesDir' ? has : orca.host.has(name)),
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only stand-in for a host method newer than the generated types.
            call: (async () => ({ path: images })) as unknown as typeof orca.host.call
          }
        })
    })
    return worker
  }
  await assert.rejects(
    (await withImagesDir(false)).request('acceptance.shotImages', input),
    (e: unknown) => errorCode(e) === 'unsupported'
  )
  assert.deepEqual(await (await withImagesDir(true)).request('acceptance.shotImages', input), {
    images: [{ name: 'T1.png', error: '不是静态的 png / jpg / webp 图片' }]
  })
})
