// 把列出的截图复制到插件的图片目录，给面板的 <Image source="data"> 用。
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectImage } from '../domain/image-header'
import { SHOT_MAX_BYTES } from '../domain/acceptance-shots'

import type { ShotImage } from '../protocol'

/** 编号来自数据与执行文件，会拼进路径。 */
const SEGMENT = /^[A-Za-z0-9_-]{1,100}$/

async function copyShot(
  imagesDir: string,
  folder: string,
  name: string,
  path: string
): Promise<ShotImage> {
  try {
    const bytes = await readFile(path)
    if (bytes.length > SHOT_MAX_BYTES) {
      return { name, error: '图片超过 8 MB' }
    }
    const info = inspectImage(bytes)
    if ('error' in info) {
      return { name, error: info.error }
    }
    // 文件名带内容指纹：内容变了 src 跟着变。
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
    const src = `${folder}/${hash}.${info.extension}`
    const target = join(imagesDir, src)
    const temporary = `${target}.${process.pid}.tmp`
    await writeFile(temporary, bytes)
    await rename(temporary, target)
    return { name, src }
  } catch (error) {
    return {
      name,
      error: `读不到这张图片：${error instanceof Error ? error.message : String(error)}`
    }
  }
}

/** 同一任务（子任务）只留本次执行的副本。调用方保证 itemId / runId 来自核对过的执行记录。 */
export async function copyShots(
  imagesDir: string,
  run: { itemId: string; runId: string },
  files: readonly { name: string; path: string }[]
): Promise<ShotImage[] | null> {
  const { itemId, runId } = run
  if (!SEGMENT.test(itemId) || !SEGMENT.test(runId)) {
    return null
  }
  const itemFolder = `shots/${itemId}`
  await mkdir(join(imagesDir, itemFolder, runId), { recursive: true })
  for (const old of await readdir(join(imagesDir, itemFolder))) {
    if (old !== runId) {
      await rm(join(imagesDir, itemFolder, old), { recursive: true, force: true })
    }
  }
  const images: ShotImage[] = []
  for (const { name, path } of files) {
    images.push(await copyShot(imagesDir, `${itemFolder}/${runId}`, name, path))
  }
  return images
}
