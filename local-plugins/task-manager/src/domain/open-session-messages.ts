// 打开派发会话失败时给主人看的话。面板只认这几句：真实 Orca 会把自定义错误代码改成 action_failed。
export const OPEN_SESSION_MESSAGES = {
  invalid: '派发编号格式不对（应为 ctx_…）',
  orca_outdated: '当前 Orca 版本不支持打开会话，请更新 Orca',
  not_opened: '没能打开会话：会话可能已被清理，或所在工作区已删除',
  capability_denied: '没能打开会话：请在 Orca 里给插件开启「打开你的工作区和文件」权限',
  open_failed: '没能打开会话，请稍后重试'
} as const

/** 请求超时等不是插件后台给出的失败，统一成「稍后重试」，不把英文原文给主人看。 */
export function openSessionNotice(message: string): string {
  return Object.values<string>(OPEN_SESSION_MESSAGES).includes(message)
    ? message
    : OPEN_SESSION_MESSAGES.open_failed
}
