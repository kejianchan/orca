// 把列出的截图复制到插件的图片目录，给面板的 <Image source="data"> 用。
import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectImage } from '../domain/image-header'
import { SHOT_MAX_BYTES } from '../domain/acceptance-shots'

import type { ShotImage } from '../protocol'

/** 编号来自数据与执行文件，会拼进路径。 */
const SEGMENT = /^[A-Za-z0-9_-]{1,100}$/

/**
 * 列出之后文件可能被换掉：不跟软链接打开，按打开到的文件核对大小，最多读到上限。
 * 不是原处的普通文件、或超过上限返回原因。
 */
async function readShot(path: string): Promise<Uint8Array | string> {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const handle = await open(path, flags)
  try {
    const info = await handle.stat()
    // 上层目录换成软链接时，解析出来的位置会变。
    if (!info.isFile() || (await realpath(path)) !== path) {
      return '不是截图目录里的普通文件'
    }
    const bytes = new Uint8Array(Math.min(info.size, SHOT_MAX_BYTES) + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length)
      if (bytesRead === 0) {
        break
      }
      length += bytesRead
    }
    if (info.size > SHOT_MAX_BYTES) {
      return '图片超过 8 MB'
    }
    // 读满了多留的一字节：检查大小之后又变长了。
    return length === bytes.length ? '图片正在写入，请稍后再看' : bytes.subarray(0, length)
  } finally {
    await handle.close()
  }
}

async function copyShot(
  imagesDir: string,
  folder: string,
  name: string,
  path: string
): Promise<ShotImage> {
  try {
    const bytes = await readShot(path)
    if (typeof bytes === 'string') {
      return { name, error: bytes }
    }
    const info = inspectImage(bytes)
    if ('error' in info) {
      return { name, error: info.error }
    }
    // 文件名带内容指纹：内容变了 src 跟着变。
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
    const src = `${folder}/${hash}.${info.extension}`
    const target = join(imagesDir, src)
    // 同样内容的图可能同时在复制，临时文件各用各的。
    const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`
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
