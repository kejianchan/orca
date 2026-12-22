# 任务管理（Orca 插件）

在 Orca 右侧边栏登记需求、追踪状态与排期。插件 id `task-manager`，插件键 `local.task-manager`。完整设计见 [SPEC.md](./SPEC.md)。

## 功能

- 新建 / 编辑 / 删除任务：标题（必填）、来源、优先级（高 / 中 / 低）、状态（待处理 / 进行中 / 待验收 / 已完成 / 已取消）、计划日期、截止日期（填 `YYYY-MM-DD`）、描述（支持 Markdown）。
- 每条任务有编号 `T-1`、`T-2`…（删除后不回收），记录创建与更新时间。
- 逾期（截止日期早于今天且未完成 / 取消）显示红色「逾期 N 天」，当天到期显示「今天到期」，顶部有逾期与今天到期计数。
- 筛选（状态默认「未完成」、优先级）、排序（截止日期 / 优先级 / 最近更新）、按标题或来源搜索；筛选与排序选项会被记住。
- 删除需二次确认：第一次点「删除」变成「确认删除」，3 秒内再点才会删。
- 与 Orca 的任务页、编排看板、工作区互不影响。

## 数据文件位置与备份

任务保存在 Orca 用户数据目录下、插件目录之外的独立文件，所以升级 Orca、更新或卸载重装插件都不会丢：

| 系统    | 路径                                                                    |
| ------- | ----------------------------------------------------------------------- |
| macOS   | `~/Library/Application Support/orca/task-manager/tasks.json`            |
| Windows | `%APPDATA%\orca\task-manager\tasks.json`                                |
| 其他    | `$XDG_CONFIG_HOME/orca/task-manager/tasks.json`（默认 `~/.config/...`） |

- 写入先写 `tasks.json.tmp` 再原子替换；每次写之前会把旧文件复制为 `tasks.json.bak`（只保留最近 1 份）。
- 如果文件被改坏（不是合法 JSON），面板会显示错误并拒绝写入，不会覆盖原文件。恢复方法：退出面板，把 `tasks.json.bak` 复制为 `tasks.json`。
- 备份：直接复制 `tasks.json` 即可；迁移到另一台机器时把它放到对应目录。
- 环境变量 `ORCA_TASK_MANAGER_DATA_DIR` 可改数据目录（开发 / 测试用）。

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
npx tsc -p .                 # 类型检查
orca plugin validate . --json
orca plugin test . --json     # domain 规则、存储、worker、面板交互
orca plugin check . --json    # 渲染 src/panel.check.ts 里的各状态
orca plugin shot . --scenario 有数据 --theme dark --out <png>   # 需 Orca 窗口隐藏或最小化
```

测试一律使用临时目录，不会写真实的 `tasks.json`。
