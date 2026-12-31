// 指派给 Bot 的 handoff 消息：纯函数，不依赖 Node / Orca。
import { canDevelop } from '../../bin/task-plan-review.mjs'
import { evidenceLines, type EvidencePlaces } from './evidence-note'
import { shellQuote } from './shell-quote'
import { safeShots } from './shot-names'
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  isClosed,
  singleLine,
  type SubTask,
  type Task,
  type TaskShot
} from './task-model'

export { shellQuote }

type Context = {
  bot: string
  scriptPath: string
  /** 方案确认的启用时间；没有则都当作要确认。 */
  planSince?: string | null
  evidence?: EvidencePlaces
  /** 截图的绝对路径；不带 file 是文件夹。 */
  shotPath?: (key: string, file?: string) => string
}

// 宿主还拒绝零宽、双向控制等不可见字符（区间同 Orca 的 isPluginPlainLine），主题里直接去掉。
const INVISIBLE_RANGES = [
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x2800, 0x2800],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff]
]

export const isVisible = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0
  return !INVISIBLE_RANGES.some(([low, high]) => code >= low && code <= high)
}

export function headline(raw: string): string {
  const title = [...singleLine(raw)].filter(isVisible).join('')
  return title.length > 80 ? `${title.slice(0, 80)}…` : title
}

export const subjectOf = (key: string, raw: string): string => `任务 ${key}：${headline(raw)}`

/** 整条消息最多列的截图张数，超过的只写所在文件夹。 */
const MAX_LISTED_SHOTS = 100
/** 宿主 bots.handoff 的正文上限。 */
const BODY_MAX = 65_536

type ShotSection = (
  item: { key: string; shots?: TaskShot[] },
  heading: string,
  indent?: string
) => string[]

/** 一条消息里各段截图共用张数上限；没有可列的返回空，消息不变。 */
function shotSections({ shotPath }: Context, limit: number): ShotSection {
  let left = limit
  return (item, heading, indent = '') => {
    const shots = safeShots(item.key, item.shots)
    if (!shotPath || shots.length === 0) {
      return []
    }
    const listed = shots.slice(0, left)
    left -= listed.length
    const lines = listed.map((shot) => {
      // oxlint-disable-next-line no-control-regex -- 正是要去掉控制字符
      const name = [...shot.name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '')]
        .filter(isVisible)
        .join('')
      return `- ${shotPath(item.key, shot.file)}（${name}）`
    })
    const rest = shots.length - listed.length
    if (rest > 0) {
      lines.push(`- 另有 ${rest} 张，见文件夹 ${shotPath(item.key)}`)
    }
    return [heading, ...lines].map((line) => `${indent}${line}`)
  }
}

/** 超过宿主上限时少列几张截图；一张都不列还超，就整段不写。 */
function fitShots(context: Context, build: (shots: ShotSection) => string): string {
  for (let limit = MAX_LISTED_SHOTS; limit >= 0; limit -= 1) {
    const body = build(shotSections(context, limit))
    if (body.length <= BODY_MAX) {
      return body
    }
  }
  return build(() => [])
}

function subtaskLine(sub: SubTask, task: Task, bot: string): string {
  const owner = sub.assignee
    ? sub.assignee === bot
      ? `负责人：${bot}（你）`
      : `负责人：${sub.assignee}（由对方负责，不要做）`
    : task.assignee && task.assignee !== bot
      ? `负责人：跟随父任务（${task.assignee}）`
      : '负责人：跟随父任务'
  return `- ${sub.key} [${STATUS_LABELS[sub.status]}] ${sub.title}　${owner}`
}

export function commands(context: Context): { script: string; by: string } {
  return {
    script: `node ${shellQuote(context.scriptPath)}`,
    by: `--by ${shellQuote(context.bot)}`
  }
}

const DONE_RULE = '主人在面板跑过验收且全部通过后才能改，否则命令会拒绝'

const parentRule = (label: string): string =>
  `子任务全部完成后会自动${label}，一般不用手动改；没有子任务或本任务登记了用例时，${DONE_RULE}`

/** parent：这个编号是父任务；needsRelease：它需要发版，通过后进「待发布」。 */
function statusCommands(
  id: string,
  context: Context,
  parent = false,
  needsRelease = false
): string[] {
  const { script, by } = commands(context)
  const finish = needsRelease
    ? [
        `- 改为「待发布」（${parentRule('变成待发布')}）：${script} status ${id} release --note "验收通过" ${by}`,
        '- 「已完成」由主人发版后在面板点「发版」登记，不要对这个任务用 done。'
      ]
    : [
        `- 改为「已完成」（${parent ? parentRule('完成') : DONE_RULE}）：${script} status ${id} done --note "验收通过" ${by}`
      ]
  return [
    `- 开工时：${script} status ${id} doing --note "开始处理" ${by}`,
    `- 交付时改为「待验收」：${script} status ${id} review --note "已交付：<一句话说明交付了什么>" ${by}`,
    ...finish
  ]
}

const REGISTER_EXAMPLES = 3
const ANY_ID = '<子任务编号>'
const REST_HINT = '  其余子任务照此按各自编号登记。'

function planCommands(ids: string[], rest: boolean, context: Context): string[] {
  const { script, by } = commands(context)
  return [
    '- 登记方案（方案定稿或改动后）：只登记正式方案，也就是按项目规范写的 spec 和原型。给主人看的导读、确认清单、汇报和复核报告留在消息里，不要存成文件登记；没有 spec 的小改动，用 --text 写明改什么、规则和影响。',
    '  每个子任务只登记自己的那份（只写该子任务的改动和涉及文件，公共部分各放一份），不要把整份方案登记到多个子任务上。',
    ...ids.map((id) => {
      const doc = id === ANY_ID ? '<方案文档>' : `<${id} 的方案文档>`
      return `  ${script} plan ${id} --file ${doc} <原型图…> ${by}`
    }),
    ...(rest ? [REST_HINT] : []),
    '  可一次给多个文件或目录、可多次登记（追加）；图片作原型图；同一路径再登记即更新；移除用 --remove --file <路径>；不要用 --text 填文件路径。'
  ]
}

function acceptanceCommand(id: string, context: Context): string {
  const { script, by } = commands(context)
  const name = id === ANY_ID ? '<用例名>' : `<${id} 的用例名>`
  return `${script} acceptance ${id} --ref <QA仓库名>@<40位SHA>:cases/${name} --product <仓库名>=<40位SHA> ${by}`
}

function subtaskCommands(id: string, context: Context): string[] {
  const { script, by } = commands(context)
  return [
    `- 阶段变化：${script} progress ${id} --stage <plan|dev|test|review> --note "<一句话进展>" ${by}`,
    `- 关联派发（派出 worker 后）：${script} link ${id} --dispatch <ctx_…>`
  ]
}

/** id 是示例命令里写的子任务编号。 */
function planReviewRules(id: string, context: Context): string[] {
  const { script, by } = commands(context)
  return [
    '',
    '—— 方案确认 ——',
    '进开发之前，主人必须在任务面板看过完整方案并点「确认方案」，否则命令会拒绝进开发和交付。',
    '- 完整方案指 spec 全文和原型，不是摘要或大纲。网页原型做成单个 HTML 文件，并附截图。',
    '- 确认对整个子任务有效。分几批做的，每批用 add 单独建子任务，各自登记、各自提交确认。',
    `- 登记完后提交确认：${script} plan ${id} --submit --note "<一句话说明>" ${by}；没有界面改动、不需要原型的，加 --no-prototype "<原因>"。`,
    '- 提交后告诉主人到面板的「方案」页查看，然后停下来等。确认或打回都会发消息给你。',
    '- 主人在聊天里对摘要说「同意」不算确认，请主人到面板点。',
    '- 确认前不要写代码，也不要派人开发。派 worker 时把这几条一并转交，不要写「不用再确认方案」。'
  ]
}

function conventions(
  ids: string[],
  rest: boolean,
  context: Context,
  review: string[],
  parent = false,
  needsRelease = false
): string[] {
  const target = needsRelease ? '待发布' : '已完成'
  return [
    '--note 在 status 命令里可省略；命令成功会打印结果，失败会给出原因。',
    '派 worker 时，请把子任务编号和命令一并转交。',
    ...review,
    '',
    '—— 完成与验收约定 ——',
    parent
      ? `交付时改到「待验收」。子任务改为「已完成」：${DONE_RULE}。父任务何时改为「${target}」见上面的回写说明${needsRelease ? '，它的「已完成」由主人点「发版」登记' : ''}。`
      : `交付时改到「待验收」。改为「已完成」：${DONE_RULE}。`,
    '交付前先把代码提交并推送到任务分支（按项目流程合并、部署），再登记验收用例，--product 用远端能看到的提交号：',
    '每个子任务登记自己的验收用例（只放该子任务的场景，共用场景各放一份），不要只登记到父任务上。',
    ...ids.map((id) => `  ${acceptanceCommand(id, context)}`),
    ...(rest ? [REST_HINT] : []),
    '操作类的自动用例要附截图：测试把截图写到 {REPORT_DIR}/screenshots/（测试代码里取环境变量 QA_REPORT_DIR），文件名以用例编号开头，编号后直接接扩展名或 -，如 T03.png、T03-1-打开菜单.png（只认 png / jpg / jpeg / webp，单张不超过 8 MB，每条最多 20 张）。',
    '需要主人目测的项写进清单 manifest.json 顶层的 manual（场景写在 acceptance.md 的场景表里），不要只写在文档里，例如：',
    '  "manual": [{ "id": "M01", "scenario": "S19", "title": "面板拖到最窄时没有横向滚动条" }]',
    '验收由主人在面板上运行，你不要代跑，也不要直接改数据文件。'
  ]
}

const INTRO = '此消息由任务管理插件发送，插件不接收回复，进展请用下面的回写命令。'
const COMMAND_HINT =
  '请在进展变化时用下面的命令回写（命令里的路径已是本机绝对路径，直接执行即可）：'

export function buildAssignMessage(
  task: Task,
  context: Context
): { subject: string; body: string } {
  const subtasks = task.subtasks ?? []
  const { script, by } = commands(context)
  const example = subtasks[0]?.key ?? `${task.key}.1`
  const own = subtasks.filter(
    (sub) => !isClosed(sub.status) && (sub.assignee === null || sub.assignee === context.bot)
  )
  // 方案与验收用例按同一批编号给命令；有子任务但没有归收件人的用通用占位，不指向别人的子任务。
  const registerIds =
    subtasks.length === 0
      ? [example]
      : own.length === 0
        ? [ANY_ID]
        : own.slice(0, REGISTER_EXAMPLES).map((sub) => sub.key)
  const hasMore = own.length > REGISTER_EXAMPLES
  const unconfirmed = own.find((sub) => !canDevelop(sub, context.planSince ?? null))
  const review =
    subtasks.length === 0 || unconfirmed
      ? planReviewRules(unconfirmed?.key ?? registerIds[0], context)
      : []
  const build = (shots: ShotSection): string => {
    const taskShots = shots(task, `任务 ${task.key} 的截图：`)
    return [
      INTRO,
      '',
      `任务编号：${task.key}`,
      `标题：${task.title}`,
      `来源：${task.source || '（未填写）'}`,
      `优先级：${PRIORITY_LABELS[task.priority]}`,
      `计划日期：${task.planDate ?? '（未设置）'}`,
      `截止日期：${task.dueDate ?? '（未设置）'}`,
      `是否需要发版：${task.needsRelease ? '需要' : '不需要'}`,
      '描述：',
      task.description || '（无）',
      ...taskShots,
      '',
      '—— 子任务与范围 ——',
      ...(subtasks.length === 0
        ? [
            '还没有子任务。请先用 add 登记拆分出的子任务（登记不等于开工），再给每个子任务登记完整方案并提交确认。'
          ]
        : [
            ...subtasks.flatMap((sub) => [
              subtaskLine(sub, task, context.bot),
              ...(own.includes(sub) ? shots(sub, `子任务 ${sub.key} 的截图：`, '  ') : [])
            ]),
            '已单独指派给别人的子任务不要做。'
          ]),
      '',
      '—— 状态回写方法 ——',
      COMMAND_HINT,
      `- 拆分：${script} add ${task.key} --title "<子任务标题>" --desc "<说明>" ${by}`,
      ...statusCommands(task.key, context, true, task.needsRelease),
      `子任务用子任务编号回写（下面以 ${example} 为例）：`,
      `- 子任务状态：${script} status ${example} <doing|review|done> ${by}`,
      ...subtaskCommands(example, context),
      ...planCommands(registerIds, hasMore, context),
      ...conventions(registerIds, hasMore, context, review, true, task.needsRelease),
      '需要验几个子任务合在一起的效果时，才把整套用例登记到父任务；登记了就必须通过，父任务才会完成：',
      `  ${acceptanceCommand(task.key, context)}`,
      ...evidenceLines(context.evidence)
    ].join('\n')
  }
  return { subject: subjectOf(task.key, task.title), body: fitShots(context, build) }
}

export function buildSubtaskMessage(
  task: Task,
  sub: SubTask,
  context: Context
): { subject: string; body: string } {
  const build = (shots: ShotSection): string => {
    // 这次要做的子任务先占名额。
    const ownShots = shots(sub, `子任务 ${sub.key} 的截图：`)
    const parentShots = shots(task, `父任务 ${task.key} 的截图：`)
    return [
      INTRO,
      '',
      `父任务编号：${task.key}`,
      `父任务标题：${task.title}`,
      `父任务是否需要发版：${task.needsRelease ? '需要（子任务没有「待发布」，通过后仍改为「已完成」）' : '不需要'}`,
      '父任务描述：',
      task.description || '（无）',
      ...parentShots,
      '',
      `子任务编号：${sub.key}`,
      `子任务标题：${sub.title}`,
      '子任务描述：',
      sub.description || '（无）',
      ...ownShots,
      '',
      '—— 范围 ——',
      `只做子任务 ${sub.key}。其他子任务由各自负责人处理，需要配合时先查看：`,
      `node ${shellQuote(context.scriptPath)} show ${task.key}`,
      '',
      '—— 状态回写方法 ——',
      COMMAND_HINT,
      ...statusCommands(sub.key, context),
      ...subtaskCommands(sub.key, context),
      ...planCommands([sub.key], false, context),
      ...conventions(
        [sub.key],
        false,
        context,
        canDevelop(sub, context.planSince ?? null) ? [] : planReviewRules(sub.key, context)
      ),
      ...evidenceLines(context.evidence)
    ].join('\n')
  }
  return { subject: subjectOf(sub.key, sub.title), body: fitShots(context, build) }
}
