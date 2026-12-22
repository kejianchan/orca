# Orca「任务管理」插件 SPEC（第一期，已按实际实现校正）

> 本文件由 `.plan/spec.md` 复制并按实际实现校正；与原 spec 的差异集中列在文末「实现与原 spec 的差异」。

状态：已确认（2026-12-22 主人确认：独立插件；D1 五种状态；D2 worker 写独立文件；D3 local-plugins/task-manager；不接管任务快捷键）　任务分支：feat/requirement-tracker　项目：orca

## 1. 形态

- Orca 插件，插件 id `task-manager`，显示名「任务管理」，插件键 `local.task-manager`。
- 源码目录：`orca/local-plugins/task-manager/`（本分支纯新增目录，不改 Orca 任何原有文件）。
- 结构（worker-panel 模板）：
  - `orca-plugin.json`：execution `trusted-worker`，`main: src/worker.ts`，一个 `ui: "components"` 面板（id `tasks`，侧栏标题「任务」，面板内标题「任务管理」，图标 `flag`），capabilities 仅 `storage:own`（备用，不作主存储）。engines.orca `>=1.4.246`（本机 1.4.214-local 构建在插件宿主内按最新 schema 版本计，已实测可加载）。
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
- 写入：先写 `tasks.json.tmp` 再原子 rename；每次写前把旧文件复制为 `tasks.json.bak`（保留 1 份）。读到损坏 JSON 时不覆盖，面板显示错误并提示从 .bak 恢复。
- 格式：

```json
{
  "schemaVersion": 1,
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
      "createdAt": "2026-12-22T06:30:00.000Z",
      "updatedAt": "2026-12-22T06:30:00.000Z"
    }
  ]
}
```

- 字段说明：`key` 为人类可读编号（T-1、T-2…，按 nextSeq 递增，删除不回收），对齐任务页 Linear `identifier` / Jira `key`；`labels` 第一期不在界面编辑，预留；时间用 ISO 字符串（同 Jira `createdAt/updatedAt`）。
- 状态与分类（对齐 Linear `state.type`）：todo 待处理→unstarted；doing 进行中→started；review 待验收→started；done 已完成→completed；cancelled 已取消→canceled。「未完成」= unstarted + started。

- 数据目录：macOS 用 `~/Library/Application Support/orca/task-manager/`；Windows 用 `%APPDATA%/orca/task-manager/`；其他平台用 `$XDG_CONFIG_HOME`（默认 `~/.config`）`/orca/task-manager/`。环境变量 `ORCA_TASK_MANAGER_DATA_DIR` 可覆盖（测试用临时目录就靠它；store 本身也接受注入 `dataDir`）。
- 并发：同一进程内的读-改-写串行执行；`nextSeq` 偏小时按已有 key 最大值修正。
- `schemaVersion` 比插件新时拒绝读写并提示更新插件；迁移入口 `migrate()` 目前为空操作。

## 3. 业务规则

- 必填：标题（1–200 字）。来源 ≤50 字，描述 ≤5000 字，均可空。
- 优先级默认「中」；状态默认「待处理」。
- 日期格式 `YYYY-MM-DD`，可空；格式不对或计划日期晚于截止日期时提示且不保存。
- 逾期：截止日期 < 今天（本机日期），且状态不是「已完成 / 已取消」→ 红色「逾期 N 天」标记；截止日为今天显示「今天到期」。
- 改状态、编辑都刷新 updatedAt；createdAt 不变。
- 删除需二次确认（按钮变为「确认删除」，3 秒内再按一次才删）。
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
| 推送 `tasks.changed`                                        | `{ count }`                         | 所有打开的面板刷新                  |
| 校验失败抛 `code: 'invalid'` + 中文 message，面板就地显示。 |

## 5. 界面草图（右侧边栏面板，窄屏纵向布局；v2 紧凑版）

```
┌ 任务管理 ───────────────── [＋ 新建] ┐
│ [未完成 ▾] [全部优先级 ▾] [按截止日期 ▾]  │
│ [搜索标题 / 来源                      ]  │
│ 共 12 条  逾期 2  今天到期 1             │   ← 逾期/今天到期为 0 时不显示
├────────────────────────────────────┤
│ 高 订单导出支持 Excel   [逾期 2 天] [⌄] │   ← 标题行：彩色优先级(高红/中橙/低灰)+加粗标题+到期徽标+展开图标
│ T-1 · 来源 张三 · 计划 12-18 → 截止 12-20 · 更新 12-22 14:53 │  ← 元信息行，编号弱化，空项不显示
│ [🔵 进行中 ▾] [→]            [✎] [🗑]  │   ← 操作行：状态浮层下拉 + 推进到下一状态 + 编辑/删除
└────────────────────────────────────┘
展开时描述（Markdown）与创建 / 更新时间显示在元信息行下方。
状态下拉（Select 浮层，选项前带彩色圆点）：⚪待处理 🔵进行中 🟡待验收 🟢已完成 ⚫已取消；
推进按钮：待处理→进行中→待验收→已完成，已完成 / 已取消不显示。
删除：图标 → 变成红色「确认删除」按钮，3 秒内再按才删。

新建 / 编辑（同一面板内切换成表单，取消返回列表）
┌ 新建任务 ───────────────────────────┐
│ 标题*      [                        ]   │
│ 来源       [                        ]   │
│ 优先级     (●高 ○中 ○低)               │
│ 状态       [待处理 ▾]                   │
│ 计划日期   [YYYY-MM-DD]                 │
│ 截止日期   [YYYY-MM-DD]                 │
│ 描述       [多行                     ]   │
│           [保存]  [取消]                │
└────────────────────────────────────┘
```

点右上角展开图标显示描述（Markdown）与创建 / 更新时间。空列表显示「还没有任务，点『新建』登记第一条」。

## 6. 代码分层（为接入任务页做准备）

- `src/domain/`：纯 TS，无 Node / Orca 依赖。`task-model.ts`（类型、状态/优先级常量与中文名、分类映射）、`task-rules.ts`（校验、新建/更新、逾期计算、筛选、排序）、`task-source-adapter.ts`（把 Task 映射成任务页通用 issue 形状，见第 7 节）。
- `src/storage/task-file-store.ts`：Node fs 读写 tasks.json（原子写、.bak、损坏保护、schemaVersion 迁移入口）。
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
   | dueDate | dueDate |
   | planDate | startDate（任务页暂无，放 metadata） |
   | labels | labels |
   | createdAt / updatedAt | createdAt / updatedAt |
   | — | url：无（本地任务无外链） |

## 8. 不涉及

- 不改 Orca 原有任何文件；不碰编排看板、工作区、分支目录；不做与 TASK.md / 看板的关联。
- 不做提醒通知、导入导出、多人同步（留给后续期）。

## 9. 实现与原 spec 的差异

- 面板的表单草稿（`draft`）、卡片展开（`expanded`）、删除确认（`deleteArm`）也用 `persist: 'plugin'` 的 atom 保存：组件面板没有别的方式在 `orca plugin check` 场景里预置这些状态。后果：未保存的表单重开面板仍在；删除确认带时间戳，超过 3 秒即失效（不会被误确认）。
- 新增 `src/panel-state.ts`、`src/node-shim.d.ts`；数据目录支持环境变量覆盖。
- 无日期选择器：日期用文本框填 `YYYY-MM-DD`。
- 界面 v2：筛选下拉隐藏标签、选项文字自带含义（如「全部优先级」）；优先级用彩色文字而非徽标；卡片状态改为浮层 Select（选项带彩色圆点 emoji，Box 限宽 124）加「推进到下一状态」图标按钮（v3 撤掉了 v2 的原位展开状态条与 `statusMenu` atom）；卡片三行：标题行（优先级 + 标题 + 到期徽标 + 展开图标）→ 元信息行（编号开头）→ 操作行；编辑 / 删除为图标按钮；统计行中逾期、今天到期为 0 时不显示；卡片元信息合并为一行，空项不显示。
