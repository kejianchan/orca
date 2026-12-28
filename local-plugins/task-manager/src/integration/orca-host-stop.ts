// 停止会话：宿主方法 orchestration.stopWorker（需要 capability orchestration:stop，Orca >= 1.4.323）。
import type { OrcaWorkerApi } from 'orca/worker'
import { errorCode, isRecord } from '../type-guards'

export const STOP_METHOD = 'orchestration.stopWorker'

/** reason 是给人看的中文，detail 只进日志。 */
export type StopAnswer =
  | { ok: true; detail: string; helpersKeptOpen?: number }
  | { ok: false; reason: string; detail: string; denied: boolean }

export const STOP_OUTDATED = '当前 Orca 版本不支持停止会话，请打开会话处理'
const STOP_DENIED = '没有权限停止会话，请打开会话处理'
const STOP_FAILED = 'Orca 没能停止会话，请稍后重试'
const REASONS: Record<string, string> = {
  kept_open: '已设为保持打开，请打开会话处理',
  remote: '这个会话在配对的另一台电脑上，请到那台电脑上停',
  unknown: '找不到这条派发记录，请打开会话处理',
  unconfirmed: '没能确认会话已经停下，请打开会话查看'
}

export function hostCanStop(orca: Pick<OrcaWorkerApi, 'host'>): boolean {
  return orca.host.has(STOP_METHOD)
}

export async function sendStop(
  orca: Pick<OrcaWorkerApi, 'host'>,
  dispatchId: string
): Promise<StopAnswer> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 本机生成的类型还没有这个方法；返回值下面逐项核对。
  const host = orca.host as unknown as { call: (method: string, params: object) => unknown }
  let answer: unknown
  try {
    answer = await host.call(STOP_METHOD, { dispatchId })
  } catch (error) {
    const code = errorCode(error)
    const denied = code === 'capability_denied'
    return {
      ok: false,
      reason: denied ? STOP_DENIED : code === 'unknown_method' ? STOP_OUTDATED : STOP_FAILED,
      detail: `${code ? `${code}: ` : ''}${error instanceof Error ? error.message : String(error)}`,
      denied
    }
  }
  if (isRecord(answer) && answer.ok === true) {
    const kept = typeof answer.helpersKeptOpen === 'number' ? answer.helpersKeptOpen : 0
    return {
      ok: true,
      detail: JSON.stringify(answer),
      ...(kept > 0 ? { helpersKeptOpen: kept } : {})
    }
  }
  const code = isRecord(answer) && typeof answer.reason === 'string' ? answer.reason : ''
  return {
    ok: false,
    reason: REASONS[code] ?? STOP_FAILED,
    detail: code || 'malformed answer',
    denied: false
  }
}
