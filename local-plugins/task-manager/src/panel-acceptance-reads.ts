// 验收的读取部分：清单与执行状态的 atom、读取与防过期写入。
import { atom, plugin, read, set, update, type ReadonlyAtom } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { AcceptanceCase, AcceptanceRun, AcceptanceStatusOutput } from './protocol'
import { loadProgress, registrationKey } from './panel-progress-state'
import { errorText, refresh, tasksAtom } from './panel-state'

/** subId 为 null = 任务本身。 */
export type AcceptanceTarget = { taskId: string; subId: string | null }
/** 以下各项都按任务 / 子任务 id 存放，registered 不等于当前登记时一律当没有。 */
export type CaseList = {
  registered: string
  cases: AcceptanceCase[] | null
  error: string
  /** 失败代码：决定给「去设置」还是「查看设置」。 */
  code: string
  projectRoot: string
}
export const caseListAtom = atom<Record<string, CaseList>>('acceptanceCases', {})

type ManualView = Pick<AcceptanceStatusOutput, 'manualIds' | 'manual' | 'marksCorrupt'>

/** run 为 undefined = 还没读到过；failed = 最近一次读取没成功。人工字段缺少 = 还没读到过。 */
export type RunEntry = Partial<ManualView> & {
  registered: string
  run: AcceptanceRun | null | undefined
  failed: boolean
  at: number
}
export const runsAtom = atom<Record<string, RunEntry>>('acceptanceRuns', {})

export type ActionState = {
  registered: string
  busy: 'start' | 'stop' | null
  error: string
  code: string
}
export const actionsAtom = atom<Record<string, ActionState>>('acceptanceActions', {})

/** 「已用 N 秒」的当前时间，只在执行中更新。 */
export const nowAtom = atom('acceptanceNow', 0)

let visibility: ReadonlyAtom<boolean> | null = null
const listing = new Set<string>()
/** 每个对象最后一次清单请求的序号：更早发出的回来得再晚也不写入。 */
const listSeq = new Map<string, number>()
const reading = new Set<string>()
/** 读取途中又收到变更的对象：读完补读一次。 */
const rereadWanted = new Set<string>()
/** 开始 / 停止会换代：换代前发出的状态读取作废，免得旧状态盖掉新状态。 */
const generations = new Map<string, number>()

/** 开始 / 停止 / 标记前后各换一次代：途中的状态读取带的是旧内容。 */
export function nextGeneration(id: string): void {
  generations.set(id, (generations.get(id) ?? 0) + 1)
}

/** 这个对象正在读取时记下来，读完补读一次；返回是否正在读。 */
export function deferReread(id: string): boolean {
  if (!reading.has(id)) {
    return false
  }
  rereadWanted.add(id)
  return true
}

/** 每次面板运行一次。 */
export function resetReads(visible: ReadonlyAtom<boolean>): void {
  visibility = visible
  listing.clear()
  listSeq.clear()
  reading.clear()
  rereadWanted.clear()
  generations.clear()
}

export const hidden = (): boolean => visibility !== null && !read(visibility)
export const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : ''
export const idOf = (target: AcceptanceTarget): string => target.subId ?? target.taskId

/** 目标当前的登记指纹；对象没了或没登记时为 null。 */
export function registeredOf(target: AcceptanceTarget): string | null {
  const task = read(tasksAtom).find((t) => t.id === target.taskId)
  const item = task && target.subId ? findSubtask(task, target.subId) : task
  return item?.acceptance ? registrationKey(item.acceptance) : null
}

/** 开始验收只返回执行记录：没给人工字段时保留同一登记下已读到的。 */
export function putRun(
  id: string,
  registered: string,
  run: AcceptanceRun | null,
  view?: ManualView
): void {
  const current = run && registrationKey(run) === registered ? run : null
  if (run && !current) {
    // 列表里的登记已经过时。
    void refresh()
  }
  if (current?.state === 'running') {
    set(nowAtom, Date.now())
  }
  update(runsAtom, (map) => {
    const before = map[id]?.registered === registered ? map[id] : undefined
    // 执行记录对不上说明登记已换，随它一起来的标记也不是这份登记的。
    const source = run && !current ? undefined : (view ?? before)
    const manual = source && {
      manualIds: source.manualIds,
      manual: source.manual,
      marksCorrupt: source.marksCorrupt
    }
    return { ...map, [id]: { ...manual, registered, run: current, failed: false, at: Date.now() } }
  })
}

export async function readStatus(target: AcceptanceTarget, registered: string): Promise<void> {
  const id = idOf(target)
  if (hidden() || reading.has(id) || read(actionsAtom)[id]?.busy) {
    return
  }
  reading.add(id)
  const generation = generations.get(id) ?? 0
  const before = read(runsAtom)[id]
  const wasRunning = before?.registered === registered && before.run?.state === 'running'
  try {
    const answer = await plugin.request('acceptance.status', target)
    const { run } = answer
    if ((generations.get(id) ?? 0) === generation) {
      putRun(id, registered, run, answer)
      // 卡片上的提示要知道清单里有没有自动用例。
      if (answer.manualIds?.length && read(caseListAtom)[id]?.registered !== registered) {
        void loadCases(target, registered)
      }
      if (wasRunning && run?.state !== 'running') {
        // 跑完了：卡片上的最近结果要跟着更新。
        void loadProgress(target.taskId)
      }
    }
  } catch {
    if ((generations.get(id) ?? 0) === generation) {
      update(runsAtom, (map) => ({
        ...map,
        [id]: {
          ...(map[id]?.registered === registered ? map[id] : {}),
          registered,
          run: map[id]?.registered === registered ? map[id].run : undefined,
          failed: true,
          at: Date.now()
        }
      }))
    }
  } finally {
    reading.delete(id)
  }
  if (rereadWanted.delete(id)) {
    await readStatus(target, registeredOf(target) ?? registered)
  }
}

async function loadCases(target: AcceptanceTarget, registered: string): Promise<void> {
  const id = idOf(target)
  const key = `${id}|${registered}`
  if (hidden() || listing.has(key)) {
    return
  }
  listing.add(key)
  const seq = (listSeq.get(id) ?? 0) + 1
  listSeq.set(id, seq)
  const put = (part: Partial<Omit<CaseList, 'registered'>>): void => {
    if (listSeq.get(id) === seq) {
      update(caseListAtom, (map) => ({
        ...map,
        [id]: { registered, cases: null, error: '', code: '', projectRoot: '', ...part }
      }))
    }
  }
  // 同一登记的清单留到读完再换；登记变了或正显示报错时清空，免得「重试」看着没反应。
  const before = read(caseListAtom)[id]
  if (before?.registered !== registered || !before.cases) {
    put({})
  }
  try {
    const answer = await plugin.request('acceptance.cases', target)
    if (registrationKey(answer) === registered) {
      put({ cases: answer.cases, projectRoot: answer.projectRoot })
    } else {
      put({ error: '验收登记刚刚更新过，请重试' })
      void refresh()
    }
  } catch (error) {
    put({ error: errorText(error), code: codeOf(error) })
  } finally {
    listing.delete(key)
  }
}

export async function reloadCases(target: AcceptanceTarget): Promise<void> {
  const registered = registeredOf(target)
  if (registered !== null) {
    await Promise.all([loadCases(target, registered), readStatus(target, registered)])
  }
}
