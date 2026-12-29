// 验收设置页：项目列表、编辑中的表单（重开面板仍在），以及识别 / 保存 / 删除。
import { atom, plugin, read, set, update } from 'orca'
import {
  DEFAULT_CASES_DIR,
  FIELD_LABELS,
  PROJECT_FIELDS,
  emptyDraft,
  type ProjectField
} from './domain/acceptance-project'
import type { AcceptanceProject, AcceptanceProjectDraft } from './protocol'
import {
  casesViewAtom,
  openCases,
  reloadDetailCases,
  type AcceptanceTarget
} from './panel-acceptance-state'
import { tildePath } from './panel-format'
import { errorText, pressArmed } from './panel-state'
import { showSync } from './panel-sync-state'

export type FormError = { field: ProjectField | null; message: string }
export type ProjectForm = {
  /** 区分先后打开的表单：迟到的识别 / 保存结果不能落到另一张上。 */
  token: number
  id: string | null
  values: AcceptanceProjectDraft
  /** 从用例页「去设置」进来的：保存或返回后回到用例页。 */
  fromSetup: boolean
  error: FormError | null
}
/** null = 没打开验收设置；form 为 null = 项目列表。 */
export const settingsAtom = atom<{ form: ProjectForm | null } | null>('acceptanceSettings', null, {
  persist: 'plugin'
})

export type ProjectList = {
  projects: AcceptanceProject[]
  suggestions: AcceptanceProjectDraft[]
  home?: string
  error: string
}
/** null = 还没读到。 */
export const projectsAtom = atom<ProjectList | null>('acceptanceProjects', null)
export const formBusyAtom = atom<{ token: number; kind: 'detect' | 'save' } | null>(
  'acceptanceFormBusy',
  null
)

let listGeneration = 0
let lastToken = 0

export async function loadProjects(): Promise<void> {
  const generation = ++listGeneration
  set(projectsAtom, null)
  let next: ProjectList
  try {
    const answer = await plugin.request('acceptance.projects')
    next = { ...answer, error: answer.error ?? '' }
  } catch (error) {
    next = { projects: [], suggestions: [], error: errorText(error) }
  }
  if (generation === listGeneration) {
    set(projectsAtom, next)
  }
}

/** 路径一律按 `~` 显示和填写，后台会换回绝对路径。 */
function shownValues(draft: AcceptanceProjectDraft): AcceptanceProjectDraft {
  const values = emptyDraft()
  for (const field of PROJECT_FIELDS) {
    values[field] = tildePath(draft[field])
  }
  return values
}

function showForm(id: string | null, values: AcceptanceProjectDraft, fromSetup: boolean): number {
  lastToken = Math.max(Date.now(), lastToken + 1)
  set(settingsAtom, {
    form: { token: lastToken, id, values: shownValues(values), fromSetup, error: null }
  })
  return lastToken
}

export function openSettings(): void {
  set(casesViewAtom, null)
  set(settingsAtom, { form: null })
  void loadProjects()
  showSync()
}

/** 用例页的「查看设置」：返回时仍回到用例页。 */
export function viewSettings(): void {
  set(settingsAtom, { form: null })
  void loadProjects()
  showSync()
}

export function closeSettings(): void {
  set(settingsAtom, null)
  const view = read(casesViewAtom)
  // 设置可能改过了，重新列出用例；没开用例页时交给子任务的「用例」页。
  if (view) {
    openCases(view)
  } else {
    void reloadDetailCases()
  }
}

/** 离开表单：从「去设置」来的回用例页，其余回项目列表。 */
export function leaveForm(): void {
  if (read(settingsAtom)?.form?.fromSetup) {
    closeSettings()
    return
  }
  viewSettings()
}

export function addProject(): void {
  showForm(null, { ...emptyDraft(), casesDir: DEFAULT_CASES_DIR }, false)
}

export function editProject(project: AcceptanceProject): void {
  // 主目录不一定在 /Users、/home 下，这一项按后台给的主目录显示。
  const home = read(projectsAtom)?.home
  const { evidenceDir } = project
  const shown =
    home && evidenceDir.startsWith(`${home}/`) ? `~${evidenceDir.slice(home.length)}` : evidenceDir
  showForm(project.id, { ...project, evidenceDir: shown }, false)
}

export function reviewSuggestion(draft: AcceptanceProjectDraft): void {
  showForm(null, draft, false)
}

/** 表单还是当初那一张时才改它。 */
function patchForm(token: number, patch: (form: ProjectForm) => ProjectForm): void {
  update(settingsAtom, (state) =>
    state?.form?.token === token ? { form: patch(state.form) } : state
  )
}

export function setField(token: number, field: ProjectField, value: string): void {
  patchForm(token, (form) => ({
    ...form,
    values: { ...form.values, [field]: value },
    error: form.error?.field === field ? null : form.error
  }))
}

/** 后台对填写有误的提示以「项名：原因」开头，对得上就放到那一项下面。 */
function formError(error: unknown): FormError {
  const message = errorText(error)
  const field = PROJECT_FIELDS.find((name) => message.startsWith(`${FIELD_LABELS[name]}：`))
  return field
    ? { field, message: message.slice(FIELD_LABELS[field].length + 1) }
    : { field: null, message }
}

async function detect(token: number, input: { root: string } | AcceptanceTarget): Promise<void> {
  set(formBusyAtom, { token, kind: 'detect' })
  try {
    const found = shownValues(await plugin.request('acceptance.detect', input))
    // 只填空着的，已经填的（包括等待期间填的）不动。
    patchForm(token, (form) => {
      const values = { ...form.values }
      for (const field of PROJECT_FIELDS) {
        if (!values[field].trim()) {
          values[field] = found[field]
        }
      }
      return { ...form, values, error: null }
    })
  } catch (error) {
    patchForm(token, (form) => ({ ...form, error: formError(error) }))
  } finally {
    update(formBusyAtom, (busy) => (busy?.token === token ? null : busy))
  }
}

export function detectFields(form: ProjectForm): Promise<void> {
  return detect(form.token, { root: form.values.root.trim() })
}

/** 用例页的「去设置」：按这条任务预填一张新表单。 */
export function setupProject(target: AcceptanceTarget): Promise<void> {
  return detect(showForm(null, emptyDraft(), true), target)
}

export async function saveProject(): Promise<void> {
  const form = read(settingsAtom)?.form
  if (!form || read(formBusyAtom)?.token === form.token) {
    return
  }
  const { token, id } = form
  const project = emptyDraft()
  for (const field of PROJECT_FIELDS) {
    project[field] = form.values[field].trim()
  }
  set(formBusyAtom, { token, kind: 'save' })
  try {
    await plugin.request('acceptance.saveProject', id ? { id, project } : { project })
    if (read(settingsAtom)?.form?.token === token) {
      leaveForm()
    }
  } catch (error) {
    patchForm(token, (current) => ({ ...current, error: formError(error) }))
  } finally {
    update(formBusyAtom, (busy) => (busy?.token === token ? null : busy))
  }
}

export function pressRemoveProject(token: number, id: string): Promise<void> {
  return pressArmed(id, async () => {
    try {
      await plugin.request('acceptance.removeProject', { id })
      if (read(settingsAtom)?.form?.token === token) {
        leaveForm()
      }
    } catch (error) {
      patchForm(token, (form) => ({ ...form, error: formError(error) }))
    }
  })
}

/** 每次面板运行一次：停在项目列表时重新读。 */
export function startSettings(): void {
  const state = read(settingsAtom)
  // 升级前存下的未完成表单缺后来新增的项。
  if (
    state?.form &&
    (state.form.values.casesDir === undefined || state.form.values.evidenceDir === undefined)
  ) {
    const values = { ...state.form.values }
    values.casesDir ??= DEFAULT_CASES_DIR
    values.evidenceDir ??= ''
    set(settingsAtom, { form: { ...state.form, values } })
  }
  if (state && !state.form) {
    void loadProjects()
  }
}
