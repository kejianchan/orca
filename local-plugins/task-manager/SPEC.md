# Orca「任务管理」插件 SPEC（指派给 Bot、状态回写、子任务与开发进度）

> 本文件由 `.plan/spec.md` 复制并按实际实现校正；与原 spec 的差异集中列在文末「实现与原 spec 的差异」。

状态：已确认（2026-12-22 主人确认：独立插件；D1 五种状态；D2 worker 写独立文件；D3 local-plugins/task-manager；不接管任务快捷键）　任务分支：feat/requirement-tracker　项目：orca

## 1. 形态

- Orca 插件，插件 id `task-manager`，显示名「任务管理」，插件键 `local.task-manager`。
- 源码目录：`orca/local-plugins/task-manager/`（插件目录本身纯新增；给 Bot 发消息所需的 Orca 侧宿主方法 `bots.handoff` / 能力 `bots:handoff` 是另行加入 Orca 的，见该分支的 Orca 改动）。
- 结构（worker-panel 模板）：
  - `orca-plugin.json`：execution `trusted-worker`，`main: src/worker.ts`，一个 `ui: "components"` 面板（id `tasks`，侧栏标题「任务」，面板内标题「任务管理」，图标 `flag`），capabilities：`storage:own`（备用，不作主存储）、`bots:handoff`（以插件身份给 Bot 发消息，见第 10 节）、`workspace:write`（打开派发对应的会话，见「子任务与开发进度」）、`orchestration:accept`（记录 / 撤销验收，见「验收同步」）与 `orchestration:stop`（停止会话，见「三处提示」）。版本 `0.28.1`；engines.orca `>=1.4.323`（`orchestration:stop` 与宿主方法 `orchestration.stopWorker` 随宿主 API 1.15 引入，该版本的发布下限是 1.4.323，校验器要求 engines 覆盖所申请的每项 capability）。
  - `src/protocol.ts`：面板 ↔ worker 请求契约（见第 4 节）。
  - `src/domain/`、`src/storage/`：见第 6 节。
  - `src/worker.ts`：注册 `tasks.*` 处理器，编排 domain 与 storage。
  - `src/panel-state.ts`：面板的 atom 与动作（只经 `plugin.request('tasks.*')` 访问数据）。
  - `src/panel.tsx`：中文界面。
  - `src/node-shim.d.ts`：插件不引入 npm 依赖（无 `@types/node`），这里只声明 storage 层用到的 Node 接口。
  - `src/*.test.ts(x)`、`src/panel.check.ts`：`orca plugin test` / `check` / `shot --scenario` 用；check 场景用 `requests` 桩 `tasks.list`，不读写真实数据文件。
- 安装：`orca plugin install <分支目录>/orca/local-plugins/task-manager`（拷贝进 Orca 用户数据目录 `plugins/`，需主人按 Orca 提示的权限清单批准一次 `--approve`；以后每次更新文件需再批一次）。

## 2. 数据存储

- 文件：`~/Library/Application Support/orca/task-manager/tasks.json`（Orca 用户数据目录下、插件目录之外的独立子目录）。
  - 不放在 Orca 托管的 `plugins-data/local.task-manager/storage.json`：已核实卸载插件时 Orca 会删除该目录（`src/main/plugins/installation/plugin-removal.ts:51`），且单值上限 256 KiB。
  - 升级 Orca、同步上游、重装/卸载插件都不动这个文件。
- 写入：先写带进程号的临时文件再原子 rename；每次写前把旧文件复制为 `tasks.json.bak`（保留 1 份）。读到损坏 JSON 时不覆盖，面板显示错误并提示从 .bak 恢复。
- 格式：

```json
{
  "schemaVersion": 2,
  "nextSeq": 13,
  "tasks": [
    {
      "id": "t_lq3k9x_ab12",
      "title": "订单导出支持 Excel",
      "source": "张三",
      "description": "多行文本",
      "key": "T-12",
      "priority": "high | medium | low",
      "status": "todo | doing | review | done | cancelled",
      "planDate": "2026-12-20 或 null",
      "dueDate": "2026-12-25 或 null",
      "labels": [],
      "assignee": "Chen 或 null",
      "assignHistory": [{ "bot": "Chen", "at": "2026-12-22T07:00:00.000Z" }],
      "activity": [
        {
          "at": "2026-12-22T07:00:00.000Z",
          "by": "主人",
          "action": "assign | status",
          "from": "旧值或 null",
          "to": "新值",
          "note": ""
        }
      ],
      "createdAt": "2026-12-22T06:30:00.000Z",
      "updatedAt": "2026-12-22T06:30:00.000Z"
    }
  ]
}
```

- 字段说明：`key` 为人类可读编号（T-1、T-2…，按 nextSeq 递增，删除不回收），对齐任务页 Linear `identifier` / Jira `key`；`labels` 第一期不在界面编辑，预留；时间用 ISO 字符串（同 Jira `createdAt/updatedAt`）。
- 第二期新增字段（schemaVersion 2）：`assignee` 当前指派的 Bot 名（未指派 null）；`assignHistory` 历次指派（bot、at），重新指派只追加不覆盖；`activity` 操作记录（at 时间、by 操作人、action `assign` / `status`、from → to、note）。`status` 记录的 from/to 是状态值（todo…），`assign` 记录的 from 是原 Bot（无则 null）、to 是新 Bot。
- 状态与分类（对齐 Linear `state.type`）：todo 待处理→unstarted；doing 进行中→started；review 待验收→started；release 待发布→started；done 已完成→completed；cancelled 已取消→canceled。「未完成」= unstarted + started。

- 数据目录：macOS 用 `~/Library/Application Support/orca/task-manager/`；Windows 用 `%APPDATA%/orca/task-manager/`；其他平台用 `$XDG_CONFIG_HOME`（默认 `~/.config`）`/orca/task-manager/`。环境变量 `ORCA_TASK_MANAGER_DATA_DIR` 可覆盖（测试用临时目录就靠它；store 本身也接受注入 `dataDir`）。
- 并发：同一进程内的读-改-写串行执行；跨进程（worker 与 `bin/task.mjs`）用文件锁（见第 10 节）；`nextSeq` 偏小时按已有 key 最大值修正。
- `schemaVersion` 比插件新时拒绝读写并提示更新插件；`migrate()` 逐级升级旧数据：v1 → v2 给每条任务补 `assignee: null`、`assignHistory: []`、`activity: []`，旧字段不丢；写回后文件即为 v2。

## 3. 业务规则

- 必填：标题（1–200 字）。来源 ≤50 字，描述 ≤5000 字，均可空。
- 优先级默认「中」；状态默认「待处理」。
- 日期格式 `YYYY-MM-DD`，可空；格式不对或计划日期晚于截止日期时提示且不保存。
- 逾期：截止日期 < 今天（本机日期），且状态不是「已完成 / 已取消」→ 红色「逾期 N 天」标记；截止日为今天显示「今天到期」。
- 发版：任务可缺字段 `needsRelease`（布尔，缺少按不需要，类型不对按文件损坏处理；改别的内容时保持原值），只在父任务上，只能在面板改，改它不自动改状态。子任务没有「待发布」（`subtasks.update` 传 `release` 报 `invalid`；数据文件里出现不算损坏）。面板请求给不需要发版的任务传 `release` 照常接受。「待发布」算未完成，照常计逾期、可加子任务。
- 兼容：有「待发布」任务时，0.7.0 及更早版本会把整个任务文件判为损坏（不丢数据）；退回前先改掉该状态。没有「待发布」任务时旧版照常读写并保留 `needsRelease`。
- 改状态、编辑都刷新 updatedAt；createdAt 不变。
- 删除需二次确认（展开详情里的「删除」原地变为「确认删除」，3 秒内再按一次才删）。
- 删除限制（0.9.0）：只有待处理的子任务、以及自身与全部子任务都待处理的任务能删。原因文案：进行中 / 待验收 / 待发布 / 已完成「已开始的任务不能删除，请改为已取消」；已取消「已取消的任务保留记录，不能删除」；任务待处理但有子任务不是待处理「有子任务已开始或已取消（T-3.1、T-3.2），不能删除」。后台在数据文件锁内判断，拒绝时 `started`，数据与方案存档不变。判定在 `src/domain/task-delete.ts`，`bin/task-gate.mjs` 有同样一份。回写命令不提供删除：`delete <编号>` 退出码 1，输出上述原因或「命令不支持删除，请主人在面板删除」，帮助里不列。面板「⋯」的「删除」置灰并写「删除（原因）」。
- 筛选：状态（全部 / 未完成〔默认〕/ 各状态）、优先级（全部 / 高 / 中 / 低）；关键字搜索标题与来源。
- 排序：截止日期升序（默认，无截止日期排最后）/ 优先级 / 最近更新。
- 筛选与排序选项记住（面板 atom persist: plugin）。搜索关键字不记。
- 日期必须是真实存在的日期（`2026-13-40` 不通过）。数据文件损坏时 `tasks.list` 返回 `{ tasks: [], error }`，写操作一律拒绝（`code: 'corrupt'`），原文件不被覆盖。
- 面板在提交前先用同一份 domain 校验就地提示，worker 再校验一次。

## 4. 面板 ↔ worker 契约（src/protocol.ts）

| 请求                                                        | 入参                                | 出参                                |
| ----------------------------------------------------------- | ----------------------------------- | ----------------------------------- |
| `tasks.list`                                                | 无                                  | `{ tasks: Task[], error?: string }` |
| `tasks.create`                                              | `TaskInput`                         | `Task`                              |
| `tasks.update`                                              | `{ id, patch: Partial<TaskInput> }` | `Task`                              |
| `tasks.setStatus`                                           | `{ id, status }`                    | `Task`                              |
| `tasks.delete`                                              | `{ id }`                            | `{ ok: true }`                      |
| `tasks.release`                                             | `{ id }`                            | `Task`                              |
| `tasks.bots`                                                | 无                                  | `{ bots: BotInfo[] }`               |
| `tasks.assign`                                              | `{ id, bot }`                       | `Task`                              |
| 推送 `tasks.changed`                                        | `{ count }`                         | 所有打开的面板刷新                  |
| 校验失败抛 `code: 'invalid'` + 中文 message，面板就地显示。 |

- `BotInfo = { name, agent, specialty, paused }`（来自 `orca bot list`）。`tasks.bots` 读取失败抛 `code: 'orca_unavailable'`；本机 Orca 没有宿主方法 `bots.handoff`（旧版）时抛 `code: 'orca_outdated'`、message「当前 Orca 版本不支持指派，请更新 Orca」，供面板提示更新并禁用指派（其余任务功能照常）；`tasks.assign` 发送失败（任务未改动）按原因抛不同 code，message 均为简短中文：`orca_outdated`「当前 Orca 版本不支持指派，请更新 Orca」、`bot_not_found`「发送失败：找不到这个 Bot」、`bot_paused`「发送失败：Bot 已暂停」、`bots_disabled`「发送失败：Bot 功能已关闭」、`capability_denied`「发送失败：没有权限，请在 Orca 里给插件开启「给 Bot 发消息」」、`send_failed`「发送失败：Orca 没能完成发送」（其他原因）；原始原因只写插件日志（`orca.log`）。Bot 名为空 `invalid`，任务不存在 `not_found`，同一任务正在指派 `busy`，回写脚本准备失败 `cli_install_failed`。
- `tasks.create` / `tasks.update` 可带 `needsRelease: boolean`（非布尔 `invalid`）。`tasks.release` 登记已发版：只看状态是否「待发布」（否则 `invalid`，任务不存在 `not_found`），改为已完成并记一条「主人、release → done、已登记发版」；不检查子任务和用例，不执行命令、不发消息。
- 面板经 `tasks.setStatus` / `tasks.update` 改状态时，worker 记一条 `activity`，操作人为「主人」。

- `tasks.delete` / `subtasks.delete` 另有错误代码 `started`（见第 3 节）。

## 5. 界面草图（右侧边栏面板；0.6.0 卡片版）

```
┌ 任务管理 ───────────────────── [⚙] [＋ 新建] ┐
│ [未完成 ▾] [全部优先级 ▾] [全部指派 ▾] [按截止日期 ▾] │
│ [搜索标题 / 来源                                ]  │
│ 共 4 条  逾期 1  今天到期 1                          │
├──────────────────────────────────────────┤
│ T-1 (高) 订单导出支持 Excel  [●进行中▾][>][Dev Bot▾][⋯][⌄] │  ← 标题行；放不下时右侧控件整体换到下一行
│ 来源 客户反馈 · 截止 2026-12-26  (逾期 1 天)              │  ← 收起时的信息行，全没填则没有
│ ████████████░░░░░░  3/5 · 1 个待验收                   │  ← 有有效子任务才有
└──────────────────────────────────────────┘
处于「待发布」时，标题行下多一行（收起、展开都有）：
│ 等你发版，发完点右边登记                    [发版]        │  ← 提示过长换行，按钮不换行不缩小
展开：概要块（浅灰底：来源、计划、截止、创建、更新、需要发版时的「发版：需要」；描述，没有时「没有描述」）→ 进度条 → 标签页
  [子任务 3/5]（默认） [全部 N][未完成 N][已完成 N] [＋ 添加]；每行：编号、标题、状态胶囊、负责人、›，整行进详情（见「子任务与开发进度」的界面）
  [验收] 原验收区
  [记录 N] 操作记录（最新在上，默认 3 条，「展开其余 N 条」/「收起」）+ 全部指派历史
选中 Bot 待发时状态下拉与推进让位：[Dev Bot ▾] [派给] [×] [⋯] [⌄]
「⋯」：编辑 / 删除（红字）。点删除后卡片内出现「删除后无法恢复」[确认删除] [取消]，3 秒（从点「删除」起）不操作则消失。
```

记录合并只影响显示（`src/panel-records.ts`）：相邻、同一操作人、都是状态修改、都没有备注、间隔不超过 30 分钟才合并为
「开始–结束 · 操作人 · 状态切换 N 次，最后为「X」」；同一天结束只写时分，同一分钟只写一个时间，跨天写完整。
指派首次写「指派 X」，改派写「指派 A → B」。标签页与记录展开状态不持久化。

组件目录 `ui.catalog >= 5` 时使用 `Menu`、浅色胶囊、小号下拉与色点；更旧的 Orca 退回现有徽标、彩色圆点字符，
「⋯」点开后在卡片内出现「编辑」「删除」一行。

「发版」按钮调用 `tasks.release`，只登记已发版、不执行发版（按钮悬停提示写明），点一下即生效，失败走面板的「操作失败」提示。
「待发布」时不再提示「子任务已全部完成，可确认任务」。

用例通过提示（任务卡片「验收」页与子任务「用例」页同一判定，与命令检查口径一致）：须同时满足
当前登记最近一次面板运行已结束且通过数等于总数（在跑、被停止、没跑成都不算；只有人工用例的清单不看运行）、人工用例全部通过、
清单读得出来、任务自己没有未完成的子任务（已取消不算）。显示「验收用例已通过，可改为已完成」；需要发版的任务改为「可改为待发布」，
已在「待发布」的不再提示。终端手工执行的结果只显示、不提示。

人工用例（用例页与子任务「用例」页的清单里，编号前带「人工」标签）：状态只看标记（通过 / 失败 / 待执行），与脚本执行无关；
标过的行显示「主人 · 月-日 时:分」和失败原因。有人工用例时，用例页、子任务「用例」页、任务卡片的结果下方固定一行
「人工用例：通过 X / 失败 Y / 未标 Z」，标记文件损坏时再加「标记读不出来，请重新标记」；没有人工用例时这些都不显示。
只有用例页能标：展开人工用例后，紧跟其后的一行（不可点击，免得点按钮时用例收起）给「通过」「失败」；点「失败」出现原因输入框
（选填，最多 500 字）与「确认失败」「取消」。脚本在跑时也能标；清单只有人工用例时不显示「开始验收」。
标记失败在原处显示原因；登记已换时原因显示在结果下方，并换成新清单。收到 `tasks.changed` 重读眼前显示的验收状态。
展开的用例与没提交的失败原因重开面板仍在，从别处进入用例页时清空。

「待发布」只出现在需要发版或当前就是「待发布」的任务的状态下拉里（卡片与表单相同），子任务没有。
状态下拉与指派下拉：推进按钮待处理→进行中→待验收→已完成（需要发版的任务为 待验收→待发布，「待发布」不显示推进），已完成 / 已取消不显示；指派占位「指派」，已指派时直接显示当前 Bot，
选项为 Bot 列表（已暂停标注「（已暂停）」），已指派任务多一项「重新发送给 X」。选中只是待发，点「派给」才发送。
Bot 列表在面板打开时预取并缓存；取不到 / 为空时下拉禁用并给刷新按钮。

新建 / 编辑（同一面板内切换成表单，取消返回列表）
┌ 新建任务 ───────────────────────────┐
│ 标题* [ ] │
│ 来源 [ ] │
│ 优先级 (●高 ○中 ○低) │
│ 是否需要发版 (●不需要 ○需要) │
│ 状态 [待处理 ▾] │
│ 计划日期 [YYYY-MM-DD] │
│ 截止日期 [YYYY-MM-DD] │
│ 描述 [多行 ] │
│ [保存] [取消] │
└────────────────────────────────────┘
子任务表单只有标题和描述。编辑时改「是否需要发版」不会自动改状态。

```

空列表显示「还没有任务，点『新建』登记第一条」。

## 6. 代码分层（为接入任务页做准备）

- `src/domain/`：纯 TS，无 Node / Orca 依赖（第二期新增 `assign-message.ts`：指派消息正文；`task-rules.ts` 增 `applyAssign`、`filterTasks` 的 `assignee` 条件）。`task-model.ts`（类型、状态/优先级常量与中文名、分类映射）、`task-rules.ts`（校验、新建/更新、逾期计算、筛选、排序）、`task-source-adapter.ts`（把 Task 映射成任务页通用 issue 形状，见第 7 节）。
- `src/storage/task-file-store.ts`：Node fs 读写 tasks.json（原子写、.bak、损坏保护、schemaVersion 迁移、跨进程文件锁 `file-lock.ts`）；`task-file-watcher.ts` 监听外部改动。
- `src/integration/orca-cli.ts`：定位并调用 orca 命令行（只读 Bot 列表），经可注入的 `RunOrca`；`src/integration/orca-host-handoff.ts`：经宿主方法 `bots.handoff` 给 Bot 发 handoff，并把宿主的拒绝原因翻成中文提示。
- `bin/task.mjs`：状态回写命令（无依赖，独立实现同一套数据格式与规则）；`src/integration/cli-installer.ts` 把它同步到 `<数据目录>/bin/task.mjs`。
- `src/worker.ts`：只做注册 `tasks.*` 处理器 → 调 domain + storage → 推送 `tasks.changed`。
- `src/panel.tsx`（及拆出的子组件文件）：只通过 `plugin.request('tasks.*')` 访问数据，不直接读写存储；筛选、排序、逾期统计调用 `domain/task-rules.ts` 的纯函数（面板可 import 相对文件）。

## 7. 接入任务页的扩展方式

现状：Orca `contributes.taskSources` 仅为保留位（`orca/src/shared/plugins/contributions/plugin-contribution-points.ts:92,104,114-118`），规划为「以数据声明、由 worker 填充任务」的 issue 提供方。上游开放后预计只需：

1. `orca-plugin.json` 的 `contributes` 增加一项（字段名以上游最终格式为准）：`"taskSources": [{ "id": "local-tasks", "title": "本地任务" }]`。
2. `src/worker.ts` 增加几行：按上游 API 注册该来源，例如 `orca.taskSources.provide('local-tasks', async (query) => listTasks(query).map(toTaskSourceItem))`，状态变更回调里调用已有的 `setStatus` / `update`。
3. 不动数据文件与 domain；只在 `task-source-adapter.ts` 按上游最终字段名微调映射。
   字段映射（`toTaskSourceItem`）：
   | 本地字段 | 任务页通用字段（参照 LinearIssue / JiraIssue） | |---|---|
   | id | id |
   | key (T-12) | identifier / key |
   | title | title |
   | description | description（Markdown） |
   | status + 中文名 | state { id, name, type: unstarted/started/completed/canceled } / status |
   | priority high/medium/low | priority：Linear 数值 2/3/4；Jira 名称 High/Medium/Low |
   | source | reporter.displayName |
   | assignee | assignee.displayName（Linear `assignee { displayName }` / Jira 同名字段；未指派为 null） |
   | dueDate | dueDate |
   | planDate | startDate（任务页暂无，放 metadata） |
   | labels | labels |
   | createdAt / updatedAt | createdAt / updatedAt |
   | — | url：无（本地任务无外链） |

## 8. 不涉及（第一期）

- 不改 Orca 原有任何文件；不碰编排看板、工作区、分支目录；不做与 TASK.md / 看板的关联。
- 不做提醒通知、导入导出、多人同步（留给后续期）。

## 9. 实现与原 spec 的差异

- 面板的表单草稿（`draft`）、卡片展开（`expanded`）、删除确认（`deleteArm`）也用 `persist: 'plugin'` 的 atom 保存：组件面板没有别的方式在 `orca plugin check` 场景里预置这些状态。后果：未保存的表单重开面板仍在；删除确认带时间戳，超过 3 秒即失效（不会被误确认）。
- 新增 `src/panel-state.ts`、`src/node-shim.d.ts`；数据目录支持环境变量覆盖。
- 无日期选择器：日期用文本框填 `YYYY-MM-DD`。
- 界面 v4（极简卡片，第二期）：折叠态操作行只有「状态 + 推进」和「指派」；编辑 / 删除（带文字的按钮）、更新时间、指派时间、指派历史、操作记录都在展开详情里；元信息一行省略、不含更新时间；标题 16px。指派流程：下拉选 Bot（可随时改选）→ 「派给」才发送、× 取消；待发 / 发送中状态与推进让位；全局只有一张卡片处于待发；发送失败保留选择。Bot 列表面板打开时预取缓存（`tasks.bots`），重开面板才刷新；待发选择、发送中、错误、Bot 列表都不持久化。
  - 宽度预算（以右侧栏 360px 为参照，源码依据：`PluginDeclarativeView` 容器 `p-3` 左右各 12 且 `scrollbar-gutter: stable`〔`scrollbar-sleek` 槽最多 12〕→ 面板内容区 ≈ 360 - 24 - 12 = 324；卡片 `border` 2 + `paddingX sm` 左右各 8 → 卡片内可用 ≈ 306，再留约 8 的余量按 298 算）：状态下拉 Box 116 + 推进 24 + 间距 4 + 4 + Bot 下拉上限 150 = 298。Select 触发器固定 `h-8 text-sm px-3`、值单行省略，Box 宽度 = 文字宽 + 内边距 24 + 边框 2 + 文字与箭头间距 8 + 箭头 16 + 余量 8，夹在 84–150 之间；比 Starting Bot 更长的名字用省略号。
  - 已指派后无法再选「同一个」Bot 触发重发（Select 选同值不触发 onChange），所以下拉里单独放「重新发送给 X」项。
- 0.6.0 卡片改版见第 5 节，取代下面 v2 / v4 关于卡片布局的描述。宽度预算（360px，卡片内可用 ≈ 306）：小号状态下拉 96 + 推进 24 + Bot 下拉上限 120 + 菜单 24 + 箭头 24 + 间距 16 = 304。
- 界面 v2：筛选下拉隐藏标签、选项文字自带含义（如「全部优先级」）；优先级用彩色文字而非徽标；卡片状态改为浮层 Select（选项带彩色圆点 emoji，v4 起 Box 限宽 116）加「推进到下一状态」图标按钮（v3 撤掉了 v2 的原位展开状态条与 `statusMenu` atom）；卡片三行：标题行（优先级 + 标题 + 到期徽标 + 展开图标）→ 元信息行（编号开头）→ 操作行；编辑 / 删除为图标按钮；统计行中逾期、今天到期为 0 时不显示；卡片元信息合并为一行，空项不显示。

## 10. 指派与回写（第二期）

### 指派（`tasks.assign { id, bot }`）

1. 读任务，生成 handoff 消息：主题 `任务 T-n：标题`；正文含编号、标题、来源、优先级、计划日期、截止日期、描述，末尾写明状态回写方法（开工 `doing`、交付 `review`〔待验收〕、`done`〔已完成〕须主人在面板跑过验收且全部通过，否则命令拒绝；并写明不要代跑、不要直接改数据文件；正文写明是否需要发版，需要的，父任务给 `release` 命令、「已完成」由主人点「发版」登记，子任务仍给 `done`），命令形如 `node '<数据目录>/bin/task.mjs' status T-n doing --note "…" --by '<Bot 名>'`。路径是固定位置而不是插件安装目录：安装目录带内容哈希（`plugins/local.task-manager/<哈希>/`），每次重装都会变，已发给 Bot 的消息会失效。每次指派前，把插件目录里 `bin/` 下的命令脚本（清单见 `src/integration/cli-installer.ts`）复制到 `<数据目录>/bin/`（内容不同才覆盖，tmp + rename，入口 `task.mjs` 最后）；复制失败则抛 `cli_install_failed`，不发送、不改数据。此外后台启动后第一次 `tasks.list`、子任务改动、保存验收设置时也同步（失败只写日志）；worker 激活时不写数据目录。路径用单引号包裹以容纳空格。
2. 调宿主方法 `bots.handoff { bot, title: <主题>, body: <正文> }`（需 capability `bots:handoff`），给该 Bot 新开会话并投递 handoff。**指派不用 `orca orchestration send`**（验收通过通知与打回修复是例外：它们要发进已有会话，而 `bots.handoff` 只会新开会话；命令显式带 `--from task-manager-plugin`，不靠终端身份，见「验收通过通知」）：不带 `--from` 的命令行发送要靠调用方的终端或会话身份，worker 没有（环境变量被收窄），CLI 会隐式借用焦点工作区的活动终端，Orca 重启后直接报错。发件人由 Orca 按调用方插件确定为 `plugin:local.task-manager`，插件不传也不能传；Bot 读到的发件人是「plugin "任务管理" (local.task-manager)」，不会显示成主人的指令。先用 `orca.host.has('bots.handoff')` 判断宿主有没有该方法，没有则直接报 `orca_outdated`（不准备脚本、不改数据）。
   - 回复：插件不收信。投递的信里没有 `[Reply:]` 提示，并声明「插件不接收回复」；正文开头写「此消息由任务管理插件发送，插件不接收回复，进展请用下面的回写命令」。Bot 若仍对它 reply，Orca 会拒绝并说明（`plugin_no_reply`：「plugin:… is a plugin, and a plugin does not receive replies, so no reply was sent…」），不会把回复投进别人的信箱；请求结束的通知按「发件人已不在」安静处理（不给插件、也不给别人发信）。
3. 成功后才写数据：`assignee=bot`、`assignHistory` 追加（bot、时间）、`activity` 追加一条 `assign`；状态为「待处理」时改「进行中」（写进该条记录的 note），其他状态不动；推送 `tasks.changed`。
4. 发送失败：不改任何数据，按原因抛第 4 节列出的 code 与简短中文（原始原因写日志）。消息已发出但落盘失败时，错误文案会明说「已发给 Bot，但记录指派失败」。
5. 可重新指派给别的（或同一）Bot，历史保留。

- 读 Bot 列表仍用 orca 命令行（`orca bot list` 不需要终端或会话身份）。orca 命令行定位（worker 环境变量被收窄，GUI 启动时 PATH 里可能没有 orca），依次尝试：宿主可执行文件同级的 `../Resources/bin/orca`（App 包内）→ PATH 中的 `orca` → 常见安装位置（`/Applications/Orca.app/…`、`~/Applications/Orca.app/…`、`/usr/local/bin/orca` 等）。都找不到时报「找不到 orca 命令行工具」。
- `tasks.bots`：先判断宿主有没有 `bots.handoff`（没有报 `orca_outdated`）；有则实时执行 `orca bot list --json`，取 `result.bots[]` 的 name / agent / specialty / paused。已暂停的 Bot 现在发不出去（宿主答 `bot-paused`），面板应标注或禁用。
- 读 Bot 列表经可注入的 `RunOrca`（`worker.ts` 的 `setWorkerDeps`，仅测试用），测试不会真的执行 orca；发送走宿主方法，测试用 `orca/testing` 的 `mockHost`（可配 `results['bots.handoff']`、`capabilities`），断言指派时不调用命令行、清空终端/会话环境变量后仍照常发送。

### 回写命令（`bin/task.mjs`）

- `node bin/task.mjs status <T-n> <todo|doing|review|release|done|cancelled> [--note "…"] [--by "…"]`；`--help` 查看用法。
- 回写人：`--by`，缺省取环境变量 `ORCA_TASK_BY`，再缺省记「命令行」；实际生效的回写人是「主人」时一律拒绝（见「方案确认」）。旧状态与新状态相同时不改动、不记录。
- 记入该任务 `activity`（时间、回写人、`status`、旧 → 新、note）并刷新 `updatedAt`。
- 数据目录解析（含 `ORCA_TASK_MANAGER_DATA_DIR`）、原子写 + `.bak`、损坏保护、schemaVersion 检查与 worker 一致；v1 文件由命令迁移后写回 v2。数据文件不存在时不创建，提示先在面板创建任务。
- 退出码：0 成功；1 失败（编号不存在 / 文件损坏 / 版本过新 / 被占用 / 写入失败）；2 用法有误（参数缺失、状态非法、编号格式不对）。错误信息输出到 stderr，均为中文。

### 完成检查

- `status <编号> done` / `release` 先检查再改，检查与改状态在同一把数据文件锁内；验收用例只在改这两种状态时检查，面板手动修改不检查（`review` 与进开发另查方案确认，见「方案确认」）；已是目标状态时提示无需更新，不检查。
- 发版（最先检查，stderr 只加 `失败：`）：子任务改 `release` 拒绝；不需要发版的任务改 `release` 拒绝并提示用 `done`；需要发版的任务改 `done` 拒绝，未到「待发布」提示用 `release`，已在「待发布」提示等主人点「发版」。主人改成不需要发版后，`done` 按下面的检查处理。
- 用哪份登记：自己登记了用自己的；子任务没登记时用父任务的登记和父任务的执行记录；都没有则拒绝（有子任务的父任务例外，见下）。
- 通过：与当前登记（引用与产品提交）完全一致的面板执行里取最近开始的一次，须已正常结束且清单里每条用例通过。失败、没跑成、被停止、没结束、有用例没执行或被跳过、清单为空、记录读不出来都不算。退出码 0 与 3 都算通过，不看 `final_status`。终端手工执行的结果不算。
- 本任务（子任务）同一登记（按该次 `request.json` 的 `taskId`、`itemId`、引用与产品提交认；旧版没写 `taskId`、`itemId` 的认不出归属，一律算在内）有比最近一条可读记录更新或同一秒的执行目录而 `run.json` 缺失、读不出来时，命令按没跑成拒绝，不退回用更早的结果（面板显示不变）；重新验收通过后放行。`run.json` 先写临时文件再改名；命令在锁内调用 `ps`、`git` 各限时 4 秒，超时即拒绝。
- 登记改成不同内容后旧结果作废；内容相同的重复登记、换回原内容时原结果仍有效。
- 父任务另要求未取消的子任务全部「已完成」，父任务自己登记了用例的还须通过。有子任务且没登记的父任务，没有未关闭子任务且至少一个「已完成」即通过；全部取消按「还没有子任务」拒绝（见「方案确认」）。`release` 与 `done` 用同一套检查。
- 人工用例：自动用例检查通过后再查清单 `manual` 里的用例，规则见「人工用例」。
- 拒绝：退出码 1，状态、操作记录、派发关联不变；stderr 为 `失败：<编号> 不能改为「<已完成|待发布>」：<原因>`，借用父任务登记时原因前加「（用父任务 T-n 登记的用例）」。多种原因只报一个，顺序：方案确认 → 发版 → 子任务没完成 → 用例。
- 判定在 `bin/task-gate.mjs`，须与面板判定（`acceptance-runs.ts`、`acceptance-run.ts`）一致。

### 文件锁

- 锁文件 `tasks.json.lock`，`wx` 独占创建，内容 `{pid, token, at}`；worker 与命令行的读-改-写都先拿锁（worker 同进程内仍先排队）。
- 残留锁判定：持锁 pid 已不存在、或锁龄超过 30 秒、或内容不完整且文件超过 30 秒，视为过期；接管时重读确认仍是同一把再删除重抢。解锁只删自己的锁。等待超过 10 秒报「数据文件正被其他进程占用」。
- 已知局限：两个进程同时接管同一把过期锁存在毫秒级竞争窗口（先重读比对缩小，但不是内核级原子）；跨机器共享目录（网络盘）不保证 pid 判断有效，靠锁龄兜底。

### 监听外部改动

- worker 监听数据目录中的 `tasks.json`（目录监听，因为写入用 rename 替换文件），去抖 120ms 后比对内容：与自己最近一次写入、或上次已推送内容相同则跳过（自己的写入不会重复推送，也不会形成循环），否则推送 `tasks.changed`。数据目录尚不存在时，首次写入后再开始监听。

### 筛选

- `filterTasks` 的 `TaskFilter.assignee?`：`'all'`（默认）/ `'unassigned'` / `assigneeFilterOf(bot)`（即 `bot:<名字>`）。

## 子任务与开发进度（0.4.0）

### 数据

- `schemaVersion` 仍为 2。任务新增可缺字段 `nextSubSeq`、`subtasks`、`acceptance`；`assignHistory[]` 新增 `chatId`。类型见 `src/domain/task-model.ts`。类型不对按文件损坏处理；登记内容类型对但格式不合格只拒绝验收。
- 子任务操作记录的动作为 `create` / `assign` / `status` / `progress`，父任务仍只有 `assign` / `status`（旧版可读）。面板改阶段记一条 `progress`。

### 请求

`subtasks.create` / `update` / `delete` / `pass` / `assign` / `link` / `plan` / `planFile` / `openPlanFile`、`tasks.progress`、`acceptance.cases` / `start` / `status` / `stop` / `mark` / `openShot` / `projects` / `detect` / `saveProject` / `removeProject`，入参出参见 `src/protocol.ts`。

### 规则

- 添加子任务（`subtasks.create` 与命令 `add` 一致，规则在 `src/domain/subtask-rules.ts` 与 `bin/task-gate.mjs` 各一份）：已取消拒绝「任务已取消，请先改回进行中」；已发布（`done`，且 `needsRelease` 或最后一条 `status` 记录是 `release` → `done`）拒绝「任务已发布，不能再建子任务，请新建任务」（请求 code `closed`，命令退出码 1）；`done` / `release` 添加后在同一次写入里改为 `doing`，记「新建子任务 T-n.m，自动改为进行中」（命令另输出「T-n 已由「…」自动改为「进行中」」，状态没变不输出），不带 `link`，所以旧的验收结果与子任务完成时间不会让它马上变回。面板：已发布不显示「添加」，已取消置灰并把原因写在卡片上。
- 打开派发会话（0.15.0）：`dispatches.open { dispatchId, title }` → `{ ok: true }`，后台调宿主方法 `orchestration.openWorker { dispatchId, title? }` → `{ opened, superseded? }`（`opened: false, superseded: true` 是打开途中主人点了别处，按成功返回、不显示红字）（Host API 1.13，权限 `workspace:write`，先 `host.has`）。错误：`invalid`「派发编号格式不对（应为 ctx_…）」（不调宿主）、`orca_outdated`「当前 Orca 版本不支持打开会话，请更新 Orca」、`not_opened`「没能打开会话：会话可能已被清理，或所在工作区已删除」、`capability_denied`「没能打开会话：请在 Orca 里给插件开启「打开你的工作区和文件」权限」、`open_failed`「没能打开会话，请稍后重试」；原始原因只写插件日志。面板只显示这几句固定中文（真实 Orca 会把自定义 code 改成 `action_failed`），请求超时等其他失败统一显示 `open_failed` 那句。面板：整行可点，打开中重复点击忽略，错误写在该行下方，再点时清除。
- 子任务一层，最多 50 个，编号 `T-3.1` 起只增不减；状态可任意改；变为进行中时待处理的父任务开工（说明记「T-3.1 开工」）。
- 指派成功才记录负责人、历史（含会话编号）与操作记录；父任务负责人不变；同一子任务指派中返回 `busy`，关闭的返回 `closed`。
- 派发归类：一条派发可归到多个子任务，显示在每一个下面。取手动关联的全部子任务、指派会话对应的子任务、上一条派发（`followUpDispatchId`）归到的全部子任务三者的并集；都没有而发起会话是父任务指派会话则为未归类；否则不显示。
- 关联：`link`（命令与面板 `subtasks.link`）只把派发加到目标子任务，重复关联不改数据；`link --remove` 只取消目标子任务；`subtasks.link` 的 `subId` 为 null 时从所有子任务移除。面板不提供归类入口（0.19.0 起），手动归类用命令 `link`。
- 自动关联：命令对子任务执行 `status` / `progress` 成功时，关联 `child.sessionId` 等于 `CLAUDE_CODE_SESSION_ID` 的派发（多条取 `recordedAt` 最新），新关联时打印「已自动关联派发 ctx_…」。状态相同时状态与操作记录不变，仍补关联。认不出或记录文件不存在、损坏时不关联、不报错。记录文件取 `ORCA_TASK_MANAGER_RELATIONS_FILE`，否则默认数据目录上一级的 `session-relations.json`；设了 `ORCA_TASK_MANAGER_DATA_DIR` 而没设前者时不关联。派发记录只读。
- 方案（0.14.0 起支持多文件）：子任务可缺字段 `plan: { path, by, at, files?: [{ id, kind: 'text' | 'image', path, by, at }] }`，缺少或 null 为未登记，`schemaVersion` 不变（2）。`files` 缺省 = 旧的单份登记（按一项显示，id 为 `legacy`）；类型不对、`kind` 取值错、编号重复或不是 `[A-Za-z0-9_-]{1,100}`、超过 50 项按文件损坏处理，命令与面板口径一致。`path` 为空串 = 文字说明；外层 `path` 取第一个文本项（没有取第一项），`by / at` 取最近一次改动。旧版读写时保留 `files`；旧版重新登记或取消会整体覆盖 `plan`，新版按其结果显示。
  - 命令 `plan <子任务>`：`--file <路径…>`（可重复、可一次多个、目录递归展开并跳过隐藏项 / `node_modules` / 软链接）追加登记，同一路径更新且位置不变；`--text` 登记或更新唯一的文字说明，内容每个非空行都是本机路径时拒绝（带空白的行只有整行确实是磁盘上存在的路径才算）；`--remove` 取消全部，配 `--file` 按路径或目录移除（`文字说明` 移除文字说明）。`--file` / `--remove` 不能与 `--text` 同用。支持 UTF-8 非空文本（≤1 MB）与 png / jpg / webp / gif（≤8 MB，按文件头识别）；目录里跳过的文件最多逐个说明 50 条，其余写「另有 N 个文件也跳过了」；单独指定的不合格文件或超过 50 项时退出码 2、全部不登记。只登记正式的 spec 和原型，不收聊天临时目录（chat-scratch）里的文件：用户填的路径或解开软链接后的路径落在 32 位十六进制的会话目录内时，整条命令拒绝（退出码 2）；`--remove` 不受限。登记不改状态、阶段和操作记录（对方案确认记录的影响见「方案确认」）。
  - 存档：`<数据目录>/plans/<子任务 id>/<项编号>.<时间指纹>.<原位置指纹>.<白名单扩展名>`，更新写新版本，数据写成功后才清理旧版本；`plans/<子任务 id>.md` 继续写第一个文本项（没有文本项写文件清单）供旧版面板显示。任何写失败时登记与内容保持原样、不留临时文件。`--remove`、面板删除子任务或父任务时删掉全部存档和图片显示副本（图片目录记在 `plan-images.json`），原文件不动。
  - 请求：`subtasks.plan` 返回清单（含 `openable`，不含正文）；`subtasks.planFile` 返回文本的一段（`part` 从 0 起，每段最多 60000 字，`hasMore`）或图片 `src` / 显示不了的原因；`subtasks.openPlanFile` 只凭编号按最新登记取路径，原文件仍在原处且内容与登记的一致时开原文件，否则开存档（返回 `opened`）；只打开 md、markdown、txt、html、htm、json、yaml、yml、csv、xml、svg、log、sql 与图片（按扩展名）。错误 `not_found` / `plan_missing` / `unsupported` / `open_failed`。
  - 指派消息要求每个子任务只登记自己的那份并附命令（任务消息按归收件 Bot 且未完成、未取消的子任务列，最多 3 条）；`show` 列出每一项。
- 派发状态：有验收记录或手动完成 `accepted`；完成且等主人且有续派 `handed_on`；`review` / `reply`；`done`；`failed`；`running`；其余 `unknown`。归类与状态里的续派取派发文件，缺时用 `worker-show` 的 `followUpOf` / `handedOnTo`；手动归类（含继承）且还不知道续派的已结束派发最多每分钟复查一次；归到多个子任务的派发每轮也只查一次。
- 验收登记：引用 `<QA仓库>@<SHA>:cases/<用例>`、产品 `<仓库>=<SHA>`；名称以小写字母或数字开头，用例名不含 `_`。读数据、读用例、执行前都校验。命令另记 `workdir`（缺省当前目录）；旧登记没有该字段。
- 验收设置（0.5.1）：`<数据目录>/acceptance-projects.json`，只经面板请求修改，加锁、原子写、`.bak`、损坏拒绝写入。保存时校验目录、git 仓库、可读的环境变量文件、用例仓库 `HEAD` 里的用例目录与环境配置、本地 Runner 仓库含指定提交。
- 用例目录（0.13.0）：项目字段 `casesDir`（`schemaVersion` 仍为 1，旧文件缺省按 `cases`，读取时不改写）。须为相对目录、各级只含 `[a-z0-9._-]`、最后一级 `cases`，`erp-docs` 只能是 `qa/automation/cases`，且 `HEAD` 里是目录。环境配置：一般仓库查 `<用例目录上一级>/envs/<profile>.json`；`erp-docs` 查 Runner 指定版本的 `qa/automation/scripts/envs/<profile>.json`（Runner 是网址时不查）。登记、`tasks.json`、`run.json` 仍用 `:cases/<用例>`；读清单、`request.json` 与 `--acceptance-ref` 用 `:<用例目录>/<用例>`；比对 `result.json`（及命令读 `request.json`）时忽略 `cases/` 前的上级目录。保存设置后清单缓存作废。场景表列名后允许带一段括号说明。
- 认项目：有 `workdir` 取包含它的最深根目录（先解析软链接），仓库名不一致 `project_mismatch`；没有则仓库名唯一时认；否则 `project_unset`。执行不读 `~/.qa`，建议值才读。
- 用例清单：从项目设置的用例仓库的登记提交读 `manifest.json` 与 `acceptance.md`；用例编号重复按清单格式不对处理。
- 执行：独立进程组运行 `bin/acceptance-launcher.mjs <执行目录>`，把项目设置指定版本的 Runner 克隆到临时目录（用例仓库位置经本次执行的 `repos.json` 与 `QA_REPOS_FILE` 传入）执行 `accept.mjs run --evidence-root <证据根>`（证据根见下一条）；取值作为独立参数传递（`node --` 避免 Node 截走 `--env-file`）。状态只由执行目录文件与进程存活得出；停止前确认进程组里有命令行带本次 `runId` 的进程。
- 证据目录（0.26.0）：项目字段 `evidenceDir`（`schemaVersion` 仍为 1，旧文件缺省空串，读取时不改写）；填写须为绝对路径或 `~` 开头、无控制字符、已存在时是目录。有效证据目录（0.26.1）= 填的值，没填则 `<项目 root>/.qa/evidence`，只在 `evidenceDirOf` 计算，默认值不写进设置。开始时把有效目录记进 `request.json` 与 `run.json` 的 `evidenceRoot` 并作为证据根；没记的旧记录仍从 `<执行目录>/evidence` 读。记了 `evidenceRoot` 的执行只认 `output.log` 第一行 `run_id=<用例名>-<14 位时间>-<随机>` 同名的证据子目录，格式不合或没有则按没跑成；规则在 `bin/task-gate.mjs` 的 `evidenceRuns`，面板与命令共用。终端结果读旧位置 `~/qa-evidence`（只读回退）加认出项目的有效证据目录，认不出只读旧位置，位置取文件实际所在目录。指派、指派子任务、打回消息末尾按登记认项目写过程文件位置（认不出列出全部有设置的项目及其有效目录；一个项目设置都没有或设置读不出来才不写）。
- 状态：停止 > Runner 未退出且进程在 `running` > 已退出且有一致的 `result.json`（按 `outcome`；PASS 但退出码不是 0 / 3 按 `blocked`）> `blocked`。启动脚本在 Runner 退出时立即写 `exit.json`，之后才清理临时克隆。
- 结果：面板与终端的权威结果取结束时间最新的（`source`），都没有才显示 `_local` 自测。

### 人工用例（0.8.0）

需要主人亲眼看的验收项也写进清单，主人在面板逐条标「通过」或「失败」。

- 清单：`manifest.json` 可缺的顶层字段 `manual`，与 `suites` 并列：`"manual": [{ "id": "M01", "scenario": "S19", "title": "面板拖到最窄时没有横向滚动条" }]`。前置条件、操作、期望结果写在 `acceptance.md` 的场景表里，按 `scenario` 对应。缺编号、缺标题、场景对不上、编号与任何用例重复，整份清单按格式不对处理。自动、人工合计至少一条。验收脚本只读 `suites`。
- 用例顺序：自动在前、人工在后，`acceptance.cases` 每条带 `manual`。
- 开始验收只跑自动用例，通过数与总数不含人工；`run.json` 的 `cases` 只含自动用例，另有 `manual`（人工编号）。只有人工用例时 `acceptance.start` 拒绝（`invalid`）。
- 标记存 `<数据目录>/acceptance-manual/<任务或子任务 id>.json`：`{ registrations: [{ ref, products, manual, manualOnly?, marks: { M01: { status, reason, by, at } } }] }`。只能经面板请求 `acceptance.mark` 写入，命令没有入口；与 `tasks.json` 同一把锁，先核对当前登记，临时文件替换，不改 `tasks.json`、不产生操作记录，写完推送 `tasks.changed`。原因最多 500 字，只在失败时保存。
- 标记绑定登记（引用与产品提交）：换成不同内容后回到未标，换回原内容时仍有效；重跑自动用例不清除。删除任务或子任务时文件保留。子任务借用父任务登记时用父任务的标记。
- 只有人工用例的清单没有执行记录：面板读清单或状态时写入一条空标记的条目（`manualOnly: true`），命令据此区分「没标」与「没跑过」；面板从没打开过时按没跑过拒绝。
- 文件损坏：`acceptance.status` 返回 `marksCorrupt: true`、人工用例按未标返回；命令拒绝；下次写标记前把坏文件改名为 `<原名>.corrupt-<时间戳>`。
- `acceptance.status` / `stop` 另返回 `manualIds`（清单读不出来为 `null`）、`manual`（编号 → `{ status, reason, at }`）、`marksCorrupt`。清单按登记缓存；读不出来的 30 秒后才重读。
- 命令检查（自动用例通过之后）：没标或失败的拒绝「还有人工用例没通过：M01（没标）、M03（失败）。请主人在面板的用例页查看并标记」；只有人工用例且一条没标「人工用例还没有标记。请主人在面板的用例页逐条查看并标记」；标记文件损坏「人工用例的标记读不出来。请主人在面板的用例页重新标记」。
- 旧版写的执行记录没有 `manual`：命令按该次 `repos.json` 的用例仓库读登记提交的清单补查，读不出来按「没跑成」拒绝。
- 指派消息写明：需要主人目测的项写进清单的 `manual`，不要只写在文档里，并给一行格式示例。
- 0.7.0 忽略 `manual`；只有人工用例的清单在 0.7.0 里提示格式不对。

### 就地验收、截图、直接通过、步骤条（0.9.0）

- 子任务「用例」页点「验收」立即开始跑、不跳页，就地显示进度与用时、停止、结论、逐条结果与人工标记，跑过后按钮叫「重新验收」；借用父任务登记时跑父任务的用例、结果记在父任务上。只有人工用例时没有按钮，写「只有人工用例，逐条标记即可」。停在该页执行中时每秒更新。任务卡片「验收」页的按钮仍打开用例页。
- 用例页与子任务「用例」页分「自动用例（N）」「人工用例（N）」两组，没有的组不显示，人工计数在人工组标题下。
- 截图约定：测试写到 `{REPORT_DIR}/screenshots/`（即 `<证据目录>/raw/<suite>/screenshots/`；测试代码里取环境变量 `QA_REPORT_DIR`），文件名为用例编号后直接接扩展名或 `-`，同时匹配多个编号的只归给最长的那个。只认 png / jpg / jpeg / webp、不超过 8 MB 的普通文件，软链接（文件与 `screenshots` 目录）不认，解析后须仍在本次执行目录内；每条最多 20 张，按文件名排序（数字按大小）。`AcceptanceRun.shots`（用例编号 → 文件名）只含当前登记最近一次执行，没有则缺省；列截图失败不影响执行状态。指派消息写明该约定。
- `acceptance.openShot { taskId, subId, runId, caseId, name }`：后台重新列一遍，只打开列出来的文件（macOS `open`、Linux `xdg-open`、Windows `explorer.exe`，不经过 shell）。执行编号不是最近一次或文件不在列表里 `not_found`，系统打不开 `open_failed`。
- `subtasks.pass { taskId, subId }`：子任务与父任务都没登记且子任务未关闭时，改为已完成，记「主人 · 没有验收用例，主人直接通过」。锁内检查；`not_found`、`closed`、`has_cases`（「已登记验收用例，请在用例页验收」）。面板点击后就地确认「没有验收用例，确认直接通过？子任务会改为已完成」。命令没有入口，完成检查不变。
- 步骤条为五步：方案 → 开发 → 测试 → 审查 → 验收。「验收」不能由 `progress --stage` 设置。看子任务自己的登记，没登记看父任务的：子任务已完成，或当前登记的自动用例最近一次面板验收全部通过且人工用例全部通过（只有人工用例的看人工）为完成；正在跑、有失败、没跑成、被停止、人工用例标了一部分或有失败为进行中；没跑过也没标过、没有登记、状态未读到、已取消且未全部通过为未到。验收点亮时前四步算完成；没汇报过阶段但验收点亮或完成时也显示步骤条。

### 截图缩略图与验收联动状态（0.10.0）

- `acceptance.shotImages { taskId, subId, runId, caseId }` → `{ images: ({ name, src } | { name, error })[] }`。后台重新列一遍（规则同 `openShot`），复制到宿主方法 `storage.imagesDir` 给出的目录下 `shots/<登记所在 id>/<runId>/<内容指纹>.<扩展名>`，清掉同一 id 其他执行的副本。`not_found` 同 `openShot`（含该用例没有截图），宿主没有该方法 `unsupported`。
- 联动规则见 README「验收联动状态」。实现：`src/integration/acceptance-verdict.ts` 在锁外读结论（通过的口径直接用 `bin/task-gate.mjs` 的 `checkGate`）；`acceptance-link.ts` 在数据锁内核对登记与标记未变后，由 `src/domain/acceptance-link.ts` 按最新数据改状态。没有变化不写文件、不推送；一次只跑一个，运行中的请求合并为结束后补一次。
- `activity` 条目新增可缺字段 `link: { kind: 'passed' | 'failed' | 'recovered', registered }`（`registered` = 引用与排序后的产品提交），只有联动写；旧版与命令回写原样保留。
- 结论时间须晚于最后一次状态变更，且不早于启用时间（早于启用时间一律不改）。人工标记按实际时间记；只有恰与该任务最后一次状态变更同一毫秒时记晚 1 毫秒以分出先后，启用时间不参与推后。
- 父任务已取消时，子任务也不自动改。
- 一轮联动里执行目录只扫一遍（`bin/task-gate.mjs` 的 `scanRuns`，经参数传给 `checkGate`，命令行不传、行为不变）。通过 / 失败结论在内存里跨轮保留，执行记录、退出记录、标记都没变就直接用。
- 截图按不跟软链接的方式打开，按打开到的文件核对后限量读取。
- 一次联动从头到尾只用开始时的数据目录；换目录或 worker 停用后，不再开始新的读写（含补跑的一轮）。

### 没登记用例的父任务自动完成（0.12.0）

- 判定在 `src/domain/acceptance-link.ts` 的 `linkTask`，不读执行记录：父任务有子任务、没有登记、状态未完成未取消，子任务没有未关闭的且至少一个已完成，且最后一次子任务完成时间晚于父任务最后一次状态变更、不早于启用时间。例外：父任务最后一次状态变更是非主人（操作人不是「主人」）改为「待验收」时，从后往前跳过非主人改成「待验收」的记录和联动写的完成记录（`link.kind` 为 `passed`），拿遇到的第一条状态变更的时间比较（没有则用创建时间）；主人改回、发版登记、连带退回因此仍挡得住。
- 操作记录为「主人 · 子任务已全部完成，自动改为已完成（或待发布）」，`link: { kind: 'passed', registered: '' }`，因此联动完成的子任务失败退回时它一起退回（规则同有登记的父任务）。
- 指派消息：父任务的回写说明写明子任务全部完成后会自动完成；整套用例只在需要验子任务合在一起的效果时登记到父任务。

### 打回修复（0.11.0）

- `acceptance.sendBack { taskId, subId, ref, products, runId, caseIds }` → `Task`。后四项是面板当时显示的登记、执行、待打回编号；后台按最新数据重算，不一致 `stale`。另有 `no_assignee`、`closed`（已完成 / 待发布 / 已取消）、`busy`、`not_found`、`invalid`、`cli_install_failed`、`not_sent`（确定没发出去：找不到 Bot、Bot 已暂停、查 Bot 或会话的命令失败、原会话暂时查不清，message 为「没发出去：原因」）、`unsure`（发送命令报别的错或超时）；两者都不改数据、不自动重试。发出后记录失败时 message 为「已发给 Bot「X」，但记录失败，请不要重复打回：…」。成功推送 `tasks.changed`。
- 发出后记录失败时，后台在内存里记着这次：同一对象再来请求先补记录，补上且请求里有发过的用例就直接返回 `Task` 不重发，补不上继续报记录失败、不发。插件进程重启后记不住，再点会重发。
- `subId` 传正在看的子任务；借用父任务用例时记到父任务上，子任务已完成 / 已取消则 `closed`。
- `activity` 条目可缺字段 `sendBack: { registered, runId, caseIds, reasons?, detour?, home? }`（`reasons`：编号 → 打回时的人工原因；`detour`：没发到派出它的会话时的去向与原因原文；`home`：0.25.3 及以前的 `gone` / `none`，只读）：`action: 'assign'`、`by: '主人'`、`from` 为原 assignee、`to` 为收件 Bot、`note: '打回修复：…'`。记在登记所在的对象上，不改 `assignee`、`status`，不追加 `assignHistory`（它表示指派新开的会话，派发按它归类；0.25.2 及以前的打回追加过，旧数据不动）。旧版与命令读写保留该字段。
- 发送（`acceptance.sendBack`）：会话与通道同「验收通过通知」，同一套代码；借用父任务用例、任务自己的用例按任务定会话（没有派发与子任务指派两步）。先查 Bot 和会话，再按最新数据核对（收件人或要找的会话变了 `stale`），核对后到发起发送命令之间不读别的。后台 27 秒内给结论（查询合计最多 10 秒，其余留给发送；超时的命令子进程被结束），面板请求超时 45 秒。同一对象同时只发一次，仅限同一后台进程内。
- 规则在 `src/domain/send-back.ts`（面板与后台共用）：只认同一登记且同一 `runId` 的打回记录；没打回过的编号，或人工原因与最近一次打回它时不同，才算待打回；原因没改只是重标不算。
- 消息（`src/domain/send-back-message.ts`）：引用内容去控制字符与不可见字符；每条写成「[序号] 编号「标题」（自动 / 人工用例）」一行，任务、子任务、用例标题都放在「」里（自带的「」换成『』），重新登记命令带上次登记的 `--workdir`（没有时注明要在项目目录里执行），原因与报错摘要逐行加「> 」；正文不超过 65536，超长时依次压缩截图列表、报错摘要、标题，最后才截原因，并注明。
- 不影响联动：`lastChange` 不认这类指派条目。

### 文件

`src/domain/send-back.ts`、`send-back-message.ts`；`src/integration/send-back.ts`；`src/domain/acceptance-link.ts`、`image-header.ts`；`src/integration/acceptance-link.ts`、`acceptance-verdict.ts`、`shot-images.ts`；`src/domain/acceptance-manual.ts`、`src/integration/acceptance-case-loader.ts`、`acceptance-marks.ts`、`acceptance-manual-store.ts`、`src/domain/subtask-rules.ts`、`task-delete.ts`、`acceptance-shots.ts`、`task-release.ts`、`task-date.ts`、`dispatch-view.ts`、`acceptance.ts`、`acceptance-cases.ts`、`acceptance-report.ts`、`acceptance-run.ts`；`acceptance-project.ts`；`src/storage/acceptance-project-store.ts`；`src/integration/dispatch-reader.ts`、`acceptance-runner.ts`、`acceptance-projects.ts`、`acceptance-suggest.ts`、`acceptance-paths.ts`、`acceptance-error.ts`、`acceptance-launch.ts`、`acceptance-runs.ts`、`acceptance-process.ts`、`acceptance-shots.ts`、`open-file.ts`；`bin/acceptance-launcher.mjs`；`src/storage/task-file-schema.ts`、`plan-store.ts`；`src/domain/plan-files.ts`；`src/worker-subtasks.ts`、`worker-plan.ts`、`worker-progress.ts`、`worker-acceptance.ts`、`worker-shared.ts`；`bin/task.mjs`（命令）、`bin/task-data.mjs`（数据层）、`bin/task-plan.mjs`（方案）与 `bin/task-gate.mjs`（完成检查）。

### 界面

```

卡片（仅有子任务时多一行进度条）：子任务 1/3 · 1 个待验收 / 子任务已全部完成，还差本任务验收（父任务登记了用例）/ 子任务已全部完成，可确认任务（没登记）
展开区的「子任务」页（0.22.0）：
[全部 7][未完成 4][已完成 3] [＋ 添加]（不能添加的原因、「还有 N 个子任务未完成」在这一行上方单独成行）
T-3.2 标题 (进行中) Bot › （固定一行，标题和过长的负责人截断；Bot：单独指派的名字 / 跟随 X / 未指派）
[已完成 3 个（含已取消 1 个）▸]（点开后变 ▾，已结束的列在下面）
排序：未完成的不分状态按编号从小到大；已结束的（已完成、已取消混在一起）展开后也按编号。
筛选：「全部」下已结束（已完成、已取消）的默认收进折叠行，没有已结束的不显示折叠行，有已取消的写「含已取消 M 个」；「未完成」只列未结束的；
「已完成」直接列出全部已结束的。「已完成」的数量含已取消。筛出来为空写「没有未完成的子任务」/「还没有已完成的子任务」。没有子任务时只有「添加」。
展开 / 收起按任务长期记住；筛选按任务记，只在面板打开期间有效。
列表行不画进度条，阶段只在详情步骤条里看；展开的卡片会为自己登记了用例且未完成的子任务读执行状态。
展开区的「派发 N」页（0.20.0；N = 该任务下的派发数，关联多个子任务的只算一次；进度还没读到时只写「派发」）：
一个平铺列表（含未归类的），每条派发只出现一次，按派发时间从新到旧；条目与子任务详情「进度」页是同一组件（见下文，含分隔线、
整行可点打开会话、打不开时该行下方红字），不写所属子任务；页内没有「派发（N）与更新时间」表头
没有子任务的显示相同；没读到写「正在读取派发进度…」，没有派发写「还没有派发」（标签「派发 0」）
进度取不到的提示显示在本页
验收 orca@1a2b3c4 [验收] → 结果与提示：本任务的用例还没在面板验收，请点「验收」 / 上次验收没有跑完，请重新验收 /
还差 N 条人工用例 / 验收未通过：编号（红字）/ 还差子任务：T-3.1 / 验收用例已通过，可改为已完成（或待发布）
没登记时：没有子任务或子任务全部取消写「Bot 还没登记验收用例」；有子任务没做完写「有子任务时可以不登记用例，子任务全部完成后自动完成」；
都完成而任务未完成写「子任务已全部完成，可在上面改为已完成（或待发布）」；已完成 / 待发布 / 已取消且有子任务时不显示
验收用例页（点「验收」进入，替换整个面板）：‹ 返回 → 代码与用例版本 → [开始验收 / 停止 / 重新验收]、进度与用时
→ 整体结果 → 逐条用例（失败的带原因首行，点开看场景与完整原因）
顶部显示所属项目根目录；项目没设置时给「去设置」（按任务预填，保存后回到用例页），对不上时给「查看设置」
验收设置页（列表顶部的齿轮进入）：项目列表、旧配置「核对并保存」（只预填）→ 编辑页：九项设置、识别（只填空着的）、
保存（出错写在对应项下面）、删除（二次确认）；未保存的内容重开面板仍在
验收设置页项目列表下方「验收同步」：「待补记（N）」每条一框（子任务编号和标题、派发标题或编号、结束时间与完成方式、「补记」），底部「全部补记」；
「已补记（N）」同样逐条「撤销」与「全部撤销」；都不二次确认。没有待补记写「没有需要补记的验收」。操作中所有按钮不可点；部分失败写「成功 N 条」「失败 M 条」，
原因写在那一条下面。取不到时保留上次内容并给「重试」；旧版 Orca 或没权限只写一句原因。有待补记时任务列表顶部一行提示与「查看」
子任务详情（替换整个面板；0.6.1）：‹ 返回 T-3 / 刷新 → 标题行（编号、标题、状态、推进、Bot、「⋯」；换行、待发让位、删除确认、
旧版退回同任务卡片，删除后回到列表；Bot 下拉放宽到能写全「跟随 X」）→ 描述（没有时「没有描述」）→
进展总览卡（浅灰底，切标签时常驻：上半是五段步骤（第五步「验收」见上节），汇报过阶段就显示、不看状态，以最后一次汇报到的阶段为准：
之前的为完成、之后的为未到，汇报到的那步在待处理 / 进行中时为进行中、已取消时为完成，待验收 / 已完成则前四步全完成；
下半是最新进展原文和「操作人 · 多久前」；
两样都有才有分隔线，都没有则不显示）→ 标签页
[进度] [方案] [原型] [用例] [记录 N]
[进度]（每次打开默认）派发（N）与更新时间；每条一行、整行可点打开会话：状态胶囊、标题、「工作区 · 活动时间 · 报告：路径」、›，失败原因红字在下，打开失败的说明红字在该行下方
[方案] 只有文档和文字说明（图片在原型页）。标题「方案（N 个文件）」（N 不含网页原型和图片），按登记顺序每项一块：文件名、路径（用户目录写成 `~`）· 登记人 · 时间，能打开的类型带「打开」；所有项（含只有一项、文字说明）默认收起，点「查看」才读内容，可同时展开多个，面板本次运行期间记住；md 按 Markdown、其他文本按代码块显示。
超出 60000 字时末尾写「已显示前 N 字」并有「继续显示」，一段一段接着看到全文（展开的正文接近宿主单次画面上限时改为提示点「打开」：中文约 18 万字、英文约 44 万字）；单项读不到只在该项下显示错误与「重试」；打不开只在该项下写「打开失败：原因」，没有「重试」，可再点「打开」；没有文档和文字说明写「还没有登记方案」。停在该页时登记变化自动刷新，已展开的保持展开。
[原型] 网页原型（`.html` / `.htm`，带「打开」）排在前面，标题如「原型（1 个网页 · 5 张图）」；登记的图片（png / jpg / webp / gif）按登记顺序排成网格（`Grid minItemWidth="sm"`，列数随面板宽度变）：每格正方形居中裁切缩略图（点开看大图）、截断的文件名、「打开」。
切到该页才读图，逐张读（同一时间只读一张）；停在该页时登记变化自动更新，新图读到前旧图留着。某张读不到只在那一格写原因和「重试」，打不开只在那一格写原因；
显示不了（gif、动图、旧版 Orca 等）在那一格写原因，仍可「打开」。网页和图片都没有才写「还没有登记原型」。「打开」的是登记的那份时，在该文件下写「原文件登记后改过（或已不在），打开的是登记的那份」。
[用例] 用例（N）、代码版本与「验收」（就地执行）→ 最近一次结果 → 逐条用例（行同用例页：标记为当前登记最近一次面板验收，
没跑过为待执行，登记变了旧结果作废）；切到该页才读清单；读不到给原因与「重试」，项目没设置给「去设置」，没登记写「Bot 还没登记验收用例」。
子任务自己没登记而父任务登记了时，显示父任务的用例与结果并写「来自父任务 T-3 的登记」，「验收」就地执行父任务的用例。
停在该页执行中时每秒更新
[记录 N] 合并、默认 3 条、展开收起同任务卡片；「添加子任务」「更新进展」「阶段 A → B」（原先没有阶段写「阶段 B」）；
添加、指派、进展与阶段记录不合并并隔断合并；不列指派历史
步骤条需要 `ui.has('Steps')`，没有时退回文字「方案 ✓ ─ 开发 ● ─ 测试 ○ ─ 审查 ○ ─ 验收 ○」。
添加 / 编辑子任务：同一表单，只有标题与描述；草稿未保存时重开面板仍在。

```

- 面板可见时每 15 秒刷新任务列表，派发进度只读展开的卡片或打开的详情；隐藏时不发请求，重新可见后立即补一次；同一任务的进度读取不重叠。
- 进度读取失败保留上次结果并提示「暂时取不到最新进度（上次 HH:mm）」；后台返回 `error` 时提示「部分进度暂时取不到」。
- 改派时若已有 Bot 在做，下方提示「原 Bot 的会话不会自动停止」；失败就地显示原因并保留选择。
- 用例页点「开始验收」、子任务「用例」页点「验收」后台执行，用例页可见且执行中时每秒读一次状态（不重叠，隐藏时停止），子任务「用例」页执行中同样每秒读，卡片随列表节奏读；重新登记后旧状态不显示。
- 面板不提供修改阶段、归类派发、取消手动归类的入口。
- 界面文件：`panel-card.tsx`、`panel-card-lines.tsx`、`panel-card-menu.tsx`、`panel-card-records.tsx`、`panel-records.ts`、`panel-ui.ts`、`panel-subtasks.tsx`、`panel-card-dispatches.tsx`、`panel-subtask-detail.tsx`、`panel-subtask-overview.tsx`、`panel-subtask-dispatches.tsx`、`panel-subtask-plan.tsx`、`panel-subtask-cases.tsx`、`panel-manual-controls.tsx`、`panel-title-row.tsx`、`panel-acceptance.tsx`、`panel-acceptance-cases.tsx`、`panel-acceptance-settings.tsx`、`panel-status.tsx`、`panel-progress-notice.tsx`、`panel-sync.tsx`、`panel-format.ts`；状态在 `panel-state.ts`、`panel-assign-state.ts`、`panel-progress-state.ts`、`panel-acceptance-state.ts`、`panel-acceptance-reads.ts`、`panel-manual-state.ts`、`panel-plan-state.ts`、`panel-settings-state.ts`、`panel-sync-state.ts`。
```

## 任务截图（0.16.0）

- 数据：任务与子任务可缺字段 `shots: [{ id, name, file, at }]`，缺少为没有截图，`schemaVersion` 不变（2）；形状不对按文件损坏处理，旧版读写时保留。编号与文件名能否拼进路径在读、开、删时另查（`src/domain/shot-names.ts`）。
- 请求：`tasks.create` / `subtasks.create` 可带 `shots: ShotInput[]`；两个 `update` 的 `patch.shots` 是保存后的完整清单，不带表示不动；`shots.images`、`shots.open`、`shots.discard` 见 `src/protocol.ts`。
- 保存顺序：先写图，再写任务数据，最后删被移除的图和用过的上传；写数据失败撤掉本次写的图。上传只认图片目录 `uploads/` 下的单个普通文件。
- 文件：`src/worker-shots.ts`；`src/storage/shot-store.ts`、`shot-files.ts`、`shot-display.ts`；`src/domain/shot-names.ts`。

## 验收同步（0.21.0）

- 补记规则（`src/domain/acceptance-sync.ts`）：对每个已完成子任务直接关联的派发（续派继承的不算）按执行会话分组，取最后一条「成功完成、等待验收、结束时间不晚于该子任务最近一次变为已完成」的；它没有正式验收记录且直接关联它的子任务都已完成或取消才记。结束时间取 `finalState.endedAt`，取不到用 `task-list` 的 `completed_at`，都没有就跳过。子任务没有「变为已完成」的操作记录时不处理。
- 记录文件 `dispatch-accept.json`：`enabledAt` 与每条派发的依据子任务、各自完成时间、方式（auto / backfill）、状态（writing / recorded / removed / undone / refused）。发请求前先写 `writing`。写入都在 `dispatch-accept.json.lock` 下重读后只改一条（`file-lock.ts`）。
- 启用后完成的自动记；之前完成的只进待补记。撤销依据见「子任务都不再是已完成」；别处撤掉的自动记录记为 `removed`，重新完成后才再记；面板撤销与别处撤掉的补记记为 `undone`（回到待补记，不自动写）。记着的条目在仍是插件记录时持续刷新依据的完成时间；转为 `removed` / `undone` 时以当时的完成时间为基准。
- 撤销条件：还找得到的依据子任务至少一个、且都不是已完成；一个都找不到不撤销。
- 找回：派发记录里验收人是本插件、记录文件里没有条目的，按补记规则认出的依据（认不出时按全部直接关联的子任务）建 `backfill` / `recorded` 条目（不发请求）。
- 数据目录：环境里 `ORCA_USER_DATA_PATH` 不是插件数据目录所在的 Orca 用户目录（比较真实路径，macOS / Windows 不分大小写）、且没有用 `ORCA_TASK_MANAGER_DATA_DIR` 指定时，不对账、不写记录文件，`sync.status` 用 `error` 说明。
- 拒绝原因为 `remote`、`not_awaiting`、`failed`、`awaits_reply`、`unknown` 的自动记录记为 `refused`，重新完成后再试。
- 命令行：查询失败同样计入 60 秒间隔；一轮连续失败两次就停；有手动操作排队时对账不再等在途查询；手动操作不执行查询。`sync.status` 最多等查询 2 秒，之后先给已有结果，查完推送 `sync.changed`。
- 手动补记 / 撤销请求里已经由本插件记上 / 撤掉的编号算成功。
- 宿主方法：`orchestration.accept { dispatchId, accepted, note? }`（记录人由 Orca 填 `plugin:local.task-manager`）。
- 面板请求：`sync.status` → `{ state: 'ok' | 'outdated' | 'denied', pending, backfilled, error? }`；`sync.backfill` / `sync.undo { dispatchIds }` → `{ succeeded, failed: [{ dispatchId, reason }] }`；推送 `sync.changed`。`denied` 只在某次调用被拒绝后出现。
- 后台常驻：声明 `contributes.statusBarItems`（id `sync`，启动后 `statusBar.update { visible: false }` 隐藏），使后台随 Orca 启动且不因空闲回收，面板不打开也能补记；后台启动起每 5 分钟联动状态并对账，启动时不写数据目录。

## 三处提示（0.23.0）

- E1：`applyPatch` 在主人把需要发版的任务从「待发布」「已完成」以外改为「已完成」时给记录写 note「未登记发版」；确认只在面板（`panel-release-skip.tsx`），确认前不发改状态请求，编辑表单保存时状态保持原值。
- E2 数据：任务与子任务可缺字段 `acceptedAs: { ref, products, at } | null`，`schemaVersion` 不变。进入已完成 / 待发布的每条路径都写（`stampAccepted`，`bin/task-accepted.mjs` 同样实现）；待发布 → 已完成不覆盖已有的。`registrationChange`（`src/domain/registration-change.ts`）给出 `code` / `cases` / `both` / `removed`；缺 `acceptedAs` 时用最后一次状态变更的 `link.registered`，没登记自己用例的子任务不按此报「删除」。
- E2 重新验收：联动发现新登记在其登记时间之后通过，更新 `acceptedAs`，追加一条 `from` 等于 `to` 的 status 记录（note「重新验收通过」）。这类记录不算状态变更（联动时间、发版认定、验收同步都跳过）。同一登记后来失败的退回以 `acceptedAs` 为准。
- E3 请求：`cancelled.sessions { taskId, subId }` → `{ stop: 'ok' | 'outdated' | 'denied', sessions, error? }`；`cancelled.stop { taskId, subId, dispatchId }` → `{ ok: true }` 或 `{ ok: false, reason }`。在跑的 = 归属本任务 / 子任务、没有 `finalState`、`worker-show` 不是结束状态；orca 查不到时仍列出。`helpers` 按派发记录的 `parent.sessionId` 逐层数没结束的。面板记住主人取消过且未收起的（`cancelWatch`，plugin 级持久化），每 10 秒及数据变化时重读。
- E3 命令行：`bin/task-cancelled.mjs`，只执行 `worker-show` / `task-list`。
- E3 查询（第 1 轮审查后）：`worker-show` 全局限并发 4；同一取消项上一轮没读完时，定时轮询跳过，期间的变更读完补读一次；编排里已查不到的派发记在后台内存里不再查。`cancelled.stop` 成功时可带 `helpersKeptOpen`，面板提示「有 N 个子会话设为保持打开，还在跑，请打开会话处理」，留到主人收起或重开面板。
- 派发列表：`reviewDecision: 'undecided'`、没有验收记录、续派链上没有更新的也在等主人的交付时，保持「待你验收 / 等你答复」，不显示「已转交」。验收同步不变。

## 验收通过通知（0.25.4）

- 触发：`linkTask` 把子任务改为已完成、或 `passSubtask` 直接通过时，在那条 status 记录上写可缺字段 `notice: { state, round, cases, bot?, reason?, detour?, home?, triedAt? }`（`state`：`pending` / `sending` / `sent` / `failed` / `unsure` / `none` / `void`；`detour`、`home` 同打回记录）。没有 `notice` 的完成记录（手动、命令、旧版）永远不发。`schemaVersion` 不变。
- 只发一次：`round` = 引用、排序后的产品提交、登记时间（直接通过为空串，每次各算一轮）。锁内改为 `sending` 后才在锁外执行 orca 命令，再记结果；`sending` 超过 5 分钟改为 `unsure`。只发子任务当前「已完成」那一条，其余待发的记为 `void`。
- 会话（`chatRoute`，打回修复也用它）：依次为 ① 归到该子任务的派发（`classifyDispatches`，续派字段用派发缓存补齐）的 `parentOrcaSessionId`，按派出时间新到旧；② 子任务单独指派给该负责人时最近一次指派的会话；③ 父任务负责人相同时最近一次指派父任务的会话；④ 主会话。同一会话只试一次。指派会话取最后一条给该负责人、不带 `sendBack` 的 `assign` 操作记录，用同一 `at` 找 `assignHistory` 的 `chatId`；0.25.0 的通知会话只有指派记录、没有操作记录，不算。跳过原因的文字在 `src/domain/chat-route.ts` 与 `pass-notify-send.ts`。
- 通道（经 `runOrca`，均带 `--json`）：`bot list`；`bot chats --bot <名>`（有可试的会话时；轮到的不在列表里再带 `--all` 查一次，两种各最多一次；`reason` 为 `unverifiable` 记 `failed` 稍后重试，其余看下一个）；`orchestration send --from task-manager-plugin --to bot:<名> [--chat <编号>] --type handoff --subject … --body …`。不带 `--chat` = 主会话。任何情况不新开会话。
- 失败重试：查 Bot / 会话失败（含找不到、已暂停）记 `failed`，距 `triedAt` 满 5 分钟后重试（后台自设定时器，另有联动轮次触发）。发送时答复会话已删除或关闭的接着试下一个，最后是主会话（同一次占位内）；其他错误记 `unsure` 不重发。
- 超时：一条最多等 2 分钟（查询阶段超时记 `failed`，已发起发送记 `unsure`），继续发后面的；之后迟到的「已发出」在未停用时更正记录。停用最多再等 5 秒，放手的条目停在 `sending`（按上面规则转 `unsure`），此后迟到的答复不写文件。超时或停用后不再发起发送命令。
- 不改 `assignee`、`status`、`assignHistory`。
- 文件：`src/domain/pass-notice.ts`（规则与正文）、`chat-route.ts`（会话顺序）、`src/integration/routing-reader.ts`、`src/integration/pass-notify.ts`（排队、超时与重试定时，接在每轮联动之后）、`pass-notify-send.ts`（orca 命令）、`pass-notify-store.ts`（锁内占住、记结果）。

## 方案确认（0.27.0）

子任务的完整方案（spec 全文和原型）经主人在任务面板确认后，Bot 才能进开发。每个子任务都要确认，没有跳过的按钮；确认一次一直有效，之后方案再改不重新确认、不提醒。分几批做的每批单独建子任务。挡不住的：Bot 不改任务记录私下开发（到交付时仍会被拒绝），或直接改数据文件伪造确认。

### 状态

| 状态   | 怎么来的                       | 能进开发 |
| ------ | ------------------------------ | -------- |
| 未提交 | 没登记方案，或登记了还没提交   | 否       |
| 待确认 | Bot 提交了确认                 | 否       |
| 已打回 | 主人写意见打回且消息已发出     | 否       |
| 已确认 | 主人点了「确认方案」，没有撤销 | 是       |
| 老任务 | 见下                           | 是       |

只有「待确认」能确认或打回。待确认期间又登记文件仍是待确认；移除后不够提交条件的回到未提交（保留上次打回供比较）；剩下有文字方案、且有原型或当初写过没有原型原因的，仍是待确认。已确认后登记、更新、移除方案状态不变。

### 提交

`plan <子任务> --submit [--note "…"] [--no-prototype "原因"] [--by "…"]`，不能与 `--file` / `--text` / `--remove` 同用。拒绝：没有文字方案（只有图片或网页原型不算）；没有原型又没写 `--no-prototype`；有原型又写了它；登记内容读不到；子任务已完成或已取消。原型指图片或 `.html` / `.htm` 文件。说明与原因各最多 500 字。已待确认时更新说明和时间；已确认、老任务提示不用提交（退出码 0，数据不变）。未提交、已打回、待确认时，登记方案多输出一行状态与下一步；`show` 列出方案确认状态。

### 拦截

检查在数据锁内按最新数据做（`bin/task-plan-review.mjs`，命令与后台同一份），拒绝时数据不变、不关联派发。

- `progress --stage dev|test|review`（阶段本来就是它也拒绝）与 `status <子任务> review|done`（状态没变提示无需更新）：须已确认或是老任务。后台 `subtasks.update` 改阶段用同一份检查，报 `plan_unconfirmed`。
- `status <父任务> review`：未关闭的子任务须都可进开发，提示列出编号。
- `status <父任务> review|release|done`：没有子任务或子任务全部已取消时拒绝；装新版前就有且一个子任务都没有的父任务除外。
- 面板改状态、验收通过后的自动完成不拦。
- 所有命令的 `--by` / `ORCA_TASK_BY` 是「主人」时拒绝（退出码 2），去掉空白与看不见的字符、归一全角与兼容写法后判断。

提示开头为 `失败：<编号> 不能进入「<阶段>」：` 或 `不能改为「<状态>」：`，后接：没登记 / 没提交（给出 `--submit` 命令）/ 待确认（聊天里对摘要说「同意」不算）/ 已打回（意见写成一行，最多前 200 字）/ 子任务编号清单 / 还没有子任务。

### 老任务与启用时间

新版第一次 `tasks.list` 记下启用时间 `<数据目录>/plan-review.json`（`{ schemaVersion: 1, since }`），在同步命令脚本之前；读得出就不改，读不出时命令一律要确认、下次打开面板重记。同时到的多个列表请求拿到同一个启用时间、只写一次。启用前建的子任务，启用那一刻（按操作记录倒推）阶段是开发、测试、审查，或状态是待验收、已完成的，是老任务；启用后又汇报过「方案」阶段的不算。

### 面板

- 列表顶部「N 个方案待你确认」（点开最早提交的「方案」页，不受筛选影响）、任务卡片黄色标签「N 个方案待确认」、子任务行黄色「方案待确认」；已关闭的任务和子任务不计。没确认却已是开发、测试或审查的，子任务行换红色「方案未确认」。
- 「方案」「原型」页顶部确认栏（子任务或父任务关闭时不显示，后台确认和打回报 `closed`）：未提交写「Bot 还没有提交确认」；待确认写提交人、时间、说明、文字与原型份数（无原型时写原因），按钮「确认方案」「打回」；已打回写时间、收件人、意见原文；已确认写时间与通知结果；老任务写「老任务，不需要确认方案」；违规时红色提示「方案没经你确认，就进了「开发」」。
- 进子任务后看过方案 / 原型页，之后方案变了或重新提交过，点「确认方案」先提示「方案刚有改动，请刷新后再看」，再点一次才展开确认框；换登记后新图读到前，旧图下写明正在读新图。
- 确认框原处展开，列出文字方案与原型的文件名（从共同的上级目录写起）。打回意见必填、最多 2000 字；没有负责人时「打回」置灰，确认不受影响；发送期间不能再点，成功后才清空。
- 打回后再次提交：每份文件按登记路径与内容比较标「新增」「改过」「没变」，去掉的单列「已移除」，全没变时写明；第一次提交与确认后不显示。
- 记录页：提交方案（说明）、确认方案（通知结果）、打回方案（意见与收件人）。

### 结果回到 Bot

会话顺序与通道同「验收通过通知」。确认先记下、请求立即返回，通知在后台发：成功、确定没发出（带原因）、不确定、没有负责人，除成功外都可「重新通知」；不自动重试；正在通知时再点报 `busy`，超过 2 分钟按不确定处理。打回发出去才记为已打回（27 秒内给结论）：确定没发出、不确定时数据不变；已发出但没记成时再点只补记录、补当时发出的意见（插件重启后记不住，会重发）。打回发送期间确认或再次打回报 `busy`；期间 Bot 重新提交了的，只记下这次打回（意见与当时内容的哈希、操作记录），新提交仍是待确认。消息里主人意见逐行以「> 」引用，去掉看不见和控制字符。正文见 `src/domain/plan-review-message.ts`。

指派消息：没有子任务时要求先 `add` 登记拆分、逐个登记方案并提交；收件 Bot 负责的子任务还有要确认的（或没有子任务）时，在「登记方案」后多一段「—— 方案确认 ——」。派活消息写明只登记正式方案，导读留在消息里。

### 数据与请求

- `SubTask.planReview?: { state: 'submitted' | 'approved' | 'rejected' | 'withdrawn', submitted: { at, by, note, noPrototype? }, approved?: { at, notice }, rejected?: { at, bot, reason, detour?, files: { id, name, hash }[] } }`，`schemaVersion` 不变。`withdrawn` = 移除到不够条件，算未提交。内容不对时只把该子任务当未提交，不判数据损坏。
- 操作记录沿用 `action: 'progress'`（`from` 当前阶段，`to` 当前阶段，没有阶段时 `to` 写 `plan`），另加 `review: { kind: 'submit' | 'approve' | 'reject', reason?, bot? }`。换回旧版插件记录保留但不拦截。
- 请求：`subtasks.plan` 的 `plan` 增加 `version`、各项 `change?`、`removed?`；`subtasks.planFile` 增加 `part`、`hasMore`；`subtasks.openPlanFile` 返回 `opened`；`subtasks.approvePlan` / `rejectPlan` / `notifyPlan`；`tasks.list` 增加 `planReviewSince`。错误：`not_found`、`stale`、`not_submitted`、`closed`、`invalid`、`no_assignee`、`busy`、`not_sent`、`unsure`、`cli_install_failed`。
- 文件：`src/domain/plan-review.ts`（面板与后台共用的派生状态）、`plan-review-message.ts`、`src/integration/plan-review.ts`、`plan-review-files.ts`、`src/storage/plan-review-store.ts`。

不做：撤销确认、方案历史版本、逐行对比、系统通知、拦截派发 worker。网页原型引用的外部图片、样式单独变化时比较看不出来，所以要求做成单个文件。
