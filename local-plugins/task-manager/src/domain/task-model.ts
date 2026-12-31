// 任务模型：类型、常量与中文名。纯 TS，不依赖 Node / Orca。

export type TaskPriority = 'high' | 'medium' | 'low'
export type TaskStatus = 'todo' | 'doing' | 'review' | 'release' | 'done' | 'cancelled'
/** 对齐 Linear `state.type` 的状态分类。 */
export type StateCategory = 'unstarted' | 'started' | 'completed' | 'canceled'

/** 一次指派：发给了哪个 Bot、什么时候、新开的会话编号（老记录没有）。 */
export type AssignRecord = { bot: string; at: string; chatId?: string }

/** 子任务阶段：方案 / 开发 / 测试 / 审查。 */
export type SubStage = 'plan' | 'dev' | 'test' | 'review'

/** 子任务操作记录单独一套动作；父任务仍只有 assign / status（旧版会把别的判为损坏）。 */
export type SubActivityAction = 'create' | 'assign' | 'status' | 'progress'

/** 联动改状态时写：据此区分手动改动，并认出是哪份登记（引用 + 排序后的产品提交）。 */
export type ActivityLink = { kind: 'passed' | 'failed' | 'recovered'; registered: string }

/** 打回修复写在指派条目上：哪份登记、哪次执行、哪些用例。 */
export type SendBackRecord = {
  registered: string
  runId: string | null
  caseIds: string[]
  /** 打回时各人工用例的原因：改过原因才能再打回。 */
  reasons?: Record<string, string>
  /** 没发到派出它的会话时的去向与原因，记录页照原文显示。 */
  detour?: string
  /** 0.25.3 及以前写下的「发到了主会话」原因，只读。 */
  home?: 'gone' | 'none'
}

/**
 * 「验收通过」通知，写在子任务变为已完成的那条 status 记录上。
 * pending 待发；sending 已占住、正在发；sent 已发出；failed 确定没发出去、稍后重试；
 * unsure 结果不确定、不再发；none 没有负责人；void 子任务退回或同一轮已发过，作废。
 */
export type PassNotice = {
  state: 'pending' | 'sending' | 'sent' | 'failed' | 'unsure' | 'none' | 'void'
  /** 一轮 = 一次登记（引用、产品提交、登记时间）；主人直接通过为空串，每次各算一轮。 */
  round: string
  /** null = 没有验收用例。 */
  cases: { auto: number; manual: number; borrowed: boolean } | null
  bot?: string
  reason?: string
  /** 含义同 SendBackRecord。 */
  detour?: string
  home?: 'gone' | 'none'
  /** 最近一次尝试的时间。 */
  triedAt?: string
}

/** 方案确认写在阶段记录上；from / to 是当时的阶段，不改阶段。 */
export type ReviewMark = { kind: 'submit' | 'approve' | 'reject'; reason?: string; bot?: string }

/** 「方案已确认」通知的结果；at 同时用来认是哪一次发送。 */
export type PlanNotice = {
  state: 'sending' | 'sent' | 'failed' | 'unsure' | 'none'
  at: string
  bot?: string
  reason?: string
  detour?: string
}

export type PlanSubmitted = { at: string; by: string; note: string; noPrototype?: string }

/** 最近一次打回；name 是登记路径，hash 是当时内容的 SHA-256。 */
export type PlanRejected = {
  at: string
  bot: string
  reason: string
  detour?: string
  files: { id: string; name: string; hash: string }[]
}

/** 内容要经 reviewOf 检查后才能用。 */
export type PlanReview = {
  /** withdrawn = 提交后又移除到不够条件，算未提交。 */
  state: 'submitted' | 'approved' | 'rejected' | 'withdrawn'
  submitted: PlanSubmitted
  approved?: { at: string; notice: PlanNotice }
  /** 再次提交、确认后仍保留。 */
  rejected?: PlanRejected
}

export type SubActivity = {
  at: string
  by: string
  action: SubActivityAction
  from: string | null
  to: string
  note: string
  link?: ActivityLink
  sendBack?: SendBackRecord
  notice?: PassNotice
  review?: ReviewMark
}

export type SubAssignRecord = { bot: string; at: string; chatId: string }

/** 变为已完成 / 待发布时的登记；null = 当时没登记，缺少 = 旧数据。 */
export type AcceptedAs = { ref: string; products: string[]; at: string } | null

/** 登记的验收用例与待验收的提交。 */
export type AcceptanceRef = {
  /** `<QA仓库名>@<40位SHA>:cases/<用例名>` */
  ref: string
  /** 1–5 个 `<仓库名>=<40位SHA>` */
  products: string[]
  /** 登记时所在目录的绝对路径，用来认项目；0.5.0 及之前的登记没有。 */
  workdir?: string
  by: string
  at: string
}

/** 一个项目的验收设置（面板「验收设置」维护）。 */
export type AcceptanceProject = {
  id: string
  /** 项目根目录，绝对路径，不重复。 */
  root: string
  /** 用例仓库名，与登记引用 @ 前的部分一致。 */
  qaName: string
  qaPath: string
  /** 用例仓库里放用例的相对目录，最后一级是 cases。 */
  casesDir: string
  profile: string
  envFile: string
  /** 验收脚本仓库：本地路径或 http(s) 地址。 */
  runnerSource: string
  runnerSha: string
  /** 验收证据与过程文件放哪，绝对路径；空串 = 没填，用项目根目录下的 .qa/evidence。 */
  evidenceDir: string
  updatedAt: string
}

/** 识别不出的字段为空串。 */
export type AcceptanceProjectDraft = Omit<AcceptanceProject, 'id' | 'updatedAt'>

/** 方案里的一项；path 为空串 = 文字说明。 */
export type SubPlanFile = {
  id: string
  kind: 'text' | 'image'
  path: string
  by: string
  at: string
}

/**
 * 子任务登记的方案。files 缺省 = 旧的单份登记（内容在 <数据目录>/plans/<子任务 id>.md）；
 * 各项内容另存 <数据目录>/plans/<子任务 id>/。
 */
export type SubPlan = {
  /** 第一个文本项（没有则第一项）的原路径；文字登记时为空串。 */
  path: string
  /** by / at 取最近一次改动登记的。 */
  by: string
  at: string
  files?: SubPlanFile[]
}

/** 面板读到的清单（不含正文）；旧单份登记是一项，id 为 'legacy'。 */
export type SubPlanEntry = SubPlanFile & {
  openable: boolean
  /** 与上次打回时相比；没有可比的不带。 */
  change?: 'new' | 'changed' | 'same'
}

export type SubPlanList = Omit<SubPlan, 'files'> & {
  files: SubPlanEntry[]
  /** 确认、打回时原样带回，用来发现看的过程中又变了。 */
  version: string
  /** 上次打回时有、现在没了的登记路径。 */
  removed?: string[]
}

/** 单项内容：文本每段最多 60000 字，hasMore 时接着取下一段；图片给 `<Image source="data">` 的 src，显示不了给原因。 */
export type SubPlanFileContent =
  | { kind: 'text'; content: string; hasMore: boolean }
  | { kind: 'image'; src: string }
  | { kind: 'image'; reason: string }

export const PLAN_MAX_FILES = 50

/** 一张截图：原图在 <数据目录>/screenshots/<任务或子任务编号>/<file>。 */
export type TaskShot = { id: string; name: string; file: string; at: string }

/** 保存时给的一项：保留已有的，或一张刚上传的（ImageInput 的 onAdd 给的）。 */
export type ShotInput = { id: string } | { src: string; preview: string; name: string }

export const MAX_SHOTS = 20

export type SubTask = {
  id: string
  /** T-3.1，删除后不回收。 */
  key: string
  title: string
  description: string
  status: TaskStatus
  stage: SubStage | null
  /** 单独指派的 Bot；null = 跟随父任务。 */
  assignee: string | null
  assignHistory: SubAssignRecord[]
  progress: { note: string; by: string; at: string } | null
  /** 手动关联的派发编号（ctx_…）。 */
  dispatches: string[]
  acceptance: AcceptanceRef | null
  acceptedAs?: AcceptedAs
  /** 缺少或 null 为未登记。 */
  plan?: SubPlan | null
  /** 缺少 = 未提交确认。 */
  planReview?: PlanReview
  /** 缺少 = 没有截图。 */
  shots?: TaskShot[]
  activity: SubActivity[]
  createdAt: string
  updatedAt: string
}

export type AcceptanceSource = 'panel' | 'terminal' | 'local'

export type AcceptanceResult = {
  /** 这份结果对应的登记（取自结果文件），面板用来核对是否仍是当前登记。 */
  ref: string
  products: string[]
  /** 主人面板验收 / 主人终端验收 / 自测。 */
  source: AcceptanceSource
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'LOCAL_ADVISORY'
  passed: number
  failed: number
  expected: number
  /** 失败或受阻原因，最多 5 条。 */
  reasons: string[]
  runId: string
  finishedAt: string
  evidenceDir: string
}

export type AcceptanceScenario = {
  id: string
  category: string
  precondition: string
  action: string
  expected: string
}

export type AcceptanceCase = {
  id: string
  title: string
  scenario: AcceptanceScenario | null
  /** 人工用例：主人在面板逐条标记，不由脚本跑。 */
  manual: boolean
}

export type AcceptanceManualStatus = 'passed' | 'failed'

/** 人工用例的标记；没标的不出现。 */
export type AcceptanceManualMark = { status: AcceptanceManualStatus; reason: string; at: string }

export type AcceptanceCaseStatus = 'pending' | 'passed' | 'failed' | 'not_run'

/** blocked = 没跑成。 */
export type AcceptanceRunState = 'running' | 'passed' | 'failed' | 'blocked' | 'stopped'

export type AcceptanceRun = {
  runId: string
  ref: string
  products: string[]
  state: AcceptanceRunState
  cases: Record<string, { status: AcceptanceCaseStatus; reason: string }>
  passed: number
  failed: number
  total: number
  reasons: string[]
  startedAt: string
  finishedAt: string | null
  evidenceDir: string
  /** 用例编号 → 截图文件名；没有截图的编号不出现。 */
  shots?: Record<string, string[]>
}

export type DispatchState =
  | 'accepted'
  | 'handed_on'
  | 'review'
  | 'reply'
  | 'done'
  | 'failed'
  | 'running'
  | 'unknown'

export type DispatchView = {
  dispatchId: string
  /** 取不到时为空串。 */
  title: string
  state: DispatchState
  /** 仅 failed 有值。 */
  reason: string
  /** 工作区目录名。 */
  workspace: string
  /** 仅 running 有值。 */
  lastActivity: string
  reportPath: string
  startedAt: string
  endedAt: string | null
  /** true = 手动关联或沿续派继承。 */
  linked: boolean
}

export type TaskProgress = {
  subtasks: Record<string, DispatchView[]>
  unclassified: DispatchView[]
  /** 键为任务或子任务的 id；没有匹配结果的不出现。 */
  acceptance: Record<string, AcceptanceResult>
  fetchedAt: string
  /** 有值表示部分信息暂时取不到。 */
  error?: string
}

/** 操作记录的动作类型：assign 指派；status 改状态。 */
export type ActivityAction = 'assign' | 'status'

/** 一条操作记录。status：from/to 是状态值（todo…）；assign：from 是原负责 Bot（无则 null），to 是新 Bot。 */
export type ActivityEntry = {
  at: string
  /** 操作人：面板操作记「主人」，回写命令记 Bot 名或「命令行」。 */
  by: string
  action: ActivityAction
  from: string | null
  to: string
  note: string
  link?: ActivityLink
  sendBack?: SendBackRecord
}

export type Task = {
  id: string
  /** 人类可读编号 T-1、T-2…，删除不回收。 */
  key: string
  title: string
  source: string
  description: string
  priority: TaskPriority
  status: TaskStatus
  /** YYYY-MM-DD 或 null。 */
  planDate: string | null
  dueDate: string | null
  /** 第一期不在界面编辑，预留。 */
  labels: string[]
  /** 当前指派的 Bot 名；未指派为 null。 */
  assignee: string | null
  /** 历次指派，按时间先后追加；重新指派保留历史。 */
  assignHistory: AssignRecord[]
  /** 操作记录（指派、改状态），按时间先后追加。 */
  activity: ActivityEntry[]
  /** 下一个子任务序号；以下三项缺了按空处理。 */
  nextSubSeq?: number
  subtasks?: SubTask[]
  acceptance?: AcceptanceRef | null
  acceptedAs?: AcceptedAs
  /** 是否需要发版；缺少按不需要。 */
  needsRelease?: boolean
  /** 缺少 = 没有截图。 */
  shots?: TaskShot[]
  createdAt: string
  updatedAt: string
}

/** 新建 / 编辑时可填的字段。 */
export type TaskInput = {
  title: string
  source?: string
  description?: string
  priority?: TaskPriority
  status?: TaskStatus
  planDate?: string | null
  dueDate?: string | null
  needsRelease?: boolean
  /** 保存后的完整清单，按此顺序；不带表示不动。 */
  shots?: ShotInput[]
}

export type TaskFile = {
  schemaVersion: number
  nextSeq: number
  tasks: Task[]
}

export const SCHEMA_VERSION = 2

export const TASK_STATUSES: readonly TaskStatus[] = [
  'todo',
  'doing',
  'review',
  'release',
  'done',
  'cancelled'
]
export const TASK_PRIORITIES: readonly TaskPriority[] = ['high', 'medium', 'low']

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '待处理',
  doing: '进行中',
  review: '待验收',
  release: '待发布',
  done: '已完成',
  cancelled: '已取消'
}

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: '高',
  medium: '中',
  low: '低'
}

export const STATUS_CATEGORY: Record<TaskStatus, StateCategory> = {
  todo: 'unstarted',
  doing: 'started',
  review: 'started',
  release: 'started',
  done: 'completed',
  cancelled: 'canceled'
}

export const SUB_STAGES: readonly SubStage[] = ['plan', 'dev', 'test', 'review']

export const STAGE_LABELS: Record<SubStage, string> = {
  plan: '方案',
  dev: '开发',
  test: '测试',
  review: '审查'
}

export const MAX_SUBTASKS = 50

export function isSubStage(value: unknown): value is SubStage {
  return typeof value === 'string' && SUB_STAGES.some((stage) => stage === value)
}

/** 面板操作时记入操作记录的操作人。 */
export const OWNER_NAME = '主人'

export const LIMITS = { title: 200, source: 50, description: 5000, note: 500, actor: 50 } as const

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && TASK_STATUSES.some((status) => status === value)
}

export function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === 'string' && TASK_PRIORITIES.some((priority) => priority === value)
}

/** 「已完成 / 已取消」：不再计逾期，也不算「未完成」。 */
export function isClosed(status: TaskStatus): boolean {
  const category = STATUS_CATEGORY[status]
  return category === 'completed' || category === 'canceled'
}

/** 父任务与子任务上指派过的现任 Bot。 */
export function taskAssignees(task: Task): string[] {
  const bots = [task.assignee, ...(task.subtasks ?? []).map((sub) => sub.assignee)]
  return [...new Set(bots.filter((bot): bot is string => bot !== null))]
}

/** 标题只能是一行：换行与控制字符换成空格。bin/task.mjs 同样处理。 */
export function singleLine(text: string): string {
  // oxlint-disable-next-line no-control-regex -- 正是要替换控制字符
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
}

export function emptyTaskFile(): TaskFile {
  return { schemaVersion: SCHEMA_VERSION, nextSeq: 1, tasks: [] }
}
