// 指派给 Bot 的 handoff 消息：纯函数，不依赖 Node / Orca。
import { PRIORITY_LABELS, type Task } from './task-model'

/** POSIX shell 单引号转义，路径里有空格（Application Support）也安全。 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function buildAssignMessage(
  task: Task,
  context: { bot: string; scriptPath: string }
): { subject: string; body: string } {
  const title = task.title.length > 80 ? `${task.title.slice(0, 80)}…` : task.title
  const script = `node ${shellQuote(context.scriptPath)}`
  const by = `--by ${shellQuote(context.bot)}`
  const body = [
    '此消息由任务管理插件发送，插件不接收回复，进展请用下面的回写命令。',
    '',
    `任务编号：${task.key}`,
    `标题：${task.title}`,
    `来源：${task.source || '（未填写）'}`,
    `优先级：${PRIORITY_LABELS[task.priority]}`,
    `计划日期：${task.planDate ?? '（未设置）'}`,
    `截止日期：${task.dueDate ?? '（未设置）'}`,
    '描述：',
    task.description || '（无）',
    '',
    '—— 状态回写方法 ——',
    '请在进展变化时用下面的命令回写任务状态（命令里的路径已是本机绝对路径，直接执行即可）：',
    `1. 开工时：${script} status ${task.key} doing --note "开始处理" ${by}`,
    `2. 交付时改为「待验收」：${script} status ${task.key} review --note "已交付：<一句话说明交付了什么>" ${by}`,
    `3. 主人验收通过后改为「已完成」：${script} status ${task.key} done --note "验收通过" ${by}`,
    '--note 为可选的说明；命令成功会打印「已更新」，失败会给出原因。'
  ].join('\n')
  return { subject: `任务 ${task.key}：${title}`, body }
}
