// 命令行参数解析与帮助。
import { CliError, DATA_DIR_ENV, RELATIONS_ENV } from './task-data.mjs'
import { PLAN_NOTE } from './task-plan.mjs'

export const NOTE_MAX = 500
export const ACTOR_MAX = 50
export const DEFAULT_ACTOR = '命令行'

export const HELP = `任务回写命令（Orca「任务管理」插件）

用法：
  node task.mjs status <T-3 或 T-3.1> <状态> [--note "说明"] [--by "回写人"]
  node task.mjs add <T-3> --title "标题" [--desc "描述"] [--by "回写人"]
  node task.mjs progress <T-3.1> [--stage plan|dev|test|review] --note "说明" [--by "回写人"]
  node task.mjs show <T-3> [--json]
  node task.mjs acceptance <T-3 或 T-3.1> --ref <引用> --product <仓库>=<40位SHA> [--product …] [--workdir <目录>] [--by "回写人"]
  node task.mjs acceptance <T-3 或 T-3.1> --remove
  node task.mjs plan <T-3.1> --file <文件或目录> […] [--by "回写人"]
  node task.mjs plan <T-3.1> --text "方案说明" [--by "回写人"]
  node task.mjs plan <T-3.1> --remove [--file <路径> […]]
  node task.mjs plan <T-3.1> --submit [--note "一句话说明"] [--no-prototype "原因"] [--by "回写人"]
  node task.mjs link <T-3.1> --dispatch <ctx_…> [--remove]
  node task.mjs --help

参数：
  <状态>     todo(待处理) | doing(进行中) | review(待验收) | release(待发布) | done(已完成) | cancelled(已取消)
             改为 done / release 前检查验收用例：当前登记的用例最近一次面板验收须全部通过（子任务没登记时看
             父任务的），否则拒绝。验收只能由主人在面板运行
             父任务另要求未取消的子任务都已完成；有子任务且没登记用例的父任务，子任务都完成（至少一个
             done，全部取消不算）就能改
             清单里的人工用例（manifest.json 的 manual）还须主人在面板全部看过并通过
             方案确认：子任务的方案经主人在面板确认后，才能进 dev / test / review 阶段和改为 review / done
             （启用前已在开发或之后的老任务除外）；父任务交付前子任务须都已确认
             需要发版的任务：改为 release，「已完成」由主人发版后在面板点「发版」登记；
             不需要发版的任务和子任务没有 release，用 done。是否需要发版只能在面板修改
  --note     说明（status 可省略，progress 必填，最多 ${NOTE_MAX} 字）
  --by       回写人（可选，最多 ${ACTOR_MAX} 字）；缺省取环境变量 ORCA_TASK_BY，都没有则记为「${DEFAULT_ACTOR}」；不能填「主人」
  --ref      验收引用：<QA仓库名>@<40位SHA>:cases/<用例名>
  --product  待验收的提交，可写 1–5 个
  --workdir  登记所在的项目目录，面板据此认项目；缺省为当前目录
  --file     方案文件或目录，可一次给多个或重复写；追加登记，同一路径再登记即更新。支持 UTF-8 文本
             （不超过 1 MB）和 png / jpg / webp / gif 图片（原型图，不超过 8 MB），每个子任务最多 50 项；
             登记时存一份，文件改了要重新登记；
             只登记正式的 spec 和原型，不收聊天临时目录（chat-scratch）里的文件
  --text     文字说明（每个子任务一条；不要填文件路径，不能与 --file、--remove 同时用）
  --submit   提交方案给主人确认，单独用：须已登记文字方案和原型（图片或 html / htm）
  --no-prototype  没有界面改动、不需要原型时写明原因（最多 ${NOTE_MAX} 字）
  --remove   plan：单独用取消全部登记；配 --file 只移除这些路径（目录 = 其下全部；「${PLAN_NOTE}」= 文字说明）

派发关联：一条派发可关联多个子任务，link 只改目标子任务。worker 对子任务执行 status / progress 时，
按环境变量 CLAUDE_CODE_SESSION_ID 自动关联自己的派发；派发记录文件可用 ${RELATIONS_ENV} 指定。

示例：
  node task.mjs status T-3 doing --note "开始处理" --by Chen
  node task.mjs progress T-3.1 --stage test --note "在跑交互测试" --by Chen

数据文件：默认在 Orca 用户数据目录下的 task-manager/tasks.json，可用环境变量 ${DATA_DIR_ENV} 指定目录。
退出码：0 成功；1 失败（编号不存在 / 数据损坏 / 版本过新 / 被占用等，原因见输出）；2 用法有误。
`

const VALUE_OPTIONS = [
  'note',
  'by',
  'title',
  'desc',
  'stage',
  'ref',
  'product',
  'workdir',
  'dispatch',
  'file',
  'text',
  'no-prototype'
]
const FLAGS = ['remove', 'json', 'submit']

export function parseArgs(argv) {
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
      if (name === 'file') {
        options.file = [...(options.file ?? []), value]
        // --file A B C：命令和编号都已给出时，紧跟的非参数也算文件。
        while (
          positional.length >= 2 &&
          argv[i + 1] !== undefined &&
          !argv[i + 1].startsWith('-')
        ) {
          options.file.push(argv[(i += 1)])
        }
      } else if (name === 'product') {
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
