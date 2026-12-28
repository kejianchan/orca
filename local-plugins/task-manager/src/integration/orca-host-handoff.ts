// 给 Bot 新开会话发 handoff：走 Orca 宿主方法 bots.handoff（需要 capability bots:handoff，Orca >= 1.4.319）。
// 发件人由 Orca 按「调用方插件」确定（plugin:local.task-manager），插件不传、也不能传发件人；
// 不依赖终端或会话身份，所以 Orca 重启、没有焦点终端时也能发。

export const HANDOFF_METHOD = 'bots.handoff'

/** 发送失败的原因代码（面板可据此区分；message 已是给人看的简短中文）。 */
export type HandoffFailureCode =
  | 'orca_outdated'
  | 'bot_not_found'
  | 'bot_paused'
  | 'bots_disabled'
  | 'capability_denied'
  | 'send_failed'

export const ORCA_UPDATE_MESSAGE = '当前 Orca 版本不支持指派，请更新 Orca'

const MESSAGES: Record<HandoffFailureCode, string> = {
  orca_outdated: '当前 Orca 版本不支持指派，请更新 Orca',
  bot_not_found: '发送失败：找不到这个 Bot',
  bot_paused: '发送失败：Bot 已暂停',
  bots_disabled: '发送失败：Bot 功能已关闭',
  capability_denied: '发送失败：没有权限，请在 Orca 里给插件开启「给 Bot 发消息」',
  send_failed: '发送失败：Orca 没能完成发送'
}

/** 发送失败：code 供面板区分，message 是给人看的中文，detail 是原始原因（只进日志，不给用户）。 */
export class HandoffError extends Error {
  constructor(
    readonly code: HandoffFailureCode,
    readonly detail: string
  ) {
    super(MESSAGES[code])
    this.name = 'HandoffError'
  }
}

/** 本机 Orca 是否有 bots.handoff（旧版 Orca 没有，插件其余功能照常）。 */
export function hostCanHandoff(orca: { host: { has: (method: string) => boolean } }): boolean {
  return orca.host.has(HANDOFF_METHOD)
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 宿主在方法答复里给的拒绝原因 -> 我们的代码。 */
const REASON_CODES: Record<string, HandoffFailureCode> = {
  'bot-not-found': 'bot_not_found',
  'bot-paused': 'bot_paused',
  'bots-disabled': 'bots_disabled'
}

/** sendHandoff 实际用到的宿主接口。 */
export type HandoffHost = {
  host: {
    has: (method: string) => boolean
    call: (
      method: typeof HANDOFF_METHOD,
      input: { bot: string; title: string; body: string }
    ) => Promise<{ sent: boolean; chatId?: string; reason?: string; message?: string }>
  }
}

/** 发送；任何失败都抛 HandoffError（调用方负责写日志）。成功返回新会话 id。 */
export async function sendHandoff(
  orca: HandoffHost,
  input: { bot: string; title: string; body: string }
): Promise<{ chatId: string }> {
  if (!hostCanHandoff(orca)) {
    throw new HandoffError('orca_outdated', `host method ${HANDOFF_METHOD} is not available`)
  }
  let answer: Awaited<ReturnType<typeof callHost>>
  try {
    answer = await callHost(orca, input)
  } catch (error) {
    const code = errorCode(error)
    throw new HandoffError(
      code === 'capability_denied'
        ? 'capability_denied'
        : code === 'unknown_method'
          ? 'orca_outdated'
          : 'send_failed',
      `${typeof code === 'string' ? `${code}: ` : ''}${describe(error)}`
    )
  }
  if (answer.sent !== true) {
    throw new HandoffError(
      (answer.reason && REASON_CODES[answer.reason]) || 'send_failed',
      `${answer.reason ?? 'not sent'}: ${answer.message ?? ''}`
    )
  }
  return { chatId: answer.chatId ?? '' }
}

function callHost(orca: HandoffHost, input: { bot: string; title: string; body: string }) {
  return orca.host.call(HANDOFF_METHOD, input)
}
