import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const WORKSPACE_NOTE =
  '--workspace 是工作区选择器（如 path:/w/proj/dev_a、branch:xxx、id:xxx），省略时取当前目录所在的 Orca 工作区。'

export const REVIEW_CHECKLIST_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['review-checklist', 'submit'],
    summary: '审查方提交一份审查结果，Orca 分配编号并与上一版合并成新的修订版',
    usage:
      'orca review-checklist submit --file <review.json|-> [--workspace <selector>] [--dry-run] [--drop-missing] [--json]',
    booleanFlags: ['dry-run', 'drop-missing'],
    allowedFlags: [...GLOBAL_FLAGS, 'file', 'workspace', 'dry-run', 'drop-missing'],
    notes: [
      '审查方（审查 Bot 或终端里的 agent）每次审查完用它交结果；编号、与上一版的匹配、复审合并都由 Orca 做，不要自己写 Markdown 文件，也不要自己编 R 编号。',
      '输入是一个 JSON（--file 给路径，- 表示从标准输入读）：{ "workspace": "<看板里的工作区 key，可省略>", "workspaceName": "dev_a", "reviewedAt": "2026-12-17", "commits": { "<仓库>": "<提交>" }, "pathAliases": { "uq/": "完整前缀/" }, "item": 12, "title": "标题", "summary": ["本次审查范围与结论的要点"], "reviewedOk": ["已审未发现问题的部分"], "entries": [ { "tag": "P1", "repos": ["erp-framework"], "title": "问题标题", "location": "path/File.java:131", "body": ["依据与建议，一行一条"], "subgroup": "同步与对账", "status": "fixed" } ] }。',
      'entries 每条必填 tag：P0 / P1（严重）、P2（建议）、"坏味道·重复代码" 这类（坏味道）；title 省略时取 body 第一行；location 可以是字符串或字符串数组；body 可以是字符串或字符串数组（数组每行自动加 "- "）；id 一般不写，要沿用时才写已有的 R-xxxx。',
      '仓库字段 repos（每条必填）：字符串或字符串数组，写这条问题所属的仓库，如 "repos": "erp-framework" 或 "repos": ["erp-framework", "erp"]（跨仓库就写多个）。每个仓库名都必须是顶层 commits 的键；任何一条缺 repos、或写了 commits 里没有的仓库，整批拒收，回执逐条列出问题条目和 commits 里允许的仓库；commits 为空也拒收，要先在 commits 里列出本次审查涉及的仓库。上一版沿用下来、本次没报告的条目不校验，沿用原来的仓库。--dry-run 同样校验。',
      'workspace 省略时用 --workspace，再省略就取当前目录所在的工作区；reviewedAt 省略取今天。',
      '复审规则：上一版 = 该工作区日期不晚于本次的最新一版。本次条目按「编号、指纹（标题 + 第一个文件）、同标题、同级别同文件」依次对上一版的条目；对上的沿用原编号，对不上的从当前最大号往后编新号。',
      '上一版有、本次没报告的条目不会丢：原样保留（标记为沿用）。其中仍未处理的会在回执里列为「请确认」；确认已修就在本次 entries 里用 {"id":"R-xxxx","tag":…,"status":"fixed"} 报告，确认不是问题可以不报告（需要真正移除时加 --drop-missing，它让本次没报告的都不保留）。',
      'status 只能写 "fixed"（复审确认已修）或 "open"，不写则沿用上一版的状态。"wontfix"（不处理）只能由主人在看板上标，写了会被拒绝。',
      '同一天对同一个工作区再提交会替换当天那一版（版本号与编号不变），日期早于最新一版会被拒绝。--dry-run 只计算、不写入，回执照常输出。',
      WORKSPACE_NOTE
    ],
    examples: [
      'orca review-checklist submit --file /tmp/review.json --dry-run',
      'orca review-checklist submit --file review.json --workspace path:/w/proj/dev_a',
      'cat review.json | orca review-checklist submit --file - --drop-missing'
    ]
  },
  {
    path: ['review-checklist', 'list'],
    summary: '列出审查清单：各工作区最新一版的未处理数，或某个工作区的条目与状态',
    usage:
      'orca review-checklist list [--workspace <selector>] [--project <name>] [--status open|all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'workspace', 'project', 'status'],
    notes: [
      '不带 --workspace：每个有审查清单的工作区一行（第一列是所属项目，按项目分组排序），显示最新一版的未处理数 / 总数。',
      '--project <名字>：只列归属该项目的工作区，名字是 Orca 里的项目名（项目组名，或仓库名），不区分大小写。归属规则：工作区所在项目组；没有项目组时，路径上最近的父仓库；再没有就是它自己的仓库。找不到归属的列在「未登记」下。',
      '--json 的每个工作区带 project: { key, name }。',
      '带 --workspace：该工作区最新一版的每条记录及状态。状态：未处理、已派发、处理中、已处理（开发方报告完成，待复审）、复审已修、不处理（主人在看板标，或审查方的 [~]）。',
      '"未处理" 的统计包含 未处理、已派发、处理中 三种。--status open（默认）只列这些，--status all 列全部。',
      '开发方用 `orca review-checklist progress` 报告的进度也在这里显示。',
      WORKSPACE_NOTE
    ],
    examples: [
      'orca review-checklist list',
      'orca review-checklist list --project Chen',
      'orca review-checklist list --workspace path:/w/proj/dev_a --status all',
      'orca review-checklist list --json'
    ]
  },
  {
    path: ['review-checklist', 'show'],
    summary: '查看某个工作区的一版审查清单（Markdown 或 JSON）',
    usage:
      'orca review-checklist show [--workspace <selector>] [--rev <n>] [--format md|json] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'workspace', 'rev', 'format'],
    notes: [
      '默认看当前目录所在工作区的最新一版，格式 md（与旧审查脚本写出的清单文件格式一致）。',
      '--rev 指定版本号（从 1 起）；--format json 输出结构化的条目（含编号、状态标记、正文、repos 与 reposSource：explicit 是审查方明确写的，derived 是 Orca 推导的，null 是没认出）。',
      'md 格式只在编号后输出明确写的 `{repo: …}`；推导出来的不写，免得猜测被当成断言。',
      WORKSPACE_NOTE
    ],
    examples: [
      'orca review-checklist show',
      'orca review-checklist show --rev 2 --format json',
      'orca review-checklist show --workspace path:/w/proj/dev_a > dev_a-TODO.md'
    ]
  },
  {
    path: ['review-checklist', 'progress'],
    summary: '开发方报告某几条审查条目的处理进度',
    usage:
      'orca review-checklist progress <R-xxxx>... --state working|done [--workspace <selector>] [--item <n>] [--note <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'ids', 'state', 'workspace', 'item', 'note'],
    repeatableFlags: ['ids'],
    positionalArgs: ['ids'],
    variadicPositional: true,
    notes: [
      '开始处理时报 --state working，处理完报 --state done；任何会话都能报。看板与 list 会显示「处理中 / 已处理」。',
      '「已处理」不等于关闭：条目是否真修好了，要等审查方复审后以 status: "fixed" 确认。',
      '编号必须是该工作区任一版审查清单里出现过的 R-xxxx，否则整批都不记录，并列出不认识的编号。',
      '--item 填关联的 Bot Item 号，--note 写一句说明（如改了什么、为什么不改）。',
      WORKSPACE_NOTE
    ],
    examples: [
      'orca review-checklist progress R-0012 R-0013 --state working',
      'orca review-checklist progress R-0012 --state done --note "已改并加了测试"'
    ]
  },
  {
    path: ['review-checklist', 'import'],
    summary: '把旧审查脚本写的 Markdown 清单导入 Orca',
    usage: 'orca review-checklist import [<file>...] [--workspace <selector>] [--dry-run] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'path', 'workspace', 'dry-run'],
    repeatableFlags: ['path'],
    positionalArgs: ['path'],
    variadicPositional: true,
    notes: [
      '导入 `~/.orca/bots/<bot>/reviews/<日期>/<名字>-TODO.md` 这类旧清单；原文件不会被改动或删除。',
      '不带文件：扫描所有 Bot 目录下还没导入的清单，按日期从早到晚导入；带文件则只导入这些。',
      '工作区的确定顺序：文件 front matter 里的 workspace；否则 --workspace；否则按文件名（`<名字>-TODO.md`）在 Orca 工作区里找唯一同名的；都不行就报错，请加 --workspace。',
      '条目已有的 R 编号原样保留，[x] 记为已修，[~] 记为审查方的不处理；没有编号的旧条目对上一版匹配，匹配不上就从最大号往后编。',
      '仓库：条目标题行里编号后面的 `{repo: 仓库名, 仓库名}` 是明确写的仓库，必须是该文件 commits 里的键，否则整个文件被拒绝并逐条列出；不带标记的旧条目照常导入，由 Orca 按路径首段、工作区里的真实文件、`###` 小节标题依次推导（`list` / `show --format json` 里 reposSource 为 derived）。',
      '同一个文件不会导入两次；日期早于该工作区最新一版，或该日期已有一版的，会被拒绝并说明原因。--dry-run 只演算、不写入。',
      WORKSPACE_NOTE
    ],
    examples: [
      'orca review-checklist import --dry-run',
      'orca review-checklist import',
      'orca review-checklist import ~/.orca/bots/bot-3/reviews/2026-12-15/dev_a-TODO.md --workspace path:/w/proj/dev_a'
    ]
  }
]
