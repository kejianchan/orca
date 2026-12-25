// 截图的保存与删除：原图 <数据目录>/screenshots/<编号>/，显示副本 <图片目录>/task-shots/<id>/。
// 面板给的路径与数据文件里的字段都不信：读、写、删都只认各自目录里的普通文件。
import { randomUUID } from 'node:crypto'
import { lstat, readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isOwnerKey, isSegment, isShotFile } from '../domain/shot-names'
import { MAX_SHOTS, type ShotInput, type TaskShot } from '../domain/task-model'
import { isRecord } from '../type-guards'
import {
  COPIES,
  ensureDir,
  imageOf,
  isRegularFile,
  isStillPng,
  ORIGINALS,
  PREVIEWS,
  readRegular,
  realDir,
  UPLOAD_MAX_BYTES,
  writeAtomic,
  type ShotOwner
} from './shot-files'

const UPLOADS = 'uploads'

const UPLOAD_PATH = /^uploads\/[A-Za-z0-9_-]{1,100}\.(png|jpg|webp|gif)$/
const STALE_UPLOAD_MS = 7 * 24 * 60 * 60 * 1000

type Log = (message: string) => void

const coded = (code: string, message: string): Error => Object.assign(new Error(message), { code })
const invalid = (): Error => coded('invalid', '截图数据不对，请移除后重新添加')
const missingUpload = (): Error => coded('shot_missing', '刚添加的图片已不在，请重新添加')

/** 上传路径（`uploads/<文件名>`）里的字节；路径不合格或不是普通文件 'invalid'，不在了 'shot_missing'。 */
async function readUpload(imagesDir: string, path: unknown): Promise<Uint8Array> {
  if (typeof path !== 'string' || !UPLOAD_PATH.test(path)) {
    throw invalid()
  }
  const dir = await realDir(imagesDir, UPLOADS)
  if (!dir) {
    // 目录不在 = 图片没了；目录是链接 = 不认。
    throw (await lstat(join(imagesDir, UPLOADS)).catch(() => null)) ? invalid() : missingUpload()
  }
  const bytes = await readRegular(dir, path.slice(UPLOADS.length + 1), UPLOAD_MAX_BYTES)
  if (bytes === 'missing') {
    throw missingUpload()
  }
  if (!bytes) {
    throw invalid()
  }
  return bytes
}

export type ShotSave = {
  /** 写好新图，返回保存后的清单；还没有删任何东西。 */
  stage(owner: ShotOwner, current: readonly TaskShot[], inputs: unknown): Promise<TaskShot[]>
  /** 任务数据没写成：删掉本次写的文件。 */
  rollback(): Promise<void>
  /** 任务数据已写好：删被移除的图和用过的上传；删不掉只写日志。 */
  commit(): Promise<void>
}

export function createShotSave(options: {
  dataDir: string
  /** 宿主给的图片目录；旧版 Orca 为 null。 */
  imagesDir: () => Promise<string | null>
  log: Log
}): ShotSave {
  const { dataDir, log } = options
  const written: string[] = []
  const createdIn = new Set<string>()
  const uploads: ShotInput[] = []
  const removed: { owner: ShotOwner; shot: TaskShot }[] = []

  async function write(
    folder: string,
    key: string,
    name: string,
    bytes: Uint8Array
  ): Promise<void> {
    createdIn.add(join(dataDir, folder, key)).add(join(dataDir, folder))
    const target = join(await ensureDir(dataDir, folder, key), name)
    written.push(target)
    await writeAtomic(target, bytes)
  }

  async function add(owner: ShotOwner, input: Record<string, unknown>): Promise<TaskShot> {
    const imagesDir = await options.imagesDir()
    if (!imagesDir) {
      throw coded('unsupported', '当前 Orca 版本不支持添加截图，请更新 Orca')
    }
    const { src, preview, name } = input
    if (typeof name !== 'string') {
      throw invalid()
    }
    const bytes = await readUpload(imagesDir, src)
    const image = imageOf(bytes)
    if (!image) {
      throw invalid()
    }
    const still = preview === src ? bytes : await readUpload(imagesDir, preview)
    if (!imageOf(still) || (!image.displayable && !isStillPng(still))) {
      throw invalid()
    }
    const id = randomUUID()
    const file = `${id}.${image.extension}`
    await write(ORIGINALS, owner.key, file, bytes)
    if (!image.displayable) {
      await write(PREVIEWS, owner.key, `${id}.png`, still)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: src, preview, name 上面已逐项核对。
    uploads.push({ src, preview, name } as ShotInput)
    return {
      id,
      name: name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '').slice(0, 255),
      file,
      at: new Date().toISOString()
    }
  }

  return {
    async stage(owner, current, inputs) {
      if (!Array.isArray(inputs) || !isOwnerKey(owner.key)) {
        throw invalid()
      }
      if (inputs.length > MAX_SHOTS) {
        throw coded('invalid', `最多 ${MAX_SHOTS} 张截图`)
      }
      const seen = new Set<string>()
      const next: TaskShot[] = []
      const items: unknown[] = inputs
      for (const input of items) {
        if (!isRecord(input)) {
          throw invalid()
        }
        const identity = typeof input.id === 'string' ? input.id : String(input.src)
        if (seen.has(identity)) {
          throw invalid()
        }
        seen.add(identity)
        if (input.id === undefined) {
          next.push(await add(owner, input))
          continue
        }
        const kept = current.find((shot) => shot.id === input.id)
        if (!kept) {
          throw invalid()
        }
        next.push(kept)
      }
      for (const shot of current) {
        if (!next.includes(shot)) {
          removed.push({ owner, shot })
        }
      }
      return next
    },
    async rollback() {
      await Promise.all(written.map((path) => rm(path, { force: true }).catch(() => {})))
      // 只删得掉空目录；子目录在前。
      for (const dir of createdIn) {
        await rmdir(dir).catch(() => {})
      }
    },
    async commit() {
      if (removed.length === 0 && uploads.length === 0) {
        return
      }
      const imagesDir = await options.imagesDir().catch(() => null)
      for (const { owner, shot } of removed) {
        await removeShot(dataDir, imagesDir, owner, shot).catch((error: unknown) =>
          log(`删除截图失败：${String(error)}`)
        )
      }
      if (imagesDir) {
        await discardUploads(imagesDir, uploads).catch((error: unknown) =>
          log(`删除已用过的上传失败：${String(error)}`)
        )
      }
    }
  }
}

async function removeShot(
  dataDir: string,
  imagesDir: string | null,
  owner: ShotOwner,
  shot: TaskShot
): Promise<void> {
  if (!isOwnerKey(owner.key) || !isSegment(shot.id) || !isShotFile(shot.file)) {
    return
  }
  const remove = async (dir: string | null, name: string): Promise<void> => {
    if (dir) {
      await rm(join(dir, name), { force: true })
    }
  }
  await remove(await realDir(dataDir, ORIGINALS, owner.key), shot.file)
  await remove(await realDir(dataDir, PREVIEWS, owner.key), `${shot.id}.png`)
  if (imagesDir && isSegment(owner.id)) {
    const copies = await realDir(imagesDir, COPIES, owner.id)
    for (const extension of ['png', 'jpg', 'webp']) {
      await remove(copies, `${shot.id}.${extension}`)
    }
  }
}

/** 删任务 / 子任务时整个文件夹一起删；删不掉只写日志。 */
export async function removeShotFolders(
  dataDir: string,
  imagesDir: string | null,
  owners: readonly ShotOwner[],
  log: Log
): Promise<void> {
  const remove = async (root: string, parent: string, name: string): Promise<void> => {
    // 上级是链接时不动；末级本身是链接时 rm 只删链接。
    const dir = await realDir(root, parent)
    if (dir) {
      await rm(join(dir, name), { recursive: true, force: true }).catch((error: unknown) =>
        log(`删除截图失败：${String(error)}`)
      )
    }
  }
  for (const { key, id } of owners) {
    if (isOwnerKey(key)) {
      await remove(dataDir, ORIGINALS, key)
      await remove(dataDir, PREVIEWS, key)
    }
    if (imagesDir && isSegment(id)) {
      await remove(imagesDir, COPIES, id)
    }
  }
}

/** 删掉还没保存的上传；不合格的忽略。 */
export async function discardUploads(imagesDir: string, inputs: unknown): Promise<void> {
  const dir = await realDir(imagesDir, UPLOADS)
  if (!dir || !Array.isArray(inputs)) {
    return
  }
  const items: unknown[] = inputs
  for (const input of items) {
    if (!isRecord(input)) {
      continue
    }
    for (const path of [input.src, input.preview]) {
      if (typeof path === 'string' && UPLOAD_PATH.test(path)) {
        const target = join(dir, path.slice(UPLOADS.length + 1))
        if (await isRegularFile(target)) {
          await rm(target, { force: true })
        }
      }
    }
  }
}

/** 清掉超过 7 天没被保存的上传（按修改时间）。 */
export async function removeStaleUploads(imagesDir: string, now = Date.now()): Promise<void> {
  const dir = await realDir(imagesDir, UPLOADS)
  if (!dir) {
    return
  }
  for (const name of await readdir(dir)) {
    const found = await lstat(join(dir, name)).catch(() => null)
    if (found?.isFile() && now - found.mtimeMs > STALE_UPLOAD_MS) {
      await rm(join(dir, name), { force: true })
    }
  }
}
