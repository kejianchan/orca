// plan 命令的数据层：读方案文件、写存档、清理。随 task.mjs 一起复制到固定位置。
// 存档名与图片副本约定同 src/storage/plan-store.ts（改一处须同步另一处）。
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliError } from './task-data.mjs'
import { canDevelop, isClosedStatus, reviewOf, submitShortfall } from './task-plan-review.mjs'

const PLAN_MAX_FILES = 50
const SKIPPED_MAX = 50
export const PLAN_NOTE = '文字说明'
const TEXT_MAX_BYTES = 1024 * 1024
const IMAGE_MAX_BYTES = 8 * 1024 * 1024
// id 来自数据文件，可能被外部改过，不能带出 plans 目录。
const PLAN_ID = /^[A-Za-z0-9_-]{1,100}$/
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif']
// 存档扩展名白名单（同 src/domain/plan-files.ts 的可打开类型）。
const ARCHIVE_EXTENSIONS = [
  ...IMAGE_EXTENSIONS,
  'md',
  'markdown',
  'txt',
  'html',
  'htm',
  'json',
  'yaml',
  'yml',
  'csv',
  'xml',
  'svg',
  'log',
  'sql'
]
const PATH_LINE = /^(?:\/|~\/|\.\/|\.\.\/|file:\/\/|[A-Za-z]:[\\/])/
// Orca 聊天临时目录的固定命名：chat-scratch 下紧跟 32 位十六进制的会话目录。
const CHAT_SCRATCH = /[\\/]chat-scratch[\\/][0-9a-f]{32}(?:[\\/]|$)/i

/** 旧的单份登记按一项算。 */
const planItems = (plan) =>
  !plan
    ? []
    : (plan.files ?? [{ id: 'legacy', kind: 'text', path: plan.path, by: plan.by, at: plan.at }])

/** 带空白的行可能是以路径开头的说明（如「/review 请重做」）：整行确实存在才算路径。 */
function isPathLine(line) {
  if (!PATH_LINE.test(line)) {
    return false
  }
  if (!/\s/.test(line)) {
    return true
  }
  try {
    const path = line.startsWith('file://')
      ? fileURLToPath(line)
      : line.startsWith('~/')
        ? join(homedir(), line.slice(2))
        : line
    return existsSync(path)
  } catch {
    return false
  }
}

const isOnlyPaths = (text) => {
  const lines = text.split('\n').map((line) => line.trim())
  return lines.filter(Boolean).every(isPathLine)
}

/** 跳过说明最多逐个列 50 条。 */
const capSkipped = (reasons) =>
  reasons.length > SKIPPED_MAX
    ? [...reasons.slice(0, SKIPPED_MAX), `另有 ${reasons.length - SKIPPED_MAX} 个文件也跳过了`]
    : reasons

const fingerprint = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const extensionOf = (path) => extname(path).slice(1).toLowerCase()

// ---------- 输出 ----------

const planLabel = (item) => item.path || PLAN_NOTE

/** show 里的方案部分。 */
export function planLines(plan) {
  if (!plan) {
    return []
  }
  const items = planItems(plan)
  return items.length === 1
    ? [`  方案：${planLabel(items[0])}（${items[0].by}，${items[0].at}）`]
    : [
        `  方案（${items.length} 个文件）：`,
        ...items.map((f) => `    - ${planLabel(f)}（${f.by}，${f.at}）`)
      ]
}

/** plan 命令的结果说明。 */
export function planReport(key, by, result, { file, remove }) {
  const skipped = capSkipped(result.skipped).map((line) => `跳过：${line}`)
  if (!remove) {
    return [
      ...skipped,
      `已登记 ${key} 的方案（回写人：${by}），本次 ${result.written.length} 个：`,
      ...result.written.map((f) => `  ${planLabel(f)}${f.kind === 'image' ? '（图片）' : ''}`),
      `现在共 ${result.total} 个`
    ]
  }
  if (!result.had) {
    return [`${key} 没有登记方案，无需${file ? '移除' : '取消'}`]
  }
  const lines = result.missing.map((path) => `没有登记过，无需移除：${path}`)
  if (!file) {
    lines.push(`已取消 ${key} 的方案登记`)
  } else if (result.removed.length > 0) {
    lines.push(
      `已移除 ${key} 的 ${result.removed.length} 个（回写人：${by}）：`,
      ...result.removed.map((f) => `  ${planLabel(f)}`),
      result.total > 0 ? `现在共 ${result.total} 个` : `${key} 已没有登记方案`
    )
  }
  return lines
}

// ---------- 命令参数与变更 ----------

const usage = (message) => new CliError(message, 2)

export function checkPlanOptions(options) {
  const { file, text, remove, submit, note } = options
  const noPrototype = options['no-prototype']
  if (submit) {
    if (file !== undefined || text !== undefined || remove) {
      throw usage('--submit 不能和 --file / --text / --remove 一起用')
    }
    return
  }
  if (note !== undefined || noPrototype !== undefined) {
    throw usage('--note / --no-prototype 只能和 --submit 一起用')
  }
  if (text !== undefined && (file !== undefined || remove)) {
    throw usage('--text 不能和 --file / --remove 一起用')
  }
  if (file === undefined && text === undefined && !remove) {
    throw usage('请给出 --file、--text、--remove 或 --submit')
  }
  if (text !== undefined && text.trim() === '') {
    throw usage('--text 不能为空')
  }
  if (text !== undefined && isOnlyPaths(text)) {
    throw usage('--text 的内容只是本机路径，登记文件请改用 --file <路径>')
  }
}

/** 本次要追加 / 更新的内容；--remove 没有。 */
export async function readPlanChange({ file, text, remove }) {
  if (remove) {
    return { sources: [], skipped: [] }
  }
  return text === undefined ? readPlanSources(file) : { sources: [noteSource(text)], skipped: [] }
}

/** 在数据锁内按最新登记准备变更；staged 为 null 表示数据不用改。 */
export async function preparePlan(dataDir, item, { file, remove, sources, by }) {
  const items = planItems(item.plan)
  const matched = remove && file ? matchRemovals(item.plan, file) : null
  const removeIds = remove ? (matched?.ids ?? new Set(items.map((f) => f.id))) : undefined
  const summary = {
    had: Boolean(item.plan),
    removed: items.filter((f) => removeIds?.has(f.id)),
    missing: matched?.missing ?? [],
    total: 0,
    written: []
  }
  if (remove && (!item.plan || (matched && summary.removed.length === 0))) {
    // 顺手清掉没人引用的残留存档。
    const left = item.plan ? [] : await removeArchive(dataDir, item.id)
    return { summary, staged: null, left }
  }
  const staged = await stagePlan(dataDir, item.id, item.plan, { by, sources, removeIds })
  summary.total = staged.plan?.files.length ?? 0
  summary.written = staged.written
  return { summary, staged, left: [] }
}

// ---------- 提交确认 ----------

/** 每一项登记的内容都读得出来。 */
async function isReadable(dataDir, subId, plan) {
  if (!PLAN_ID.test(subId)) {
    return false
  }
  const names = await tryList(planDir(dataDir, subId))
  for (const item of planItems(plan)) {
    const name = names.find((n) => n.startsWith(versionPrefix(item)))
    const path = !plan.files
      ? mirrorPath(dataDir, subId)
      : name && join(planDir(dataDir, subId), name)
    if (!path || !(await readFile(path).catch(() => null))) {
      return false
    }
  }
  return true
}

/** 在数据锁内提交确认：返回改好的子任务；不用提交返回 null，不能提交时抛错。 */
export async function submitPlan(dataDir, item, { by, note, noPrototype, since }) {
  if (isClosedStatus(item.status)) {
    throw new CliError('子任务已关闭，不能提交方案')
  }
  if (canDevelop(item, since)) {
    return null
  }
  const shortfall = submitShortfall(planItems(item.plan), noPrototype)
  if (shortfall) {
    throw new CliError(shortfall)
  }
  if (!(await isReadable(dataDir, item.id, item.plan))) {
    throw new CliError('方案内容读不到，请重新登记')
  }
  const at = new Date().toISOString()
  const rejected = reviewOf(item)?.rejected
  const submitted = { at, by, note, ...(noPrototype ? { noPrototype } : {}) }
  // to 不能为 null：旧版会把整个数据文件判为损坏。
  const entry = {
    at,
    by,
    action: 'progress',
    from: item.stage,
    to: item.stage ?? 'plan',
    note,
    review: { kind: 'submit' }
  }
  return {
    ...item,
    planReview: { state: 'submitted', submitted, ...(rejected ? { rejected } : {}) },
    activity: [...item.activity, entry],
    updatedAt: at
  }
}

// ---------- 读方案文件 ----------

function isImage(bytes) {
  const head = bytes.subarray(0, 12).toString('latin1')
  return (
    head.startsWith('\x89PNG\r\n\x1a\n') ||
    head.startsWith('\xff\xd8\xff') ||
    head.startsWith('GIF87a') ||
    head.startsWith('GIF89a') ||
    (head.startsWith('RIFF') && head.slice(8) === 'WEBP')
  )
}

/** 能登记返回 { kind, content }，否则返回 { reason }；读不到抛系统错误。 */
async function inspectFile(path, size) {
  if (size > IMAGE_MAX_BYTES) {
    return { reason: IMAGE_EXTENSIONS.includes(extensionOf(path)) ? '图片超过 8 MB' : '超过 1 MB' }
  }
  const bytes = await readFile(path)
  if (isImage(bytes)) {
    return bytes.length > IMAGE_MAX_BYTES
      ? { reason: '图片超过 8 MB' }
      : { kind: 'image', content: bytes }
  }
  if (IMAGE_EXTENSIONS.includes(extensionOf(path))) {
    return { reason: '内容不是 png / jpg / webp / gif 图片' }
  }
  // pdf、压缩包等可能恰好能按 UTF-8 解开。
  if (
    extensionOf(path) === 'pdf' ||
    bytes.includes(0) ||
    bytes.subarray(0, 5).toString() === '%PDF-'
  ) {
    return { reason: '不支持的文件类型（只支持 UTF-8 文本和图片）' }
  }
  if (bytes.length > TEXT_MAX_BYTES) {
    return { reason: '超过 1 MB' }
  }
  let content
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return { reason: '不是 UTF-8 文本' }
  }
  return content.trim() === ''
    ? { reason: '内容为空' }
    : { kind: 'text', content: Buffer.from(content, 'utf8') }
}

/** 目录里的普通文件（相对路径排序）；跳过隐藏项、node_modules 和软链接。 */
async function listFiles(root, dir = root) {
  const found = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') {
      continue
    }
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...(await listFiles(root, path)))
    } else if (entry.isFile()) {
      found.push(path)
    }
  }
  const name = (path) => relative(root, path).split(sep).join('/')
  return dir === root ? found.sort((a, b) => (name(a) < name(b) ? -1 : 1)) : found
}

/** 返回真实路径。软链接两头任一在聊天临时目录里都不算正式方案，所以两个都查。 */
async function formalRealpath(path) {
  const real = await realpath(path)
  if (CHAT_SCRATCH.test(path) || CHAT_SCRATCH.test(real)) {
    throw new CliError(
      `不能登记 ${path}：这是聊天临时目录里的文件，不是正式方案。请登记按项目规范写的 spec 和原型；给主人看的导读、汇报留在消息里`,
      2
    )
  }
  return real
}

async function sourceOf(path, size) {
  const read = await inspectFile(path, size)
  // 登记时的真实位置：之后路径或上级目录换成软链接，打开时能认出来。
  return read.reason ? read : { ...read, path, location: fingerprint(await formalRealpath(path)) }
}

/** 读全部 --file；任何一项不合格按用法有误处理（目录里跳过的除外），此时数据还没动。 */
async function readPlanSources(files) {
  const sources = new Map()
  const skipped = []
  // 超限立即停：误给整个仓库时不能把文件全读进内存。
  const add = (path, source, given) => {
    sources.set(path, source)
    if (sources.size > PLAN_MAX_FILES) {
      throw new CliError(
        `每个子任务最多登记 ${PLAN_MAX_FILES} 项，${given} 处已超过上限，未做任何改动`,
        2
      )
    }
  }
  for (const file of files) {
    if (file === '') {
      throw new CliError('--file 不能为空', 2)
    }
    const path = resolve(file)
    try {
      const info = await stat(path)
      // 先于内容检查：临时文件不论合不合格，都报同一个原因。
      await formalRealpath(path)
      if (info.isDirectory()) {
        let usable = 0
        const reasons = []
        for (const child of await listFiles(path)) {
          const source = await sourceOf(child, (await stat(child)).size)
          if (source.reason) {
            reasons.push(`${child}（${source.reason}）`)
          } else {
            usable += 1
            add(child, source, path)
          }
        }
        if (usable === 0) {
          const detail = reasons.length > 0 ? `；已跳过：${capSkipped(reasons).join('、')}` : ''
          throw new CliError(`目录里没有可登记的文件：${path}${detail}`, 2)
        }
        skipped.push(...reasons)
      } else if (info.isFile()) {
        const source = await sourceOf(path, info.size)
        if (source.reason) {
          throw new CliError(`不能登记 ${path}：${source.reason}`, 2)
        }
        add(path, source, path)
      } else {
        throw new CliError(`--file 须是普通文件或目录：${path}`, 2)
      }
    } catch (error) {
      if (error instanceof CliError) {
        throw error
      }
      throw new CliError(`读不到方案文件：${path}（${error.code ?? error.message}）`, 2)
    }
  }
  return { sources: [...sources.values()], skipped }
}

const noteSource = (text) => ({
  path: '',
  kind: 'text',
  content: Buffer.from(text, 'utf8'),
  location: ''
})

/** --remove --file 的匹配：同一路径，或该目录下的全部；返回要移除的编号与没匹配上的参数。 */
function matchRemovals(plan, files) {
  const items = planItems(plan)
  const ids = new Set()
  const missing = []
  for (const file of files) {
    const path = resolve(file)
    const under = path.endsWith(sep) ? path : `${path}${sep}`
    let hits = items.filter((item) => item.path === path)
    if (hits.length === 0) {
      hits = items.filter((item) => item.path.startsWith(under))
    }
    if (hits.length === 0 && file === PLAN_NOTE) {
      hits = items.filter((item) => item.path === '')
    }
    if (hits.length === 0) {
      missing.push(file)
    }
    for (const item of hits) {
      ids.add(item.id)
    }
  }
  return { ids, missing }
}

// ---------- 存档 ----------

const planDir = (dataDir, subId) => join(dataDir, 'plans', subId)
const mirrorPath = (dataDir, subId) => join(dataDir, 'plans', `${subId}.md`)
const versionPrefix = (item) => `${item.id}.${fingerprint(item.at)}.`

/** 清理用：删不掉返回路径，不抛错。 */
const tryRemove = (path, recursive = false) =>
  rm(path, { force: true, recursive }).then(
    () => null,
    () => path
  )

const tryList = (dir) => readdir(dir).catch(() => [])

/** 面板记下的图片目录（宿主给的），命令靠它清理显示副本；没有就没有副本。 */
async function imageCopyDir(dataDir, subId) {
  try {
    const { dir } = JSON.parse(await readFile(join(dataDir, 'plan-images.json'), 'utf8'))
    return typeof dir === 'string' && dir ? join(dir, 'plans', subId) : null
  } catch {
    return null
  }
}

/** 删掉全部存档与图片副本；返回没删掉的路径。 */
async function removeArchive(dataDir, subId) {
  if (!PLAN_ID.test(subId)) {
    return []
  }
  const copies = await imageCopyDir(dataDir, subId)
  const left = [
    await tryRemove(mirrorPath(dataDir, subId)),
    await tryRemove(planDir(dataDir, subId), true),
    copies && (await tryRemove(copies, true))
  ]
  return left.filter(Boolean)
}

/** 数据写成功后：清掉登记里已没有的版本和过期的图片副本。 */
async function prune(dataDir, subId, items, staleIds) {
  if (items.length === 0) {
    return removeArchive(dataDir, subId)
  }
  const left = []
  const dir = planDir(dataDir, subId)
  for (const name of await tryList(dir)) {
    if (!items.some((item) => name.startsWith(versionPrefix(item)))) {
      left.push(await tryRemove(join(dir, name)))
    }
  }
  const copies = await imageCopyDir(dataDir, subId)
  for (const name of copies ? await tryList(copies) : []) {
    if (staleIds.some((id) => name.startsWith(`${id}.`))) {
      left.push(await tryRemove(join(copies, name)))
    }
  }
  return left.filter(Boolean)
}

/** 旧版面板读的 <子任务 id>.md：第一个文本项，没有文本项写清单；内容读不到返回 null（保持原样）。 */
async function mirrorContent(dataDir, subId, items, written) {
  const main = items.find((item) => item.kind === 'text')
  if (!main) {
    return `本方案没有文本文件，登记的文件：\n\n${items.map((item) => `- ${item.path}`).join('\n')}\n`
  }
  if (written.has(main.id)) {
    return written.get(main.id)
  }
  const dir = planDir(dataDir, subId)
  const name = (await tryList(dir)).find((n) => n.startsWith(versionPrefix(main)))
  return name ? readFile(join(dir, name)).catch(() => null) : null
}

/** 新登记的时间不与现有各项相同：存档版本名由它决定。 */
function freshTime(items) {
  let time = Date.now()
  while (items.some((item) => item.at === new Date(time).toISOString())) {
    time += 1
  }
  return new Date(time).toISOString()
}

const newItemId = () => `f_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`

/** 追加 / 更新 sources 后的清单，以及要新写的存档。 */
async function merge(dataDir, subId, plan, { sources, by, at }) {
  const items = [...planItems(plan)]
  const writes = []
  for (const source of sources) {
    const index = items.findIndex((item) => item.path === source.path)
    const id = index === -1 ? newItemId() : items[index].id
    const item = { id, kind: source.kind, path: source.path, by, at }
    items[index === -1 ? items.length : index] = item
    writes.push({ item, content: source.content, location: source.location })
  }
  // 旧单份登记保留下来时，把它的正文转成单独的存档。
  const legacy =
    plan && !plan.files ? items.find((item) => item.at === plan.at && item.id === 'legacy') : null
  if (legacy) {
    let content = null
    try {
      content = await readFile(mirrorPath(dataDir, subId))
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error
      }
    }
    if (content) {
      writes.push({ item: legacy, content, location: '' })
    }
  }
  return { items, writes }
}

/**
 * 按一次登记或移除准备新的 plan：新版本存档先写好（不覆盖旧版本）。
 * 数据写成功后 commit 落位旧版镜像、prune 清理；最后总要 discard（未 commit 时撤掉新文件）。
 */
async function stagePlan(dataDir, subId, plan, change) {
  if (!PLAN_ID.test(subId)) {
    throw new CliError('子任务内部编号异常，无法保存方案')
  }
  const { by, removeIds } = change
  const at = freshTime(planItems(plan))
  const dir = planDir(dataDir, subId)
  const mirror = mirrorPath(dataDir, subId)
  const tmp = `${mirror}.${process.pid}.tmp`
  const created = []
  let madeDir = false
  let committed = false
  let mirrored = false
  const failed = (error) => new CliError(`保存方案失败：${error.message}`)
  const discard = async () => {
    await tryRemove(tmp)
    if (!committed) {
      await Promise.all(created.map((path) => tryRemove(path)))
      if (madeDir) {
        await rmdir(dir).catch(() => {})
      }
    }
  }
  try {
    const { items, writes } = removeIds
      ? { items: planItems(plan).filter((item) => !removeIds.has(item.id)), writes: [] }
      : await merge(dataDir, subId, plan, { sources: change.sources, by, at })
    if (items.length > PLAN_MAX_FILES) {
      throw new CliError(
        `每个子任务最多登记 ${PLAN_MAX_FILES} 项，本次之后会有 ${items.length} 项，未做任何改动`,
        2
      )
    }
    if (writes.length > 0) {
      madeDir = Boolean(await mkdir(dir, { recursive: true }))
    }
    for (const { item, content, location } of writes) {
      const extension = ARCHIVE_EXTENSIONS.includes(extensionOf(item.path))
        ? extensionOf(item.path)
        : item.path === ''
          ? 'md'
          : item.kind === 'image'
            ? 'bin'
            : 'txt'
      const path = join(dir, `${versionPrefix(item)}${location || '0'}.${extension}`)
      created.push(path)
      await writeFile(path, content)
    }
    if (items.length > 0) {
      const written = new Map(writes.map((w) => [w.item.id, w.content]))
      const content = await mirrorContent(dataDir, subId, items, written)
      if (content !== null) {
        await mkdir(join(dataDir, 'plans'), { recursive: true })
        await writeFile(tmp, content)
        mirrored = true
      }
    }
    const main = items.find((item) => item.kind === 'text') ?? items[0]
    const staleIds = planItems(plan)
      .filter((old) => !items.includes(old))
      .map((old) => old.id)
    return {
      plan: main ? { path: main.path, by, at, files: items } : null,
      written: writes.filter((w) => w.item.at === at).map((w) => w.item),
      commit: async () => {
        if (mirrored) {
          await rename(tmp, mirror).catch((error) => {
            throw failed(error)
          })
        }
        committed = true
      },
      prune: () => prune(dataDir, subId, items, staleIds),
      discard
    }
  } catch (error) {
    await discard()
    throw error instanceof CliError ? error : failed(error)
  }
}
