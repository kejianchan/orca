// 在 Orca 里打开派发对应的会话：宿主方法 orchestration.openWorker（需要 capability workspace:write，Host API 1.13）。
import type { OrcaWorkerApi } from 'orca/worker'
import { errorCode, isRecord } from '../type-guards'

export const OPEN_WORKER_METHOD = 'orchestration.openWorker'

export type OpenSessionFailureCode =
  | 'orca_outdated'
  | 'not_opened'
  | 'capability_denied'
  | 'open_failed'

const MESSAGES: Record<OpenSessionFailureCode, string> = {
  orca_outdated: '当前 Orca 版本不支持打开会话，请更新 Orca',
  not_opened: '没能打开会话：会话可能已被清理，或所在工作区已删除',
  capability_denied: '没能打开会话：请在 Orca 里给插件开启「打开你的工作区和文件」权限',
  open_failed: '没能打开会话，请稍后重试'
}

/** message 是给人看的中文，detail 是原始原因（只进日志）。 */
export class OpenSessionError extends Error {
  constructor(
    readonly code: OpenSessionFailureCode,
    readonly detail: string
  ) {
    super(MESSAGES[code])
    this.name = 'OpenSessionError'
  }
}

/** 宿主只收一行、最多 512 字、不含控制与不可见字符的标题；清理后为空就不带。 */
function titleParam(title: string): { title?: string } {
  const line = title
    .slice(0, 512)
    .replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, ' ')
    .trim()
  return line === '' ? {} : { title: line }
}

export async function openWorkerSession(
  orca: OrcaWorkerApi,
  { dispatchId, title }: { dispatchId: string; title: string }
): Promise<void> {
  if (!orca.host.has(OPEN_WORKER_METHOD)) {
    throw new OpenSessionError(
      'orca_outdated',
      `host method ${OPEN_WORKER_METHOD} is not available`
    )
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 本机生成的类型还没有这个方法；返回值下面逐项核对。
  const host = orca.host as unknown as { call: (method: string, params: object) => unknown }
  let answer: unknown
  try {
    answer = await host.call(OPEN_WORKER_METHOD, { dispatchId, ...titleParam(title) })
  } catch (error) {
    const code = errorCode(error)
    throw new OpenSessionError(
      code === 'capability_denied'
        ? 'capability_denied'
        : code === 'unknown_method'
          ? 'orca_outdated'
          : 'open_failed',
      `${code ? `${code}: ` : ''}${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (!isRecord(answer) || answer.opened !== true) {
    throw new OpenSessionError(
      isRecord(answer) && answer.opened === false ? 'not_opened' : 'open_failed',
      JSON.stringify(answer) ?? 'no answer'
    )
  }
}
