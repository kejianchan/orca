// 截图：缩略图地址按执行与用例缓存；「查看」由后台用系统看图软件打开，打不开的原因就地记下。
import { atom, plugin, read, set, update } from 'orca'
import { codeOf, idOf, type AcceptanceTarget } from './panel-acceptance-reads'
import { errorText } from './panel-state'
import type { ShotImage } from './protocol'

/** 键带执行编号：重新验收或重新登记后旧原因自然对不上。 */
export const shotErrorsAtom = atom<Record<string, string>>('acceptanceShotErrors', {})

export const shotKey = (runId: string, caseId: string, name: string): string =>
  `${runId}:${caseId}:${name}`

/** sig = 这份应答对应的清单；unsupported 按旧版显示。 */
export type ShotSet = { sig: string; images: ShotImage[]; error: string; unsupported: boolean }
export const shotImagesAtom = atom<Record<string, ShotSet>>('acceptanceShotImages', {})

/** 每个键最后一次请求与已写入应答的序号：晚到的旧应答不盖掉新内容。 */
const requested = new Map<string, { sig: string; seq: number }>()
const applied = new Map<string, number>()
let lastSeq = 0
/** 清空时的序号：在此之前发出的请求全部作废。 */
let clearedSeq = 0

export function resetShots(): void {
  requested.clear()
  applied.clear()
  clearedSeq = lastSeq
  set(shotErrorsAtom, {})
  set(shotImagesAtom, {})
}

/**
 * 展开着的用例才调用：清单或执行结束状态变了才再请求（同名图的内容可能变了）。
 * 返回手头的应答；请求结果只在应答回来后写入，可以在绘制时调用。
 */
export function loadShots(
  target: AcceptanceTarget,
  shot: { runId: string; caseId: string },
  names: string[],
  running: boolean
): { sig: string; set: ShotSet | undefined } {
  const key = `${idOf(target)}:${shot.runId}:${shot.caseId}`
  const sig = JSON.stringify([running, names])
  if (requested.get(key)?.sig !== sig) {
    lastSeq += 1
    requested.set(key, { sig, seq: lastSeq })
    void fetchShots(target, shot, key, sig, lastSeq)
  }
  return { sig, set: read(shotImagesAtom)[key] }
}

async function fetchShots(
  target: AcceptanceTarget,
  shot: { runId: string; caseId: string },
  key: string,
  sig: string,
  seq: number
): Promise<void> {
  const put = (next: (before: ShotSet | undefined) => Omit<ShotSet, 'sig'>): void => {
    // 清空过（换页、换任务）或更新的应答已经写入时丢掉。
    if (seq <= clearedSeq || seq < (applied.get(key) ?? 0)) {
      return
    }
    applied.set(key, seq)
    update(shotImagesAtom, (map) => ({ ...map, [key]: { sig, ...next(map[key]) } }))
  }
  try {
    const { images } = await plugin.request('acceptance.shotImages', { ...target, ...shot })
    put(() => ({ images, error: '', unsupported: false }))
  } catch (error) {
    const code = codeOf(error)
    put((before) => ({
      // 执行已过期的旧图不能留着；其他失败保留已显示的。
      images: code === 'not_found' ? [] : (before?.images ?? []),
      error: code === 'unsupported' ? '' : errorText(error),
      unsupported: code === 'unsupported'
    }))
  }
}

export async function openShot(
  target: AcceptanceTarget,
  shot: { runId: string; caseId: string; name: string }
): Promise<void> {
  const key = shotKey(shot.runId, shot.caseId, shot.name)
  const put = (error: string): void => update(shotErrorsAtom, (map) => ({ ...map, [key]: error }))
  put('')
  try {
    await plugin.request('acceptance.openShot', { ...target, ...shot })
  } catch (error) {
    put(errorText(error))
  }
}
