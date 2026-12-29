// 终端与本机自测写下的 result.json：认出项目时读它的有效证据目录和旧位置，旧位置只读回退。
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ParsedRef, ResultFile } from '../domain/acceptance'
import type { AcceptanceRef } from '../domain/task-model'
import { evidenceDirOf, findProject } from './acceptance-projects'
import { readJson } from './acceptance-runs'

export const EVIDENCE_DIR_ENV = 'ORCA_TASK_MANAGER_EVIDENCE_DIR'

async function readResultFiles(root: string, local: boolean): Promise<ResultFile[]> {
  const runs = await readdir(root).catch(() => [])
  const files = await Promise.all(
    runs.map(async (run): Promise<ResultFile | null> => {
      const dir = join(root, run)
      const json = await readJson(join(dir, 'result.json'))
      return json === null ? null : { json, local, dir }
    })
  )
  return files.filter((file): file is ResultFile => file !== null)
}

export async function terminalResults(
  dataDir: string,
  acceptance: AcceptanceRef,
  { repo, caseName }: ParsedRef
): Promise<ResultFile[]> {
  // 认不出项目、设置读不出来时只读旧位置。
  const project = await findProject(dataDir, acceptance, repo).catch(() => null)
  const roots = [process.env[EVIDENCE_DIR_ENV] || join(homedir(), 'qa-evidence')]
  if (project) {
    roots.push(evidenceDirOf(project))
  }
  const files = await Promise.all(
    roots.flatMap((root) => [
      readResultFiles(join(root, caseName), false),
      readResultFiles(join(root, '_local', caseName), true)
    ])
  )
  return files.flat()
}
