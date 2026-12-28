// 记录 / 撤销验收：宿主方法 orchestration.accept（需要 capability orchestration:accept，Orca >= 1.4.322）。
// 记录人由 Orca 按调用方插件填，插件不传身份。
import type { OrcaWorkerApi } from 'orca/worker'
import { errorCode, isRecord } from '../type-guards'

export const ACCEPT_METHOD = 'orchestration.accept'

/** message 是给人看的中文，detail 只进日志。uncertain = 请求可能已经生效。 */
export type AcceptAnswer =
  | { ok: true; own: boolean }
  | { ok: false; message: string; detail: string; denied: boolean; uncertain: boolean }

export const OUTDATED_MESSAGE = '当前 Orca 版本不支持记录验收，请更新 Orca'

const REASONS: Record<string, string> = {
  pending: '这条派发还没开始',
  running: '这条派发还在进行中',
  not_awaiting: '这条派发没有在等待验收',
  failed: '这条派发失败或已停止',
  remote: '这条派发在配对的另一台机器上，暂不支持',
  unknown: '找不到这条派发记录',
  awaits_reply: '这条派发在等回复，不能代为验收',
  not_own: '这条验收不是插件记的，没有改动'
}
const FAILED_MESSAGE = 'Orca 没能完成操作，请稍后重试'
const DENIED_MESSAGE = '没有权限，请在 Orca 里批准插件记录 / 撤销验收的权限'

export function hostCanAccept(orca: Pick<OrcaWorkerApi, 'host'>): boolean {
  return orca.host.has(ACCEPT_METHOD)
}

export async function sendAcceptance(
  orca: Pick<OrcaWorkerApi, 'host'>,
  input: { dispatchId: string; accepted: boolean; note?: string }
): Promise<AcceptAnswer> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 本机生成的类型还没有这个方法；返回值下面逐项核对。
  const host = orca.host as unknown as { call: (method: string, params: object) => unknown }
  let answer: unknown
  try {
    answer = await host.call(ACCEPT_METHOD, input)
  } catch (error) {
    const code = errorCode(error)
    const denied = code === 'capability_denied'
    const outdated = code === 'unknown_method'
    return {
      ok: false,
      message: denied ? DENIED_MESSAGE : outdated ? OUTDATED_MESSAGE : FAILED_MESSAGE,
      detail: `${code ? `${code}: ` : ''}${error instanceof Error ? error.message : String(error)}`,
      denied,
      uncertain: !denied && !outdated
    }
  }
  if (isRecord(answer) && answer.ok === true) {
    return { ok: true, own: answer.own === true }
  }
  const reason = isRecord(answer) && typeof answer.reason === 'string' ? answer.reason : ''
  return {
    ok: false,
    message: REASONS[reason] ?? FAILED_MESSAGE,
    detail: reason || 'malformed answer',
    denied: false,
    uncertain: false
  }
}
