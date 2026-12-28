// 面板验收：用例页的去留、清单、执行状态，以及面板可见时的刷新。
import { atom, plugin, read, set, update, type PanelContext } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { SubTask, Task } from './domain/task-model'
import type { AcceptanceRun } from './protocol'
import {
  actionsAtom,
  caseListAtom,
  codeOf,
  deferReread,
  hidden,
  idOf,
  nextGeneration,
  nowAtom,
  putRun,
  readStatus,
  registeredOf,
  reloadCases,
  resetReads,
  runsAtom,
  type AcceptanceTarget,
  type ActionState
} from './panel-acceptance-reads'
import { resetMarkErrors, resetMarks } from './panel-manual-state'
import { passArmAtom } from './panel-pass-state'
import { POLL_MS, loadProgress } from './panel-progress-state'
import { resetSendBackErrors } from './panel-send-back-state'
import { resetShots } from './panel-shots-state'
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

export {
  actionsAtom,
  caseListAtom,
  nowAtom,
  reloadCases,
  runsAtom,
  type AcceptanceTarget,
  type CaseList,
  type RunEntry
} from './panel-acceptance-reads'

const TICK_MS = 1000
/** 隐藏期间收到过变更：重新可见时补读。 */
let missedChange = false

/** 打开中的用例页；记住它，重开面板接着显示。 */
export const casesViewAtom = atom<AcceptanceTarget | null>('acceptanceView', null, {
  persist: 'plugin'
})

export const openCasesAtom = atom<Record<string, boolean>>(
  'acceptanceOpenCases',
  {},
  { persist: 'plugin' }
)
/** 子任务「用例」页看谁的登记：自己没有就用父任务的。 */
export function caseSource(task: Task, sub: SubTask): AcceptanceTarget | null {
  if (sub.acceptance) {
    return { taskId: task.id, subId: sub.id }
  }
  return task.acceptance ? { taskId: task.id, subId: null } : null
}

/** 停在子任务「用例」页时重读清单与执行状态。 */
export async function reloadDetailCases(): Promise<void> {
  const detail = read(detailAtom)
  if (!detail || read(detailTabAtom) !== 'acceptance') {
    return
  }
  set(passArmAtom, null)
  resetActionErrors()
  resetMarkErrors()
  resetShots()
  const task = read(tasksAtom).find((t) => t.id === detail.taskId)
  const item = task && findSubtask(task, detail.subId)
  const source = task && item && caseSource(task, item)
  if (source) {
    await reloadCases(source)
  }
}

/** 上次的报错不带过来；还没返回的开始 / 停止继续占着按钮。 */
function resetActionErrors(): void {
  resetSendBackErrors()
  update(actionsAtom, (map) =>
    Object.fromEntries(Object.entries(map).filter(([, state]) => state.busy))
  )
}

export function openCases(target: AcceptanceTarget): void {
  set(openCasesAtom, {})
  resetActionErrors()
  resetMarks()
  resetShots()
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
  nextGeneration(id)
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

/** 眼前能看到验收区、步骤条、用例列表或用例页的对象。 */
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
    // 步骤条要用执行状态，停在哪个标签页都读。
    const source = task && item && caseSource(task, item)
    return source ? [source] : []
  }
  const expanded = read(expandedAtom)
  const runs = read(runsAtom)
  return visibleTasks().flatMap((task) => {
    if (expanded[task.id] === true) {
      return cardTargets(task)
    }
    // 收起的卡片上也能点「重新验收」：跑着的要读到它结束。
    return runs[task.id]?.run?.state === 'running' ? [{ taskId: task.id, subId: null }] : []
  })
}

/** 展开的卡片：任务本身，加上自己登记了用例且没完成的子任务（让详情一打开就是对的）。 */
function cardTargets(task: Task): AcceptanceTarget[] {
  const own = (task.subtasks ?? []).filter((sub) => sub.acceptance && sub.status !== 'done')
  return [
    { taskId: task.id, subId: null },
    ...own.map((sub) => ({ taskId: task.id, subId: sub.id }))
  ]
}

/** 用例页和子任务的「用例」页才要清单。 */
function listShown(): boolean {
  return (
    read(casesViewAtom) !== null ||
    (read(detailAtom) !== null && read(detailTabAtom) === 'acceptance')
  )
}

/** 别的面板标记或 Bot 重新登记后，重读眼前显示的验收状态。只读不写，不会再引出变更推送。 */
async function rereadShown(): Promise<void> {
  if (hidden()) {
    missedChange = true
    return
  }
  missedChange = false
  // 任务列表由进度轮询那边刷新，这里不重复请求；登记换了由下一次节拍补读。
  const listed = listShown()
  await Promise.all(
    shownTargets().map(async (target) => {
      const registered = registeredOf(target)
      const id = idOf(target)
      if (registered === null) {
        return
      }
      if (listed && read(caseListAtom)[id]?.registered !== registered) {
        await reloadCases(target)
      } else if (!deferReread(id)) {
        await readStatus(target, registered)
      }
    })
  )
}

/** 刚展开的卡片马上读，计数与提示跟结果一起出现，不等节拍；隐藏与重复读取由 readStatus 挡掉。 */
export function readExpandedCard(taskId: string): void {
  const task = read(tasksAtom).find((t) => t.id === taskId)
  if (!task || read(expandedAtom)[taskId] !== true) {
    return
  }
  for (const target of cardTargets(task)) {
    const registered = registeredOf(target)
    if (registered !== null) {
      void readStatus(target, registered)
    }
  }
}

/** 用例页和子任务详情执行中每秒读一次状态；卡片与没在跑的详情随列表的节奏读。 */
export async function acceptanceTick(now = Date.now()): Promise<void> {
  if (hidden()) {
    return
  }
  if (missedChange) {
    await rereadShown()
  }
  const onCases = read(casesViewAtom) !== null
  const inDetail = !onCases && read(detailAtom) !== null
  const listed = listShown()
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
      const live = running && (onCases || inDetail)
      if (live) {
        set(nowAtom, now)
      }
      if (!known || live || (!onCases && now - known.at >= POLL_MS)) {
        await readStatus(target, registered)
      }
    })
  )
}

/** 每次面板运行一次。 */
export function startAcceptance(ctx: PanelContext): void {
  resetReads(ctx.visible)
  missedChange = false
  resetShots()
  const timer = setInterval(() => void acceptanceTick(), TICK_MS)
  ctx.subscriptions.push(
    plugin.on('tasks.changed', () => void rereadShown()),
    { dispose: () => clearInterval(timer) }
  )
  // 重开面板时停在用例页：列表一到就接着显示。
  void refresh().then(() => acceptanceTick())
}
