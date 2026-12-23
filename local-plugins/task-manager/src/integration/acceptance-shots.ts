// 列出一次执行写到 <证据目录>/raw/<suite>/screenshots/ 的截图。目录内容由被测代码写入，一律不可信。
import { lstat, readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { SHOT_MAX_BYTES, groupShots, isShotOf } from '../domain/acceptance-shots'
import { isWithin } from './acceptance-paths'

export type Shots = {
  byCase: Record<string, string[]>
  /** 文件名 → 绝对路径。 */
  paths: Map<string, string>
}

const names = (path: string): Promise<string[]> => readdir(path).catch(() => [])
// lstat：软链接本身既不是目录也不是文件，因此不认。
const info = (path: string) => lstat(path).catch(() => null)

export async function listShots(
  runDir: string,
  evidence: readonly string[],
  caseIds: readonly string[]
): Promise<Shots> {
  const root = await realpath(runDir)
  const paths = new Map<string, string>()
  for (const dir of evidence) {
    for (const suite of (await names(join(dir, 'raw'))).sort()) {
      const shots = join(dir, 'raw', suite, 'screenshots')
      if (!(await info(shots))?.isDirectory()) {
        continue
      }
      // 上层目录也可能被换成软链接：以解析后的位置为准。
      const real = await realpath(shots)
      if (!isWithin(root, real)) {
        continue
      }
      for (const name of await names(real)) {
        if (paths.has(name) || !caseIds.some((id) => isShotOf(id, name))) {
          continue
        }
        const path = join(real, name)
        const file = await info(path)
        if (file?.isFile() && file.size <= SHOT_MAX_BYTES) {
          paths.set(name, path)
        }
      }
    }
  }
  return { byCase: groupShots(caseIds, [...paths.keys()]), paths }
}
