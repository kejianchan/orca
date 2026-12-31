// 面板 <-> worker 请求契约：src/panel.tsx 与 src/worker.ts 都读它。
import type {
  AcceptanceCase,
  AcceptanceManualMark,
  AcceptanceManualStatus,
  AcceptanceProject,
  AcceptanceProjectDraft,
  AcceptanceRun,
  ShotInput,
  SubPlanFileContent,
  SubPlanList,
  SubStage,
  Task,
  TaskInput,
  TaskProgress,
  TaskStatus
} from './domain/task-model'

export type {
  AcceptanceCase,
  AcceptanceCaseStatus,
  AcceptanceManualMark,
  AcceptanceManualStatus,
  AcceptanceProject,
  AcceptanceProjectDraft,
  AcceptanceRef,
  AcceptanceResult,
  AcceptanceRun,
  AcceptanceRunState,
  AcceptanceScenario,
  AcceptanceSource,
  ActivityLink,
  DispatchState,
  DispatchView,
  PlanNotice,
  PlanReview,
  SendBackRecord,
  ShotInput,
  SubActivity,
  SubPlan,
  SubPlanFileContent,
  SubPlanList,
  SubStage,
  SubTask,
  TaskProgress,
  TaskShot
} from './domain/task-model'

export type AcceptanceStatusOutput = {
  run: AcceptanceRun | null
  /** 当前登记清单里的人工用例编号；清单读不出来（或没有合格登记）为 null。 */
  manualIds: string[] | null
  /** 编号 → 标记；没标的不出现。 */
  manual: Record<string, AcceptanceManualMark>
  /** 标记文件读不出来：提示「标记读不出来，请重新标记」。 */
  marksCorrupt: boolean
}

/** 能显示的带 src（`<Image source="data">`），不能的带原因。 */
export type ShotImage = { name: string; src: string } | { name: string; error: string }

export type SubTaskPatch = {
  title?: string
  description?: string
  status?: TaskStatus
  stage?: SubStage | null
  shots?: ShotInput[]
}

/** 详情里的一张截图：能显示的带 src（`<Image source="data">`），原图没了的带原因。 */
export type TaskShotImage =
  | { id: string; name: string; src: string }
  | { id: string; name: string; error: string }

/** 一条可补记或已补记的验收。 */
export type SyncItem = {
  dispatchId: string
  /** 派发标题，取不到为空串。 */
  title: string
  /** 作为依据的子任务。 */
  subtasks: { key: string; title: string }[]
  /** 派发结束时间（ISO），取不到为 null。 */
  endedAt: string | null
  /** 完成方式，已是显示文字：主人 / 用例全部通过 / Bot 名。 */
  doneBy: string
}

export type SyncStatus = {
  /** outdated：Orca 版本没有记录验收的接口；denied：最近一次调用因没批准权限被拒。 */
  state: 'ok' | 'outdated' | 'denied'
  pending: SyncItem[]
  backfilled: SyncItem[]
  error?: string
}

/** reason 是给人看的中文。 */
export type SyncActionResult = {
  succeeded: string[]
  failed: { dispatchId: string; reason: string }[]
}

/** 可指派的 Bot（来自 `orca bot list`）。 */
export type BotInfo = {
  name: string
  /** 底层 agent，如 claude / codex；取不到为空串。 */
  agent: string
  /** Bot 的用途说明，可能为空串。 */
  specialty: string
  /** 已暂停的 Bot：Orca 会拒绝给它发消息（指派报 bot_paused），面板建议标注或禁用。 */
  paused: boolean
}

/** 任务或子任务取消后还在跑的一条会话。 */
export type CancelledSession = {
  dispatchId: string
  /** 取不到为空串。 */
  title: string
  /** 工作区目录名。 */
  workspace: string
  startedAt: string
  /** 它派出的、还没结束的下级会话总数（含各层）。 */
  helpers: number
  /** 同一会话还关联着的、没取消没完成的子任务。 */
  alsoFor: { key: string; title: string }[]
}

/** outdated：Orca 没有停止接口；denied：没批准权限。两者都只能打开。 */
export type CancelledSessions = {
  stop: 'ok' | 'outdated' | 'denied'
  sessions: CancelledSession[]
  error?: string
}

declare module 'orca' {
  // oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declare module 声明合并只对 interface 生效
  interface PluginRequests {
    /** 全部任务；数据文件损坏时 tasks 为空并带 error。 */
    'tasks.list': {
      output: { tasks: Task[]; error?: string; planReviewSince?: string | null }
    }
    'tasks.create': { input: TaskInput; output: Task }
    'tasks.update': { input: { id: string; patch: Partial<TaskInput> }; output: Task }
    'tasks.setStatus': { input: { id: string; status: TaskStatus }; output: Task }
    /** 只能删还没开始的；否则 'started'。 */
    'tasks.delete': { input: { id: string }; output: { ok: true } }
    /** 主人登记已发版：待发布 → 已完成。任务不存在 'not_found'；状态不是「待发布」'invalid'。 */
    'tasks.release': { input: { id: string }; output: Task }
    /** 只读；任务或子任务不是「已取消」时 sessions 为空。 */
    'cancelled.sessions': {
      input: { taskId: string; subId: string | null }
      output: CancelledSessions
    }
    /** 只停当时列表里的；reason 是给人看的中文。 */
    'cancelled.stop': {
      input: { taskId: string; subId: string | null; dispatchId: string }
      /** helpersKeptOpen：设了保持打开、没停的下级会话数。 */
      output: { ok: true; helpersKeptOpen?: number } | { ok: false; reason: string }
    }
    /**
     * 实时读取 `orca bot list`；读取失败抛 code 'orca_unavailable' + 中文 message。
     * 本机 Orca 太旧、没有给 Bot 发消息的宿主方法（bots.handoff，Orca >= 1.4.319）时抛
     * code 'orca_outdated'，message 为「当前 Orca 版本不支持指派，请更新 Orca」，
     * 面板应提示更新 Orca 并禁用指派；其余任务功能不受影响。
     */
    'tasks.bots': { output: { bots: BotInfo[] } }
    /** 验收同步的两个列表；只读。outdated 时列表为空。 */
    'sync.status': { output: SyncStatus }
    /** 补记；只接受当时在待补记列表里的编号，其余在 failed 里说明。 */
    'sync.backfill': { input: { dispatchIds: string[] }; output: SyncActionResult }
    /** 撤销补记过的；只接受当时在已补记列表里的编号。 */
    'sync.undo': { input: { dispatchIds: string[] }; output: SyncActionResult }
    /**
     * 给 Bot 新开会话发 handoff。成功：assignee=bot、追加 assignHistory 与 activity，
     * 「待处理」自动转「进行中」，返回更新后的 Task，并推送 tasks.changed。
     * 经宿主方法 bots.handoff 发送，发件人是插件本身（plugin:local.task-manager），不依赖终端或会话。
     * 失败时不改任何数据，message 是简短中文，原始原因写插件日志。失败 code：
     * 'orca_outdated'（当前 Orca 版本不支持指派，请更新 Orca）、'bot_not_found'（发送失败：找不到这个 Bot）、
     * 'bot_paused'（发送失败：Bot 已暂停）、'bots_disabled'（发送失败：Bot 功能已关闭）、
     * 'capability_denied'（发送失败：没有权限，请在 Orca 里给插件开启「给 Bot 发消息」）、
     * 'send_failed'（发送失败：Orca 没能完成发送，其他原因）；
     * 另有 Bot 名为空 'invalid'、任务不存在 'not_found'、同一任务正在指派 'busy'、回写脚本准备失败 'cli_install_failed'。
     * 可重新指派给同一或别的 Bot，历史保留。
     */
    'tasks.assign': { input: { id: string; bot: string }; output: Task }
    'subtasks.create': {
      input: { taskId: string; title: string; description?: string; shots?: ShotInput[] }
      output: Task
    }
    'subtasks.update': {
      input: { taskId: string; subId: string; patch: SubTaskPatch }
      output: Task
    }
    /** 只能删待处理的；否则 'started'。 */
    'subtasks.delete': { input: { taskId: string; subId: string }; output: Task }
    /**
     * 主人直接通过没有验收用例的子任务。子任务不存在 'not_found'；已完成或已取消 'closed'；
     * 子任务或父任务登记了用例 'has_cases'。
     */
    'subtasks.pass': { input: { taskId: string; subId: string }; output: Task }
    /** 失败 code 同 tasks.assign，另有 'closed'。 */
    'subtasks.assign': { input: { taskId: string; subId: string; bot: string }; output: Task }
    /** 把派发加到 subId（不动其他子任务）；subId 为 null = 从所有子任务移除，恢复自动归类。 */
    'subtasks.link': {
      input: { taskId: string; dispatchId: string; subId: string | null }
      output: Task
    }
    /**
     * 登记的清单（不含正文），按登记顺序；未登记为 null。任务或子任务不存在 'not_found'。
     */
    'subtasks.plan': {
      input: { taskId: string; subId: string }
      output: { plan: SubPlanList | null }
    }
    /**
     * 一项的内容；part 从 0 起，只对文本分段。没有这一项 'not_found'；存档读不到 'plan_missing'；
     * part 不是整数、为负或超出段数 'invalid'。
     */
    'subtasks.planFile': {
      input: { taskId: string; subId: string; fileId: string; part?: number }
      output: SubPlanFileContent
    }
    /**
     * 用系统默认程序打开：原文件与登记内容一致时开原文件，否则开存档。不在登记里 'not_found'；
     * 文字说明或不允许打开的类型 'unsupported'；原文件与存档都读不到 'plan_missing'；
     * 系统打不开 'open_failed'。
     */
    'subtasks.openPlanFile': {
      input: { taskId: string; subId: string; fileId: string }
      output: { ok: true; opened: 'original' | 'archive' }
    }
    /**
     * 主人确认方案；version 取自 subtasks.plan。先记下确认就返回，通知在后台发，结果经 tasks.changed 推送。
     * 失败 code：'not_found'、'closed'、'stale'（看过之后又变了）、'not_submitted'（不是待确认）、
     * 'busy'（打回消息还在发）、'invalid'。
     */
    'subtasks.approvePlan': {
      input: { taskId: string; subId: string; version: string }
      output: Task
    }
    /**
     * 打回方案：消息发出去才记录，27 秒内给结论。失败 code 同上，另有 'no_assignee'、
     * 'cli_install_failed'、'not_sent'（message 带原因）、'unsure'；已发出但没记成时 message 以
     * 「已发给 Bot」开头，再点一次只补记录。意见为空或超过 2000 字 'invalid'。
     */
    'subtasks.rejectPlan': {
      input: { taskId: string; subId: string; version: string; reason: string }
      output: Task
    }
    /** 重新发「方案已确认」。没确认 'not_submitted'；已关闭 'closed'；正在发 'busy'。 */
    'subtasks.notifyPlan': { input: { taskId: string; subId: string }; output: Task }
    /** 按清单顺序；原图没了的给 error。subId 为 null = 任务本身。 */
    'shots.images': {
      input: { taskId: string; subId: string | null }
      output: { images: TaskShotImage[] }
    }
    /** 用系统看图软件打开原图。不在清单 'not_found'；原图没了 'shot_missing'；打不开 'open_failed'。 */
    'shots.open': {
      input: { taskId: string; subId: string | null; id: string }
      output: { ok: true }
    }
    /** 删掉还没保存的上传（取消表单、移除刚加的图）；不合格的忽略。 */
    'shots.discard': { input: { uploads: ShotInput[] }; output: { ok: true } }
    'tasks.progress': { input: { taskId: string }; output: TaskProgress }
    /**
     * 在 Orca 里打开派发对应的会话。失败 code：'invalid'（编号格式不对）、'orca_outdated'、
     * 'not_opened'（会话或工作区已不在）、'capability_denied'、'open_failed'（原始原因只写插件日志）。
     */
    'dispatches.open': { input: { dispatchId: string; title: string }; output: { ok: true } }
    /** 以下四个 subId 为 null = 任务本身。按清单顺序列出登记版本里的用例。 */
    'acceptance.cases': {
      input: { taskId: string; subId: string | null }
      output: {
        ref: string
        products: string[]
        projectId: string
        projectRoot: string
        cases: AcceptanceCase[]
      }
    }
    'acceptance.start': { input: { taskId: string; subId: string | null }; output: AcceptanceRun }
    /** 只返回与当前登记一致的最近一次面板验收与人工标记。 */
    'acceptance.status': {
      input: { taskId: string; subId: string | null }
      output: AcceptanceStatusOutput
    }
    /**
     * 用系统程序打开一张截图。执行编号不是当前登记最近一次执行、或文件不在重新列出的
     * 截图里 'not_found'；系统打不开 'open_failed'。
     */
    'acceptance.openShot': {
      input: {
        taskId: string
        subId: string | null
        runId: string
        caseId: string
        name: string
      }
      output: { ok: true }
    }
    /**
     * 把这条用例列出的截图复制到插件图片目录，按文件名顺序返回；内容变了 src 也变。
     * 'not_found' 同 openShot（含该用例没有截图）；宿主没有 storage.imagesDir 时 'unsupported'。
     */
    'acceptance.shotImages': {
      input: { taskId: string; subId: string | null; runId: string; caseId: string }
      output: { images: ShotImage[] }
    }
    /**
     * 打回修复：把这一轮还没打回的失败用例合成一条消息发给负责人。ref / products / runId / caseIds
     * 是面板当时显示的登记、执行与 sendBackState().pending；subId 传正在看的子任务（借用父任务
     * 用例时也传它，后台记到父任务上，子任务已完成 / 已取消时拒绝），任务自己的页面传 null。
     * 成功返回更新后的 Task（不改 status、assignee）并推送 tasks.changed。失败 code：
     * 'stale'（情况已变，含已打回）、'no_assignee'、'closed'、'busy'、'not_found'、'invalid'、
     * 'cli_install_failed'、'not_sent'（确定没发出去，message 带原因）、'unsure'（不确定有没有发出）；
     * 已发出但没记录成功时 message 以「已发给 Bot」开头。发到负责人当初指派的会话，没有则发主会话；
     * 后台 30 秒内给出结论。
     */
    'acceptance.sendBack': {
      input: {
        taskId: string
        subId: string | null
        ref: string
        products: string[]
        runId: string | null
        caseIds: string[]
      }
      output: Task
    }
    /** 没有在跑的不报错。 */
    'acceptance.stop': {
      input: { taskId: string; subId: string | null }
      output: AcceptanceStatusOutput
    }
    /**
     * 标记一条人工用例（可改标）。ref / products 为面板看到的登记，与当前登记不一致 'stale'；
     * 编号不是人工用例、状态值不对、原因超过 500 字 'invalid'。成功后推送 tasks.changed。
     */
    'acceptance.mark': {
      input: {
        taskId: string
        subId: string | null
        ref: string
        products: string[]
        caseId: string
        status: AcceptanceManualStatus
        reason?: string
      }
      output: AcceptanceStatusOutput
    }
    /** suggestions = 旧配置里有、还没保存过的项目；设置文件损坏时带 error。 */
    'acceptance.projects': {
      output: {
        projects: AcceptanceProject[]
        suggestions: AcceptanceProjectDraft[]
        home?: string
        error?: string
      }
    }
    /** 按目录或按任务的登记识别建议值，不保存。 */
    'acceptance.detect': {
      input: { root: string } | { taskId: string; subId: string | null }
      output: AcceptanceProjectDraft
    }
    /** 有 id 为修改。 */
    'acceptance.saveProject': {
      input: { id?: string; project: AcceptanceProjectDraft }
      output: AcceptanceProject
    }
    'acceptance.removeProject': { input: { id: string }; output: { ok: true } }
  }
  // oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declare module 声明合并只对 interface 生效
  interface PluginPanelEvents {
    /** 数据变化后推给所有打开的面板，让它们刷新。 */
    'tasks.changed': { count: number }
    /** 验收同步写了数据，面板据此重读 sync.status。 */
    'sync.changed': Record<string, never>
  }
}
