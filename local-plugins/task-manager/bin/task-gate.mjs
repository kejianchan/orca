// 改为「已完成」「待发布」前的检查（发版规则与验收用例），只读面板的执行记录。随 task.mjs 一起复制到固定位置。
// 判定与面板一致（src/integration/acceptance-runs.ts 的 listRuns / probeRun / readRun、
// src/domain/acceptance-run.ts 的 judgeRun；改那边时必须同步改这里，src/storage/task-cli-gate.test.ts 逐项对照）。
import { execFile } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

// 0 = 权威通过，3 = 本地判定通过。
const PASS_EXIT_CODES = [0, 3]
const OUTCOMES = ['PASS', 'FAIL', 'BLOCKED']

const NO_REGISTRATION =
  '还没有登记验收用例。请先登记，再请主人在面板点「开始验收」；不需要用例的，由主人在面板手动修改'
const NEVER_RUN = '当前登记的用例还没有在面板跑过（重新登记后要重新跑）。请主人在面板点「开始验收」'
const RUNNING = '最近一次验收还没有结束。请等它跑完'
const STOPPED = '最近一次验收被停止了。请主人在面板重新验收'
const BLOCKED = '最近一次验收没跑成。请主人在面板查看原因后重新验收'
const notAllPassed = (passed, total) =>
  `最近一次验收没有全部通过（通过 ${passed}/${total}）。请修好后重新登记，再请主人在面板验收`

const MARKS_CORRUPT = '人工用例的标记读不出来。请主人在面板的用例页重新标记'
const NEVER_MARKED = '人工用例还没有标记。请主人在面板的用例页逐条查看并标记'
// 同 src/integration/acceptance-manual-store.ts：id 不能带出 acceptance-manual 目录。
const ITEM_ID = /^[A-Za-z0-9_-]{1,100}$/
// 同 src/domain/acceptance.ts。
const REF = /^([a-z0-9][a-z0-9_-]*)@([0-9a-f]{40}):cases\/([a-z0-9][a-z0-9-]*)$/

// ps 与 git 都在 tasks.json 的锁内执行：合计要明显小于锁的 30 秒过期时间和别人 10 秒的等锁时间。
const EXEC_TIMEOUT_MS = 4000
const EXEC_LIMITS = { timeout: EXEC_TIMEOUT_MS, killSignal: 'SIGKILL' }
// 执行目录名 acc-<14 位开始时间>-<随机>（见 acceptance-runner.ts）。
const RUN_DIR = /^acc-(\d{14})-/

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v) => (typeof v === 'string' ? v : '')

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

const isRunRecord = (v) =>
  isRecord(v) &&
  ['runId', 'taskId', 'itemId', 'caseName', 'ref', 'startedAt'].every(
    (name) => typeof v[name] === 'string'
  ) &&
  typeof v.pid === 'number' &&
  Array.isArray(v.products) &&
  Array.isArray(v.cases) &&
  (v.evidenceRoot === undefined || typeof v.evidenceRoot === 'string')

const productKey = (products) => [...products].sort().join(' ')
// 同 src/domain/acceptance.ts：验收脚本拿到和写出的引用可能在 cases/ 前带上级目录。
const shortRef = (ref) =>
  text(ref).replace(/^([^:]*:)(?:[a-z0-9._-]+\/)+(?=cases\/[a-z0-9][a-z0-9-]*$)/, '$1')

/**
 * 读一遍执行目录：run.json 合格的给 record；缺失、读不出来的给启动前写下的 request.json。
 * 插件后台一轮要判很多份登记，自己记住这里的结果再传给 checkGate，目录只读一遍。
 */
export async function scanRuns(root) {
  let names
  try {
    names = await readdir(root)
  } catch (error) {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  }
  return Promise.all(
    names.map(async (name) => {
      const record = await readJson(join(root, name, 'run.json'))
      if (isRunRecord(record)) {
        return { record }
      }
      const stamp = RUN_DIR.exec(name)?.[1]
      return { stamp, request: stamp ? await readJson(join(root, name, 'request.json')) : null }
    })
  )
}

/**
 * 与当前登记完全一致的执行里最近开始的一次，没有则 record 为 undefined。
 * lost = 本任务同一登记有更新的一次（或同一秒分不出先后）而 run.json 缺失、读不出来：不能退回用更早的结果。
 */
export async function latestRun(root, taskId, itemId, acceptance, scan = scanRuns) {
  const entries = await scan(root)
  const products = productKey(acceptance.products)
  const isCurrent = (v) => shortRef(v.ref) === acceptance.ref && productKey(v.products) === products
  const records = []
  const lostAt = []
  // 旧版 request.json 没写归属，认不出是谁的，仍算在本任务头上。
  const isOthers = (v) =>
    typeof v.taskId === 'string' &&
    typeof v.itemId === 'string' &&
    (v.taskId !== taskId || v.itemId !== itemId)
  for (const { record, stamp, request } of entries) {
    if (record) {
      if (record.taskId === taskId && record.itemId === itemId && isCurrent(record)) {
        records.push(record)
      }
    } else if (
      // 靠 request.json 认任务和登记；它也读不出来的无法认领。
      isRecord(request) &&
      isStrings(request.products) &&
      isCurrent(request) &&
      !isOthers(request)
    ) {
      lostAt.push(stamp)
    }
  }
  const record = records.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  const seen = record ? record.startedAt.replace(/\D/g, '').slice(0, 14) : ''
  return { record, lost: lostAt.some((stamp) => stamp >= seen) }
}

/** 进程号可能被复用，只认命令行带本次编号的进程组（同 acceptance-process.ts 的 isRunAlive）。 */
function isRunAlive(pid, runId) {
  return new Promise((resolve, reject) => {
    execFile(
      'ps',
      ['-A', '-ww', '-o', 'pgid=,stat=,command='],
      { ...EXEC_LIMITS, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error)
          return
        }
        resolve(
          stdout.split('\n').some((line) => {
            const match = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line)
            return Boolean(
              match &&
              !match[2].startsWith('Z') &&
              Number(match[1]) === pid &&
              match[3].includes(runId)
            )
          })
        )
      }
    )
  })
}

/** 停止标记、是否在跑、退出记录（同 probeRun）。 */
async function probeRun(dir, record) {
  const stopping = await readJson(join(dir, 'stopping.json'))
  const stopped = await readJson(join(dir, 'stopped.json'))
  const readExit = () => readJson(join(dir, 'exit.json'))
  let exit = await readExit()
  let alive = false
  if (!stopped && (stopping || !exit)) {
    alive = await isRunAlive(record.pid, record.runId)
    if (!alive && !exit) {
      // 脚本可能刚好在两次读取之间记下退出码并结束。
      exit = await readExit()
    }
  }
  const marker = stopped ?? (alive ? null : stopping)
  return {
    stopped: isRecord(marker),
    running: !marker && alive && (!exit || Boolean(stopping)),
    code: isRecord(exit) && typeof exit.code === 'number' ? exit.code : null
  }
}

/** result.json 的引用、产品提交与执行记录一致，且带合法的 outcome。 */
function isResultOf(json, record) {
  if (
    !isRecord(json) ||
    shortRef(json.acceptance_ref) !== record.ref ||
    !OUTCOMES.includes(json.outcome)
  ) {
    return false
  }
  const found = Array.isArray(json.product_commits) ? json.product_commits : []
  return (
    found.length === record.products.length &&
    productKey(found.map((p) => (isRecord(p) ? `${text(p.repo)}=${text(p.sha)}` : ''))) ===
      productKey(record.products)
  )
}

/** Runner 启动后打印的本次编号。输出里混有被测代码的内容：只认第一行，格式合格才用。 */
async function runnerId(dir, caseName) {
  const output = await readFile(join(dir, 'output.log'), 'utf8').catch(() => '')
  const id = /^run_id=(\S*)/m.exec(output)?.[1] ?? ''
  return new RegExp(`^${caseName}-\\d{14}-[0-9a-f]+$`).test(id) ? id : null
}

/**
 * 这次执行的证据目录（权威执行与本地执行两种布局）。记了 evidenceRoot 的写在多次执行共用的目录里，
 * 只认 Runner 编号那一份；没记的旧记录在执行目录 evidence/ 下。面板同用这一份。
 */
export async function evidenceRuns(dir, record) {
  const shared = record.evidenceRoot
  const own = shared ? await runnerId(dir, record.caseName) : null
  if (shared && !own) {
    return []
  }
  const base = shared || join(dir, 'evidence')
  const found = await Promise.all(
    [join(base, record.caseName), join(base, '_local', record.caseName)].map(async (root) =>
      (await readdir(root, { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isDirectory() && (!shared || e.name === own))
        .map((e) => join(root, e.name))
    )
  )
  return found.flat()
}

async function findResult(dir, record) {
  for (const evidence of await evidenceRuns(dir, record)) {
    const json = await readJson(join(evidence, 'result.json'))
    if (isResultOf(json, record)) {
      return json
    }
  }
  return null
}

/** 清单里通过的条数；同一编号出现多次时失败优先。 */
function passedCount(cases, result) {
  const passed = new Map()
  for (const suite of Array.isArray(result.suites) ? result.suites : []) {
    for (const t of isRecord(suite) && Array.isArray(suite.tests) ? suite.tests : []) {
      if (isRecord(t)) {
        const id = text(t.id)
        passed.set(id, t.status === 'passed' && passed.get(id) !== false)
      }
    }
  }
  return cases.filter((item) => passed.get(item.id)).length
}

const isStrings = (v) => Array.isArray(v) && v.every((item) => typeof item === 'string')

// 以下校验与匹配同 src/domain/acceptance-manual.ts。
const isMark = (v) =>
  isRecord(v) &&
  (v.status === 'passed' || v.status === 'failed') &&
  ['reason', 'by', 'at'].every((name) => typeof v[name] === 'string')

const isRegistration = (v) =>
  isRecord(v) &&
  typeof v.ref === 'string' &&
  isStrings(v.products) &&
  isStrings(v.manual) &&
  (v.manualOnly === undefined || typeof v.manualOnly === 'boolean') &&
  isRecord(v.marks) &&
  Object.values(v.marks).every(isMark)

/** 这份登记的标记条目；没有返回 undefined，标记文件读不出来返回 null。 */
async function readMarks(dataDir, itemId, acceptance) {
  if (!ITEM_ID.test(itemId)) {
    return undefined
  }
  let file
  try {
    file = JSON.parse(await readFile(join(dataDir, 'acceptance-manual', `${itemId}.json`), 'utf8'))
  } catch (error) {
    return error.code === 'ENOENT' ? undefined : null
  }
  if (
    !isRecord(file) ||
    !Array.isArray(file.registrations) ||
    !file.registrations.every(isRegistration)
  ) {
    return null
  }
  return file.registrations.find(
    (r) => r.ref === acceptance.ref && productKey(r.products) === productKey(acceptance.products)
  )
}

/** 人工用例没全部标为通过的原因；全部通过返回 null。 */
function markReason(ids, entry) {
  const marks = entry?.marks ?? {}
  const open = ids.flatMap((id) => {
    const status = Object.hasOwn(marks, id) ? marks[id].status : null
    return status === 'passed' ? [] : [`${id}（${status === 'failed' ? '失败' : '没标'}）`]
  })
  return open.length === 0
    ? null
    : `还有人工用例没通过：${open.join('、')}。请主人在面板的用例页查看并标记`
}

/** 没有执行记录：只有人工用例的清单看标记文件，其余按没跑过。 */
async function unrunReason(dataDir, itemId, acceptance) {
  const entry = await readMarks(dataDir, itemId, acceptance)
  if (entry === null) {
    return MARKS_CORRUPT
  }
  if (!entry?.manualOnly || entry.manual.length === 0) {
    return NEVER_RUN
  }
  return entry.manual.some((id) => Object.hasOwn(entry.marks, id))
    ? markReason(entry.manual, entry)
    : NEVER_MARKED
}

const gitBlob = (repo, object) =>
  new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-C', repo, 'cat-file', 'blob', object],
      { ...EXEC_LIMITS, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    )
  })

/** 旧版写的执行记录没有人工用例编号：按它记下的用例仓库读登记提交的清单；读不出来抛错。 */
async function manifestManualIds(dir, ref) {
  const [, repo, sha, caseName] = REF.exec(ref) ?? []
  const repos = await readJson(join(dir, 'repos.json'))
  if (!sha || !isRecord(repos) || typeof repos[repo] !== 'string') {
    throw new Error('执行记录里没有用例仓库位置')
  }
  const manifest = JSON.parse(await gitBlob(repos[repo], `${sha}:cases/${caseName}/manifest.json`))
  const manual = isRecord(manifest) ? (manifest.manual === undefined ? [] : manifest.manual) : null
  if (!Array.isArray(manual) || !manual.every((item) => isRecord(item) && text(item.id))) {
    throw new Error('清单格式不对')
  }
  return manual.map((item) => item.id)
}

/** 这次执行对应清单里的人工用例是否全部标为通过。 */
async function manualReason(dataDir, itemId, acceptance, dir, record) {
  const ids = record.manual === undefined ? await manifestManualIds(dir, record.ref) : record.manual
  if (!isStrings(ids)) {
    return BLOCKED
  }
  if (ids.length === 0) {
    return null
  }
  const entry = await readMarks(dataDir, itemId, acceptance)
  return entry === null ? MARKS_CORRUPT : markReason(ids, entry)
}

/** 这份登记没通过的原因（先自动用例，再人工用例）；通过返回 null。 */
async function runReason(dataDir, taskId, itemId, acceptance, scan) {
  const root = join(dataDir, 'acceptance-runs')
  const { record, lost } = await latestRun(root, taskId, itemId, acceptance, scan)
  if (lost) {
    return BLOCKED
  }
  if (!record) {
    return unrunReason(dataDir, itemId, acceptance)
  }
  if (!record.cases.every((item) => isRecord(item) && typeof item.id === 'string')) {
    return BLOCKED
  }
  const dir = join(root, record.runId)
  const { stopped, running, code } = await probeRun(dir, record)
  if (stopped) {
    return STOPPED
  }
  if (running) {
    return RUNNING
  }
  const result = await findResult(dir, record)
  const total = record.cases.length
  if (!result || code === null || result.outcome === 'BLOCKED' || total === 0) {
    return BLOCKED
  }
  // 证据自检在 result.json 之后：没过时只有退出码能看出来。
  if (result.outcome === 'PASS' && !PASS_EXIT_CODES.includes(code)) {
    return BLOCKED
  }
  const passed = passedCount(record.cases, result)
  return result.outcome === 'PASS' && passed === total
    ? manualReason(dataDir, itemId, acceptance, dir, record)
    : notAllPassed(passed, total)
}

/** 删除相关的拒绝原因（能删返回 null）；与 src/domain/task-delete.ts 一致（改这里时必须同步改那边）。 */
export function deleteRefusal(task, item) {
  if (item.status !== 'todo') {
    return item.status === 'cancelled'
      ? '已取消的任务保留记录，不能删除'
      : '已开始的任务不能删除，请改为已取消'
  }
  const started = item === task ? (task.subtasks ?? []).filter((s) => s.status !== 'todo') : []
  return started.length === 0
    ? null
    : `有子任务已开始或已取消（${started.map((s) => s.key).join('、')}），不能删除`
}

/** 不能建子任务的原因；能建返回 null。与 src/domain/subtask-rules.ts、task-release.ts 一致（改这里时必须同步改那边）。 */
export function subtaskAddRefusal(task) {
  if (task.status === 'cancelled') {
    return '任务已取消，请先改回进行中'
  }
  if (task.status !== 'done') {
    return null
  }
  const statusLog = task.activity.filter(
    (entry) => entry.action === 'status' && entry.from !== entry.to
  )
  const last = statusLog.at(-1)
  return task.needsRelease || (last?.from === 'release' && last.to === 'done')
    ? '任务已发布，不能再建子任务，请新建任务'
    : null
}

/** 待发布、已完成的任务添了子任务：改回进行中并记一条（与 src/domain/subtask-rules.ts 一致）。 */
export function reopenForSubtask(task, subKey, by, now) {
  if (task.status !== 'done' && task.status !== 'release') {
    return task
  }
  const note = `新建子任务 ${subKey}，自动改为进行中`
  const entry = { at: now, by, action: 'status', from: task.status, to: 'doing', note }
  return { ...task, status: 'doing', activity: [...task.activity, entry] }
}

/** 发版相关的拒绝（先于子任务与用例检查）；status 为 done 或 release，不拦返回 null。 */
export function releaseRefusal(task, item, status) {
  if (status === 'release') {
    if (item !== task) {
      return '子任务没有「待发布」，用例全部通过后请改为 done（已完成）'
    }
    return task.needsRelease
      ? null
      : `${task.key} 不需要发版，用例全部通过后请直接改为 done（已完成）`
  }
  if (item !== task || !task.needsRelease) {
    return null
  }
  return task.status === 'release'
    ? `${task.key} 正在「待发布」，请等主人发版后在面板点「发版」`
    : `${task.key} 需要发版，不能直接改为「已完成」。用例全部通过后请改为 release（待发布），主人发版并登记后才算完成`
}

/**
 * item（task 本身或它的子任务）能否改为已完成 / 待发布：能返回 null，否则返回原因。
 * 父任务先看子任务；没登记的父任务有子任务都完成即可。子任务没登记时用父任务的登记和父任务的执行记录。
 */
export async function checkGate(dataDir, task, item, scan) {
  if (item === task) {
    const open = (task.subtasks ?? []).filter(
      (s) => s.status !== 'done' && s.status !== 'cancelled'
    )
    if (open.length > 0) {
      return `还有子任务没完成：${open.map((s) => s.key).join('、')}`
    }
    // 全部取消不算完成。
    if (!task.acceptance && task.subtasks?.some((s) => s.status === 'done')) {
      return null
    }
  }
  const source = item.acceptance ? item : task.acceptance ? task : null
  if (!source) {
    return NO_REGISTRATION
  }
  // 读记录或查进程出错一律按没跑成，不放行。
  const reason = await runReason(dataDir, task.id, source.id, source.acceptance, scan).catch(
    () => BLOCKED
  )
  return reason === null || source === item
    ? reason
    : `（用父任务 ${task.key} 登记的用例）${reason}`
}
