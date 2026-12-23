// 面板验收：用例页的去留、清单、执行状态，以及面板可见时的刷新。
import { atom, plugin, read, set, update, type PanelContext, type ReadonlyAtom } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { SubTask, Task } from './domain/task-model'
import type { AcceptanceCase, AcceptanceRun } from './protocol'
import { POLL_MS, loadProgress, registrationKey } from './panel-progress-state'
import {
  detailAtom,
  detailTabAtom,
  draftAtom,
  errorText,
  expandedAtom,
  refresh,
  tasksAtom,
  visibleTasks
} from './panel-state'

const TICK_MS = 1000

/** subId 为 null = 任务本身。 */
export type AcceptanceTarget = { taskId: string; subId: string | null }
/** 打开中的用例页；记住它，重开面板接着显示。 */
export const casesViewAtom = atom<AcceptanceTarget | null>('acceptanceView', null, {
  persist: 'plugin'
})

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

/** run 为 undefined = 还没读到过；failed = 最近一次读取没成功。 */
export type RunEntry = {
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

export const openCasesAtom = atom<Record<string, boolean>>('acceptanceOpenCases', {})
/** 「已用 N 秒」的当前时间，只在执行中更新。 */
export const nowAtom = atom('acceptanceNow', 0)

let visibility: ReadonlyAtom<boolean> | null = null
const listing = new Set<string>()
/** 每个对象最后一次清单请求的序号：更早发出的回来得再晚也不写入。 */
const listSeq = new Map<string, number>()
const reading = new Set<string>()
/** 开始 / 停止会换代：换代前发出的状态读取作废，免得旧状态盖掉新状态。 */
const generations = new Map<string, number>()

const hidden = (): boolean => visibility !== null && !read(visibility)
const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : ''
const idOf = (target: AcceptanceTarget): string => target.subId ?? target.taskId

/** 子任务「用例」页看谁的登记：自己没有就用父任务的。 */
export function caseSource(task: Task, sub: SubTask): AcceptanceTarget | null {
  if (sub.acceptance) {
    return { taskId: task.id, subId: sub.id }
  }
  return task.acceptance ? { taskId: task.id, subId: null } : null
}

/** 目标当前的登记指纹；对象没了或没登记时为 null。 */
function registeredOf(target: AcceptanceTarget): string | null {
  const task = read(tasksAtom).find((t) => t.id === target.taskId)
  const item = task && target.subId ? findSubtask(task, target.subId) : task
  return item?.acceptance ? registrationKey(item.acceptance) : null
}

function putRun(id: string, registered: string, run: AcceptanceRun | null): void {
  const current = run && registrationKey(run) === registered ? run : null
  if (run && !current) {
    // 列表里的登记已经过时。
    void refresh()
  }
  if (current?.state === 'running') {
    set(nowAtom, Date.now())
  }
  update(runsAtom, (map) => ({
    ...map,
    [id]: { registered, run: current, failed: false, at: Date.now() }
  }))
}

async function readStatus(target: AcceptanceTarget, registered: string): Promise<void> {
  const id = idOf(target)
  if (hidden() || reading.has(id) || read(actionsAtom)[id]?.busy) {
    return
  }
  reading.add(id)
  const generation = generations.get(id) ?? 0
  const before = read(runsAtom)[id]
  const wasRunning = before?.registered === registered && before.run?.state === 'running'
  try {
    const { run } = await plugin.request('acceptance.status', target)
    if ((generations.get(id) ?? 0) === generation) {
      putRun(id, registered, run)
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

/** 停在子任务「用例」页时重读清单与执行状态。 */
export async function reloadDetailCases(): Promise<void> {
  const detail = read(detailAtom)
  if (!detail || read(detailTabAtom) !== 'acceptance') {
    return
  }
  const task = read(tasksAtom).find((t) => t.id === detail.taskId)
  const item = task && findSubtask(task, detail.subId)
  const source = task && item && caseSource(task, item)
  if (source) {
    await reloadCases(source)
  }
}

export function openCases(target: AcceptanceTarget): void {
  set(openCasesAtom, {})
  // 上次的报错不带过来；还没返回的开始 / 停止继续占着按钮。
  update(actionsAtom, (map) =>
    Object.fromEntries(Object.entries(map).filter(([, state]) => state.busy))
  )
  set(casesViewAtom, target)
  void reloadCases(target)
}

export function closeCases(): void {
  const view = read(casesViewAtom)
  set(casesViewAtom, null)
  // 重开过面板的话标签页已回到进度，从用例页返回子任务要停在「用例」。
  if (view && read(detailAtom)) {
    set(detailTabAtom, 'acceptance')
  }
  if (view) {
    void loadProgress(view.taskId)
  }
}

export function toggleCase(key: string): void {
  update(openCasesAtom, (map) => ({ ...map, [key]: !map[key] }))
}

async function act(
  target: AcceptanceTarget,
  busy: 'start' | 'stop',
  send: () => Promise<AcceptanceRun | null>
): Promise<void> {
  const id = idOf(target)
  const registered = registeredOf(target)
  if (registered === null || read(actionsAtom)[id]?.busy) {
    return
  }
  const put = (state: Omit<ActionState, 'registered'>): void =>
    update(actionsAtom, (map) => ({ ...map, [id]: { registered, ...state } }))
  generations.set(id, (generations.get(id) ?? 0) + 1)
  put({ busy, error: '', code: '' })
  try {
    const run = await send()
    putRun(id, registered, run)
    put({ busy: null, error: '', code: '' })
    if (busy === 'stop') {
      void loadProgress(target.taskId)
    }
  } catch (error) {
    put({ busy: null, error: errorText(error), code: codeOf(error) })
    // 比如别处已经开跑：以后台的状态为准。
    await readStatus(target, registered)
  }
}

export function startAcceptanceRun(target: AcceptanceTarget): Promise<void> {
  return act(target, 'start', () => plugin.request('acceptance.start', target))
}

export function stopAcceptanceRun(target: AcceptanceTarget): Promise<void> {
  return act(target, 'stop', async () => (await plugin.request('acceptance.stop', target)).run)
}

/** 眼前能看到验收区、用例列表或用例页的对象。 */
function shownTargets(): AcceptanceTarget[] {
  if (read(draftAtom)) {
    return []
  }
  const view = read(casesViewAtom)
  if (view) {
    return [view]
  }
  const detail = read(detailAtom)
  if (detail) {
    const task = read(tasksAtom).find((t) => t.id === detail.taskId)
    const item = task && findSubtask(task, detail.subId)
    // 子任务详情只在停在「用例」页时读。
    const source = read(detailTabAtom) === 'acceptance' && task && item && caseSource(task, item)
    return source ? [source] : []
  }
  const expanded = read(expandedAtom)
  return visibleTasks()
    .filter((task) => expanded[task.id] === true)
    .map((task) => ({ taskId: task.id, subId: null }))
}

/** 用例页执行中每秒读一次状态；卡片与详情随列表的节奏读。 */
export async function acceptanceTick(now = Date.now()): Promise<void> {
  if (hidden()) {
    return
  }
  const onCases = read(casesViewAtom) !== null
  // 用例页和子任务的「用例」页都要清单。
  const listed = onCases || read(detailAtom) !== null
  await Promise.all(
    shownTargets().map(async (target) => {
      const registered = registeredOf(target)
      if (registered === null) {
        return
      }
      const id = idOf(target)
      const entry = read(runsAtom)[id]
      const known = entry?.registered === registered ? entry : undefined
      if (listed && read(caseListAtom)[id]?.registered !== registered) {
        await reloadCases(target)
        return
      }
      const running = known?.run?.state === 'running'
      if (onCases && running) {
        set(nowAtom, now)
      }
      if (!known || (onCases ? running : now - known.at >= POLL_MS)) {
        await readStatus(target, registered)
      }
    })
  )
}

/** 每次面板运行一次。 */
export function startAcceptance(ctx: PanelContext): void {
  visibility = ctx.visible
  listing.clear()
  listSeq.clear()
  reading.clear()
  generations.clear()
  const timer = setInterval(() => void acceptanceTick(), TICK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
  // 重开面板时停在用例页：列表一到就接着显示。
  void refresh().then(() => acceptanceTick())
}
