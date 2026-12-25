// 截图用到的文件操作：只认原处的真实目录和普通文件，不跟链接。
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { inspectImage } from '../domain/image-header'
import { errorCode } from '../type-guards'

export const ORIGINALS = 'screenshots'
/** 原图不能直接显示时（gif、动图、超大图）宿主给的静态预览；图片目录会随卸载清掉，故存一份在数据目录。 */
export const PREVIEWS = 'screenshot-previews'
export const COPIES = 'task-shots'
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024
export const DISPLAY_MAX_BYTES = 8 * 1024 * 1024

/** 挂着这条截图清单的任务或子任务。 */
export type ShotOwner = { key: string; id: string }

const coded = (code: string, message: string): Error => Object.assign(new Error(message), { code })

/** `root` 下的目录；任何一级是链接（或不是目录、不存在）返回 null。 */
export async function realDir(root: string, ...segments: string[]): Promise<string | null> {
  try {
    const expected = join(await realpath(resolve(root)), ...segments)
    return (await realpath(expected)) === expected && (await lstat(expected)).isDirectory()
      ? expected
      : null
  } catch {
    return null
  }
}

/** 逐级创建；某一级是链接则拒绝。 */
export async function ensureDir(root: string, ...segments: string[]): Promise<string> {
  await mkdir(root, { recursive: true })
  let dir = await realpath(resolve(root))
  for (const segment of segments) {
    dir = join(dir, segment)
    await mkdir(dir).catch((error: unknown) => {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    })
    if ((await realpath(dir)) !== dir) {
      throw coded('io', `保存截图失败：${dir} 不是普通目录`)
    }
  }
  return dir
}

export async function isRegularFile(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null))?.isFile() === true
}

/** 读 `dir`（已确认的真实目录）里的一个普通文件；没有返回 'missing'，链接、超限等返回 null。 */
export async function readRegular(
  dir: string,
  name: string,
  maxBytes: number
): Promise<Uint8Array | 'missing' | null> {
  const path = join(dir, name)
  try {
    const found = await lstat(path)
    if (!found.isFile() || found.size > maxBytes) {
      return null
    }
    // Windows 没有 O_NOFOLLOW，靠上面的 lstat。
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const size = (await handle.stat()).size
      const bytes = new Uint8Array(Math.min(size, maxBytes) + 1)
      let length = 0
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length)
        if (bytesRead === 0) {
          break
        }
        length += bytesRead
      }
      return length > maxBytes ? null : bytes.subarray(0, length)
    } finally {
      await handle.close()
    }
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? 'missing' : null
  }
}

/** 认得的格式；`displayable` = 面板能直接显示原图。 */
export function imageOf(bytes: Uint8Array): { extension: string; displayable: boolean } | null {
  const still = inspectImage(bytes)
  if (!('error' in still)) {
    return { extension: still.extension, displayable: bytes.length <= DISPLAY_MAX_BYTES }
  }
  const head = String.fromCharCode(...bytes.subarray(0, 12))
  const extension = head.startsWith('\x89PNG\r\n\x1a\n')
    ? 'png'
    : head.startsWith('\xff\xd8\xff')
      ? 'jpg'
      : head.startsWith('RIFF') && head.slice(8) === 'WEBP'
        ? 'webp'
        : /^GIF8[79]a/.test(head)
          ? 'gif'
          : null
  return extension ? { extension, displayable: false } : null
}

export const isStillPng = (bytes: Uint8Array): boolean => {
  const info = inspectImage(bytes)
  return 'extension' in info && info.extension === 'png' && bytes.length <= DISPLAY_MAX_BYTES
}

export async function writeAtomic(target: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`
  try {
    await writeFile(temporary, bytes, { flag: 'wx' })
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}
