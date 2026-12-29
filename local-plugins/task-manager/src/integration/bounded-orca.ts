// 打回修复的限时 orca 命令：面板在等结果，到点必须给结论。
import type { WorkerContext } from '../worker-shared'
import type { RunOrca } from './orca-cli'

/** 查 Bot 和会话合计最多用这么久，剩下的都留给发送。 */
const LOOKUP_MS = 10_000

/** 每条命令只给到 until 为止的时间（真实命令到点结束子进程），到点即抛错，迟到的答复不再理会。 */
export function boundedOrca(context: WorkerContext, until: number): RunOrca {
  return (args) => {
    const timeoutMs = until - Date.now()
    const late = (): Error => new Error('orca 命令超时没有答复')
    if (timeoutMs <= 0) {
      return Promise.reject(late())
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(late()), timeoutMs)
    })
    return Promise.race([context.deps({ timeoutMs }).runOrca(args), expired]).finally(() =>
      clearTimeout(timer)
    )
  }
}

/** 查 Bot 和会话用：LOOKUP_MS 只算花在查询上的时间，发送中途接着查也算在内。 */
export function lookupOrca(context: WorkerContext, deadline: number): RunOrca {
  let left = LOOKUP_MS
  return async (args) => {
    const from = Date.now()
    try {
      return await boundedOrca(context, Math.min(from + left, deadline))(args)
    } finally {
      left -= Date.now() - from
    }
  }
}
