// 按项目设置定位用例仓库，读登记提交里的清单（带缓存）。
import { checkAcceptance, type ParsedRef } from '../domain/acceptance'
import { parseCases, type ListedCase } from '../domain/acceptance-cases'
import type { AcceptanceProject, AcceptanceRef } from '../domain/task-model'
import { AcceptanceError } from './acceptance-error'
import { git } from './acceptance-paths'
import { findProject } from './acceptance-projects'

/** 面板请求针对的任务或子任务。 */
export type AcceptanceTarget = {
  dataDir: string
  taskId: string
  itemId: string
  acceptance: AcceptanceRef | null | undefined
}

const casesError = (reason: string): AcceptanceError =>
  new AcceptanceError('cases_unavailable', `读不到验收用例：${reason}`)

export function registration(target: AcceptanceTarget): {
  acceptance: AcceptanceRef
  ref: ParsedRef
} {
  const { acceptance } = target
  if (!acceptance) {
    throw new AcceptanceError('no_acceptance', '还没有登记验收用例，请让 Bot 提交代码后登记')
  }
  const ref = checkAcceptance(acceptance)
  if (!ref) {
    throw new AcceptanceError('no_acceptance', '登记的验收用例格式不合法，请让 Bot 重新登记')
  }
  return { acceptance, ref }
}

/** 只读登记提交里的对象，不看工作区。 */
export async function loadCases(project: AcceptanceProject, ref: ParsedRef): Promise<ListedCase[]> {
  const read = (file: string): Promise<string> =>
    git(project.qaPath, ['cat-file', 'blob', `${ref.sha}:cases/${ref.caseName}/${file}`]).catch(
      () => {
        throw casesError(
          `用例仓库 ${project.qaPath} 里读不到登记提交的 cases/${ref.caseName}/${file}`
        )
      }
    )
  const [manifest, markdown] = await Promise.all([read('manifest.json'), read('acceptance.md')])
  let parsed: unknown
  try {
    parsed = JSON.parse(manifest)
  } catch {
    throw casesError('manifest.json 不是合法 JSON')
  }
  const cases = parseCases(parsed, markdown)
  if (!cases) {
    throw casesError('manifest.json 格式不对（需要 suites[].tests[]，测试编号不重复）')
  }
  return cases
}

/** 清单由提交号决定：读成功的一直用；读失败的隔一会儿再试，免得每次轮询都读 git。 */
const caseCache = new Map<string, { cases: ListedCase[] | null; at: number }>()
const RETRY_UNREADABLE_MS = 30_000

export async function readCases(
  dataDir: string,
  acceptance: AcceptanceRef,
  ref: ParsedRef
): Promise<{ project: AcceptanceProject; cases: ListedCase[] }> {
  const project = await findProject(dataDir, acceptance, ref.repo)
  const cases = await loadCases(project, ref)
  caseCache.set(`${dataDir}\n${acceptance.ref}`, { cases, at: Date.now() })
  return { project, cases }
}

/** 读不出来返回 null。 */
export async function cachedCases(
  dataDir: string,
  acceptance: AcceptanceRef,
  ref: ParsedRef
): Promise<ListedCase[] | null> {
  const key = `${dataDir}\n${acceptance.ref}`
  const hit = caseCache.get(key)
  if (hit && (hit.cases || Date.now() - hit.at < RETRY_UNREADABLE_MS)) {
    return hit.cases
  }
  try {
    return (await readCases(dataDir, acceptance, ref)).cases
  } catch {
    caseCache.set(key, { cases: null, at: Date.now() })
    return null
  }
}

export const manualIdsOf = (cases: readonly ListedCase[]): string[] =>
  cases.filter((item) => item.manual).map((item) => item.id)
