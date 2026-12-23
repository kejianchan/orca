# 任务管理（Orca 插件）

在 Orca 右侧边栏登记需求、追踪状态与排期。插件 id `task-manager`，插件键 `local.task-manager`。完整设计见 [SPEC.md](./SPEC.md)。

## 功能

- 新建 / 编辑 / 删除任务：标题（必填）、来源、优先级（高 / 中 / 低）、状态（待处理 / 进行中 / 待验收 / 待发布 / 已完成 / 已取消）、计划日期、截止日期（填 `YYYY-MM-DD`）、描述（支持 Markdown）。
- 每条任务有编号 `T-1`、`T-2`…（删除后不回收），记录创建与更新时间。
- 任务可标记是否需要发版（默认不需要）。需要的，用例通过后进「待发布」，主人发完版登记后才「已完成」；子任务没有这一项，也没有「待发布」。
- 逾期（截止日期早于今天且未完成 / 取消）显示红色「逾期 N 天」，当天到期显示「今天到期」，顶部有逾期与今天到期计数。
- 筛选（状态默认「未完成」、优先级）、排序（截止日期 / 优先级 / 最近更新）、按标题或来源搜索；筛选与排序选项会被记住。
- 卡片标题行有状态、推进、指派 Bot、「⋯」和展开箭头；编辑、删除在「⋯」里。删除需二次确认：点「删除」后卡片内出现「确认删除」「取消」，3 秒不操作则消失。
- 展开后是概要、进度条和「子任务 / 验收 / 记录」三个标签页。记录页把同一人 30 分钟内的连续状态切换合并显示（数据不变），默认最近 3 条。
- 任务可指派给 Orca 里的 Bot：以插件身份（经宿主方法 `bots.handoff`，需要在安装时批准「给 Bot 发消息」权限，Orca 1.4.319 及以上）给它新开一个会话发 handoff，消息里带任务内容和状态回写命令；插件不接收回复，Bot 用回写命令汇报进展；Bot 干活时用命令回写状态，面板自动刷新（见下文）。
- 一条任务可拆成最多 50 个子任务（`T-3.1`…，删除后不回收），各自有状态、阶段（方案 / 开发 / 测试 / 审查）和进展，可分别指派给不同的 Bot。
- 子任务详情：标题行有状态、推进、指派 Bot 和「⋯」（编辑、删除）；标签页上方的进展总览卡显示阶段步骤（汇报过阶段就显示，不限进行中）和最新进展；下面分「进度（派发每条一行）/ 方案 / 用例 / 记录」四页：方案页显示登记的全文与来源；用例页直接列出验收用例和结论（子任务没登记时看父任务的），点「验收」进入用例页执行；记录与任务卡片一样合并状态切换。
- 子任务可登记方案（文档或一段文字，插件另存一份，分支目录删除后仍能读到）。一条派发可同时关联多个子任务；worker 回写子任务时自动关联自己的派发。
- 按指派会话自动显示派出的 worker 的状态；代码提交后可在面板后台跑验收用例，逐条看结果（见下文）。
- 与 Orca 的任务页互不影响；派发记录只读，不改编排和工作区。

## 数据文件位置与备份

任务保存在 Orca 用户数据目录下、插件目录之外的独立文件，所以升级 Orca、更新或卸载重装插件都不会丢：

| 系统    | 路径                                                                    |
| ------- | ----------------------------------------------------------------------- |
| macOS   | `~/Library/Application Support/orca/task-manager/tasks.json`            |
| Windows | `%APPDATA%\orca\task-manager\tasks.json`                                |
| 其他    | `$XDG_CONFIG_HOME/orca/task-manager/tasks.json`（默认 `~/.config/...`） |

- **退回 0.7.0 前**：先把「待发布」的任务改成别的状态。0.7.0 不认识这个状态，只要有一条，整个任务文件都会按损坏处理、读不出来（不丢数据）。
- 写入先写临时文件再原子替换；每次写之前会把旧文件复制为 `tasks.json.bak`（只保留最近 1 份）。
- 如果文件被改坏（不是合法 JSON），面板会显示错误并拒绝写入，不会覆盖原文件。恢复方法：退出面板，把 `tasks.json.bak` 复制为 `tasks.json`。
- 备份：直接复制 `tasks.json` 即可；迁移到另一台机器时把它放到对应目录。
- 环境变量 `ORCA_TASK_MANAGER_DATA_DIR` 可改数据目录（开发 / 测试用）。

## 指派给 Bot 与状态回写

- 指派（卡片标题行的指派下拉，对应请求 `tasks.assign`）：Bot 列表来自 `orca bot list`，面板打开时预取并缓存（取不到或没有 Bot 时下拉禁用并提示，可点刷新重试）。下拉里选 Bot 只是待发，可随时改选；点旁边的「派给」才真正发送，点 × 取消。已指派的任务下拉里直接显示当前 Bot，另有「重新发送给 X」项可再发给同一个。发送中、失败（卡片就地一行错误，选择保留可重试）都在该卡片内显示。选中 Bot 后给它新开会话发 handoff。发送成功才记录：负责人、指派历史、操作记录；「待处理」的任务自动变「进行中」，其他状态不动。发送失败任务不变，面板显示简短原因（Bot 不存在 / 已暂停 / Bot 功能已关闭 / 没有权限 / 需要更新 Orca），详情写插件日志。已暂停的 Bot 发不出去。可重新指派给别的 Bot，历史保留。读取 Bot 列表仍用本机 Orca 的 `orca` 命令（插件会在 App 包、PATH 和常见位置里找）；发送不再依赖终端或会话，Orca 重启后也能用。
- 回写命令（Bot 收到的消息里已带好路径，也可手动执行）。脚本会由插件自动同步（时机见「子任务与开发进度」末尾）到数据目录下的固定位置 `<数据目录>/bin/task.mjs`（macOS 为 `~/Library/Application Support/orca/task-manager/bin/task.mjs`），不随插件重装变化，所以已发出的消息不会失效；下面示例里的 `<插件目录>/bin/task.mjs` 也可换成这个路径：

```bash
node <插件目录>/bin/task.mjs status <T-n> <todo|doing|review|release|done|cancelled> [--note "说明"] [--by "回写人"]
# 例：开工 / 交付待验收 / 验收通过（done 须先通过检查，见下）
node bin/task.mjs status T-3 doing --note "开始处理" --by Chen
node bin/task.mjs status T-3 review --note "已交付：订单导出支持 Excel" --by Chen
node bin/task.mjs status T-3 done --note "验收通过"
node bin/task.mjs --help
```

用系统 `node` 直接运行（无需构建）。回写人取 `--by`，缺省取环境变量 `ORCA_TASK_BY`，都没有记为「命令行」。成功打印「已更新 …」，失败打印中文原因并返回非 0（1 业务失败，2 用法有误）。每次回写记入任务的操作记录并刷新更新时间；命令改文件后面板会自动刷新。

- `status <编号> done` / `release` 先检查，不通过则拒绝（退出码 1，数据不变，输出原因和下一步）；改成其他状态、面板手动修改都不检查：
  - 需要发版的任务只能改 `release`，「已完成」由主人在面板登记发版（请求 `tasks.release`，只登记，不执行发版）；不需要发版的任务和子任务没有 `release`。是否需要发版只能在面板改，`show` 会显示。
  - 当前登记（用例引用与产品提交）最近一次面板验收须已结束且每条用例通过；终端手工执行的结果不算。登记改成不同内容后要重新跑。
  - 子任务没登记时用父任务的登记和运行结果。
  - 清单里的人工用例还须主人在面板全部标为通过（见「人工用例」）。
  - 父任务另要求未取消的子任务全部「已完成」。
- 命令与面板共用同一个 `tasks.json`，读-改-写都加文件锁（`tasks.json.lock`）；崩溃残留的锁超过 30 秒或持锁进程已不在会被自动接管。
- 数据格式升到 `schemaVersion 2`：旧文件首次读写时自动补默认值，不丢数据；更旧版本的插件会拒绝读取新文件。

## 子任务与开发进度

- 子任务变为「进行中」时，待处理的父任务一起开工；子任务全部完成不改父任务状态。父任务或子任务已完成 / 已取消时不能指派，父任务关闭时不能添加子任务。
- 按 Bot 筛选时，父任务或任一子任务指派给它都算命中；「未指派」要求全都没有指派。
- 回写命令（改为 `done` / `release` 会检查验收用例，见「指派给 Bot 与状态回写」）：

```bash
node bin/task.mjs add T-3 --title "标题" [--desc "描述"]
node bin/task.mjs status T-3.1 review --note "已交付"
node bin/task.mjs progress T-3.1 [--stage plan|dev|test|review] --note "一句话进展"
node bin/task.mjs show T-3 [--json]
node bin/task.mjs link T-3.1 --dispatch ctx_… [--remove]
node bin/task.mjs plan T-3.1 --file <方案文档> [--by "回写人"]
node bin/task.mjs plan T-3.1 --text "方案说明" [--by "回写人"]
node bin/task.mjs plan T-3.1 --remove
node bin/task.mjs acceptance T-3.1 --ref chen-qa@<40位SHA>:cases/<用例名> --product orca=<40位SHA> [--workdir <目录>]   # 缺省记当前目录
node bin/task.mjs acceptance T-3.1 --remove
```

脚本分三个文件（`task.mjs`、`task-data.mjs`、`task-gate.mjs`），在指派前、面板新增或修改子任务、保存验收设置、以及插件后台启动后第一次读任务列表时一起同步到 `<数据目录>/bin/`。

- 派发进度读 Orca 用户数据目录的 `session-relations.json`（只读）和 `orca orchestration worker-show` / `task-list`；没有会话编号的老指派需手动关联。已结束派发的标题与报告路径缓存在 `<数据目录>/dispatch-cache.json`，可随时删除。
- 一条派发可关联多个子任务：`link` 只加到目标子任务，`link --remove` 只取消目标子任务；派发显示在关联的每个子任务下，续派继承上一条派发的全部子任务。
- 自动关联：对子任务执行 `status` / `progress` 成功时，取环境变量 `CLAUDE_CODE_SESSION_ID` 在派发记录里对应（`child.sessionId`）的最新一条派发关联上去，并打印「已自动关联派发 ctx_…」；状态没变时也会补关联。认不出（不是 Claude worker、记录文件不存在或损坏）时照常回写、不提示。对父任务不关联。分支会话或帮手更新别人的子任务时也会关联上自己的派发，可用 `link --remove` 取消（再次回写会重新关联）。记录文件位置取 `ORCA_TASK_MANAGER_RELATIONS_FILE`，否则是默认数据目录上一级的 `session-relations.json`；只设了 `ORCA_TASK_MANAGER_DATA_DIR` 时不自动关联。
- 方案：`plan` 只接受子任务，`--file` / `--text` / `--remove` 三选一；文档须是不超过 1 MB 的 UTF-8 文本且不为空。内容另存 `<数据目录>/plans/<子任务 id>.md`，再次登记覆盖；`--remove` 与在面板删除子任务、父任务时删掉存档，原文档不动。登记不改状态、阶段和操作记录。面板请求 `subtasks.plan` 最多返回前 60000 字。

## 面板验收

代码提交到任务分支（不推送）→ Bot 用 `acceptance` 登记 → 在面板点「验收」进入用例页（子任务的「用例」页已直接列出清单）→ 点「开始验收」→ 插件后台执行 Runner 并逐条更新结果。主人在面板上跑出的结果即正式验收；Bot 不代跑。结果不改任务状态；Windows 暂不支持。

执行不随插件后台回收或面板关闭而中断；脚本输出与 Runner 证据保存在 `<数据目录>/acceptance-runs/<runId>/`（不自动清理，可手动删除已结束的目录）。执行中的逐条标记来自 Runner 证据里的 `progress.tap`，没有该文件时跑完一起标。

### 人工用例

需要主人目测的项写进清单的 `manual`，不要只写在文档里。`cases/<用例名>/manifest.json`：

```json
{
  "task_id": "t-9",
  "suites": [
    { "framework": "command", "tests": [{ "id": "T01", "scenario": "S01", "match": "test#T01 …" }] }
  ],
  "manual": [{ "id": "M01", "scenario": "S19", "title": "面板拖到最窄时没有横向滚动条" }]
}
```

场景（前置条件、操作、期望结果）写在 `acceptance.md` 的场景表里，「对应测试 ID」写 `M01`。编号不能与任何用例重复，缺编号、缺标题或场景对不上时整份清单不可用。只有人工用例时 `suites` 写 `[]`，不需要开始验收。主人在面板逐条标「通过」或「失败」，命令没有标记入口；标记存 `<数据目录>/acceptance-manual/<任务或子任务 id>.json`，绑定当时的登记。

### 验收设置

在任务面板的「验收设置」里按项目填写，存 `<数据目录>/acceptance-projects.json`（带 `.bak`，损坏时不覆盖）：项目根目录、用例仓库名与位置、环境配置名、环境变量文件（只记路径，不读内容）、验收脚本仓库与版本。修改对下一次「开始验收」生效。

按登记时的目录认项目（取包含它的最深根目录）；没有目录的旧登记，只在用例仓库名唯一时认。旧的 `~/.qa/runner.json`、`repos.json` 只用来预填建议值，保存后才生效。

测试用环境变量：`ORCA_TASK_MANAGER_RELATIONS_FILE`、`ORCA_TASK_MANAGER_QA_DIR`（只影响建议值）、`ORCA_TASK_MANAGER_EVIDENCE_DIR`。

## 安装、更新、卸载

插件会运行自己的 Node 代码，安装时 Orca 会列出权限清单，需要你确认后用 `--approve` 批准（每次文件有变化需要重新批准）。

```bash
# 安装（先看权限清单，不带 --approve 会列出指纹与命令）
orca plugin install <路径>/orca/local-plugins/task-manager
# 确认无误后批准
orca plugin install <路径>/orca/local-plugins/task-manager --approve <指纹>

# 更新：改完文件后用同样的命令重新安装并再次批准
# 卸载（不会删除 tasks.json）
orca plugin uninstall local.task-manager
```

安装后在右侧边栏打开「任务」面板。

## 开发

```bash
orca plugin types .          # 生成类型，之后在 orca 根目录：node_modules/.bin/bun check -p local-plugins/task-manager/tsconfig.json
orca plugin validate . --json
orca plugin test . --json     # domain 规则、存储、worker、面板交互
orca plugin check . --json    # 渲染 src/panel.check.ts 里的各状态
orca plugin shot . --scenario 有数据 --theme dark --out <png>   # 需 Orca 窗口隐藏或最小化
```

测试一律使用临时目录，不会写真实的 `tasks.json`。
