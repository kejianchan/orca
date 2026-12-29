// <数据目录>/acceptance-projects.json：加锁、原子写、.bak，损坏时拒绝覆盖。
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_CASES_DIR, isStoredProject } from '../domain/acceptance-project'
import type { AcceptanceProject } from '../domain/task-model'
import { errorCode, isRecord } from '../type-guards'
import { LOCK_SUFFIX, withLock } from './file-lock'

export const PROJECTS_FILE = 'acceptance-projects.json'
const SCHEMA_VERSION = 1

export class ProjectsCorruptError extends Error {
  constructor(reason: string) {
    super(`验收设置读取失败：${reason}`)
    this.name = 'ProjectsCorruptError'
  }
}

export async function readProjects(dataDir: string): Promise<AcceptanceProject[]> {
  const path = join(dataDir, PROJECTS_FILE)
  const corrupt = (reason: string): ProjectsCorruptError =>
    new ProjectsCorruptError(
      `${reason}，原文件未改动。可把同目录的 ${PROJECTS_FILE}.bak 复制回来：${path}`
    )
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return []
    }
    throw corrupt('文件读不了')
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw corrupt('不是合法 JSON')
  }
  if (!isRecord(raw) || raw.schemaVersion !== SCHEMA_VERSION) {
    throw corrupt('格式不对或来自更新版本的插件')
  }
  const projects: unknown = raw.projects
  if (!Array.isArray(projects) || !projects.every(isStoredProject)) {
    throw corrupt('项目内容格式不对')
  }
  // 旧文件缺用例目录、证据目录：只在内存里补上，读取不改写文件。
  return projects.map((project) => ({
    ...project,
    casesDir: project.casesDir ?? DEFAULT_CASES_DIR,
    evidenceDir: project.evidenceDir ?? ''
  }))
}

/** 锁内读-改-写；change 抛错则不写盘。 */
export async function updateProjects<T>(
  dataDir: string,
  change: (projects: AcceptanceProject[]) => Promise<{ projects: AcceptanceProject[]; result: T }>
): Promise<T> {
  await mkdir(dataDir, { recursive: true })
  const path = join(dataDir, PROJECTS_FILE)
  return withLock(`${path}${LOCK_SUFFIX}`, async () => {
    const { projects, result } = await change(await readProjects(dataDir))
    await copyFile(path, `${path}.bak`).catch((error: unknown) => {
      if (errorCode(error) !== 'ENOENT') {
        throw error
      }
    })
    const tmp = `${path}.${process.pid}.tmp`
    const file = { schemaVersion: SCHEMA_VERSION, projects }
    await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, 'utf8')
    await rename(tmp, path)
    return result
  })
}
