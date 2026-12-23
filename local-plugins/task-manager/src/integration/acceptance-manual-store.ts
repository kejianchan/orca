// <数据目录>/acceptance-manual/<任务或子任务 id>.json：与任务数据同一把锁，临时文件替换。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isManualFile, type ManualFile } from '../domain/acceptance-manual'
import { LOCK_SUFFIX, withLock } from '../storage/file-lock'
import { DATA_FILE } from '../storage/task-file-store'
import { errorCode } from '../type-guards'
import { AcceptanceError } from './acceptance-error'

const ITEM_ID = /^[A-Za-z0-9_-]{1,100}$/

/** id 来自数据文件，可能被外部改过：不能当文件名时返回 null。 */
function manualPath(dataDir: string, itemId: string): string | null {
  return ITEM_ID.test(itemId) ? join(dataDir, 'acceptance-manual', `${itemId}.json`) : null
}

/** corrupt = 文件在但读不出来；此时 file 为空。 */
export async function readManual(
  dataDir: string,
  itemId: string
): Promise<{ file: ManualFile; corrupt: boolean }> {
  const empty: ManualFile = { registrations: [] }
  const path = manualPath(dataDir, itemId)
  if (!path) {
    return { file: empty, corrupt: false }
  }
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    return isManualFile(parsed) ? { file: parsed, corrupt: false } : { file: empty, corrupt: true }
  } catch (error) {
    return { file: empty, corrupt: errorCode(error) !== 'ENOENT' }
  }
}

export function withTasksLock<T>(dataDir: string, fn: () => Promise<T>): Promise<T> {
  return withLock(`${join(dataDir, DATA_FILE)}${LOCK_SUFFIX}`, fn)
}

/** 须在 withTasksLock 内调用。原文件读不出来时先改名留底。 */
export async function writeManual(
  dataDir: string,
  itemId: string,
  change: (file: ManualFile) => ManualFile
): Promise<void> {
  const path = manualPath(dataDir, itemId)
  if (!path) {
    throw new AcceptanceError('invalid', '任务编号不合法，无法保存标记')
  }
  const { file, corrupt } = await readManual(dataDir, itemId)
  await mkdir(join(dataDir, 'acceptance-manual'), { recursive: true })
  if (corrupt) {
    await rename(path, `${path}.corrupt-${Date.now()}`)
  }
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(change(file), null, 2)}\n`, 'utf8')
  await rename(tmp, path)
}
