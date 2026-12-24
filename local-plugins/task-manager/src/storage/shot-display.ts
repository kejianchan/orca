// 截图的读取侧：定位原图，给面板补显示副本。
import { dirname, join } from 'node:path'
import { isOwnerKey, isSegment, isShotFile } from '../domain/shot-names'
import type { TaskShot } from '../domain/task-model'
import type { TaskShotImage } from '../protocol'
import {
  COPIES,
  DISPLAY_MAX_BYTES,
  ensureDir,
  imageOf,
  isRegularFile,
  ORIGINALS,
  PREVIEWS,
  readRegular,
  realDir,
  UPLOAD_MAX_BYTES,
  writeAtomic,
  type ShotOwner
} from './shot-files'

/** 原图的绝对路径；不是原处的普通文件返回 null。 */
export async function originalShot(
  dataDir: string,
  key: string,
  shot: TaskShot
): Promise<string | null> {
  if (!isOwnerKey(key) || !isShotFile(shot.file)) {
    return null
  }
  const dir = await realDir(dataDir, ORIGINALS, key)
  return dir && (await isRegularFile(join(dir, shot.file))) ? join(dir, shot.file) : null
}

/** 按清单顺序给出可显示的副本（缺了就补）；原图没了的给原因。 */
export async function shotImages(
  dirs: { dataDir: string; imagesDir: string },
  owner: ShotOwner,
  shots: readonly TaskShot[]
): Promise<TaskShotImage[]> {
  const images: TaskShotImage[] = []
  for (const shot of shots) {
    const { id, name } = shot
    try {
      const src = await displayCopy(dirs, owner, shot)
      images.push(src ? { id, name, src } : { id, name, error: '原图不在了' })
    } catch (error) {
      // 系统错误（带 code）是英文且含路径，只说中文原因。
      const reason = error instanceof Error && !('code' in error) ? error.message : '文件读写失败'
      images.push({ id, name, error: `读不到这张图片：${reason}` })
    }
  }
  return images
}

async function displayCopy(
  { dataDir, imagesDir }: { dataDir: string; imagesDir: string },
  owner: ShotOwner,
  shot: TaskShot
): Promise<string | null> {
  const original = await originalShot(dataDir, owner.key, shot)
  if (!original || !isSegment(owner.id) || !isSegment(shot.id)) {
    return null
  }
  const copies = await ensureDir(imagesDir, COPIES, owner.id)
  const relative = (file: string): string => `${COPIES}/${owner.id}/${file}`
  for (const extension of ['png', 'jpg', 'webp']) {
    if (await isRegularFile(join(copies, `${shot.id}.${extension}`))) {
      return relative(`${shot.id}.${extension}`)
    }
  }
  const previews = await realDir(dataDir, PREVIEWS, owner.key)
  let bytes = previews && (await readRegular(previews, `${shot.id}.png`, DISPLAY_MAX_BYTES))
  let extension = 'png'
  if (!(bytes instanceof Uint8Array)) {
    const originalBytes = await readRegular(dirname(original), shot.file, UPLOAD_MAX_BYTES)
    const image = originalBytes instanceof Uint8Array ? imageOf(originalBytes) : null
    if (!(originalBytes instanceof Uint8Array) || !image?.displayable) {
      throw new Error('没有可显示的预览')
    }
    bytes = originalBytes
    extension = image.extension
  }
  await writeAtomic(join(copies, `${shot.id}.${extension}`), bytes)
  return relative(`${shot.id}.${extension}`)
}
