// 验收同步的面板请求。
import type { OrcaWorkerApi } from 'orca/worker'
import { createLinker, ensureLinkSince, type Linker } from './integration/acceptance-link'
import { createAcceptanceSync, type AcceptanceSync } from './integration/acceptance-sync'
import { createPassNotifier } from './integration/pass-notify'
import type { RunOrca } from './integration/orca-cli'
import { fail, reason, type WorkerContext } from './worker-shared'

/** 后台每隔这么久联动、对账一次。 */
const SYNC_INTERVAL_MS = 5 * 60_000
const STATUS_BAR_ITEM = 'sync'

/**
 * 状态栏项只为让后台常驻（声明了它的插件，后台随 Orca 启动且不因空闲回收），没有内容可显示，启动就藏起来。
 */
async function hideStatusBarItem(orca: OrcaWorkerApi): Promise<void> {
  try {
    if (orca.host.has('statusBar.update')) {
      await orca.host.call('statusBar.update', { id: STATUS_BAR_ITEM, visible: false })
    }
  } catch (error) {
    orca.log(`隐藏状态栏项失败：${reason(error)}`)
  }
}

/**
 * 后台启动时建：状态联动与验收同步，联动改了状态要接着对账，停用时一起停。定时器从这里起算，
 * 面板不打开也照跑；启动本身不读写数据目录。
 */
export function createSyncedLinker(
  orca: OrcaWorkerApi,
  runOrca: (options?: { timeoutMs?: number }) => RunOrca,
  post: (count: number) => void
): { link: Linker; sync: AcceptanceSync } {
  const sync = createAcceptanceSync({
    orca,
    runOrca: () => runOrca(),
    onChanged: () => orca.panels.post('sync.changed', {})
  })
  const log = (message: string): void => orca.log(message)
  const notifier = createPassNotifier({ runOrca, log, onChanged: post })
  const linker = createLinker({
    log,
    onChanged: (count) => {
      post(count)
      sync.request()
    },
    // 验收通过通知接在联动之后，单独排队：发得慢不拖住联动。
    onRound: notifier.request
  })
  const timer = setInterval(() => {
    linker.request()
    sync.request()
  }, SYNC_INTERVAL_MS)
  // 进程靠与 Orca 的通道存活；定时器不该让 `orca plugin test` 的进程退不出来。
  // 插件类型把定时器当数字；Node 里是带 unref 的对象，没有就跳过。
  const handle: unknown = timer
  if (
    typeof handle === 'object' &&
    handle !== null &&
    'unref' in handle &&
    typeof handle.unref === 'function'
  ) {
    handle.unref()
  }
  void hideStatusBarItem(orca)
  const close = async (): Promise<void> => {
    clearInterval(timer)
    await Promise.all([sync.close(), linker.close(), notifier.close()])
  }
  const use: Linker['use'] = (store) => {
    linker.use(store)
    notifier.use(store)
  }
  const settled = async (): Promise<void> => {
    await linker.settled()
    await notifier.settled()
  }
  return { link: { ...linker, use, settled, close }, sync }
}

/** 启用时间在第一次读列表时记下。 */
export async function recordEnabledTimes(
  orca: OrcaWorkerApi,
  sync: AcceptanceSync,
  dataDir: string
): Promise<void> {
  await ensureLinkSince(dataDir).catch((error: unknown) =>
    orca.log(`记录验收联动启用时间失败：${reason(error)}`)
  )
  await sync
    .ensureEnabled(dataDir)
    .catch((error: unknown) => orca.log(`记录验收同步启用时间失败：${reason(error)}`))
}

function dispatchIdsOf(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((id): id is string => typeof id === 'string')) {
    throw fail('invalid', '派发编号不正确')
  }
  return value
}

export function registerSyncHandlers(context: WorkerContext, sync: AcceptanceSync): void {
  const { orca, store } = context
  orca.panels.handle('sync.status', () => {
    store()
    return sync.status()
  })
  orca.panels.handle('sync.backfill', ({ dispatchIds }) => {
    store()
    return sync.backfill(dispatchIdsOf(dispatchIds))
  })
  orca.panels.handle('sync.undo', ({ dispatchIds }) => {
    store()
    return sync.undo(dispatchIdsOf(dispatchIds))
  })
}
