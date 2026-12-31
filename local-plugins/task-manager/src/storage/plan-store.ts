// 方案存档的读取、图片显示副本与删除；写入在 bin/task-plan.mjs（存档名约定须一致）。
// <数据目录>/plans/<子任务 id>/<项编号>.<时间指纹>.<原位置指纹|0>.<扩展名>；<子任务 id>.md 是旧版面板读的那份。
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { SubPlan, SubPlanFile } from '../domain/task-model'
import { isRecord } from '../type-guards'

/** 面板 Markdown 组件上限 65536，留余量。 */
const CONTENT_MAX = 60_000
const PLAN_ID = /^[A-Za-z0-9_-]{1,100}$/
/** 记下宿主给的图片目录，删除时（含命令）据此清理显示副本。 */
const IMAGES_POINTER = 'plan-images.json'

const fingerprint = (value: string): string =>
  createHash('sha256').update(new TextEncoder().encode(value)).digest('hex').slice(0, 16)

type Archive = { path: string; location: string }

/** 这一项当前版本的存档；编号不能当文件名或读不到返回 null。 */
export async function findArchive(
  dataDir: string,
  subId: string,
  plan: SubPlan,
  item: SubPlanFile
): Promise<Archive | null> {
  if (!PLAN_ID.test(subId) || !PLAN_ID.test(item.id)) {
    return null
  }
  let found: Archive
  if (plan.files) {
    const dir = join(dataDir, 'plans', subId)
    const prefix = `${item.id}.${fingerprint(item.at)}.`
    const names = await readdir(dir).catch((): string[] => [])
    const name = names.find((n) => n.startsWith(prefix))
    if (!name) {
      return null
    }
    found = { path: join(dir, name), location: name.slice(prefix.length).split('.')[0] ?? '0' }
  } else {
    found = { path: join(dataDir, 'plans', `${subId}.md`), location: '0' }
  }
  const info = await lstat(found.path).catch(() => null)
  return info?.isFile() ? found : null
}

/** 登记的原文件还在原处（自己和上级目录都没换成软链接）。 */
export async function isOriginalInPlace(path: string, location: string): Promise<boolean> {
  if (!isAbsolute(path)) {
    return false
  }
  try {
    if (!(await lstat(path)).isFile()) {
      return false
    }
    const real = await realpath(path)
    // 没有记下位置（旧登记）时，只认路径里不经过软链接的。
    return location === '0' ? real === path : fingerprint(real) === location
  } catch {
    return false
  }
}

/** 长文分段：首尾相接等于全文，尽量断在换行后，不拆开代理对。 */
export function splitText(text: string): string[] {
  const parts: string[] = []
  let start = 0
  while (text.length - start > CONTENT_MAX) {
    const newline = text.lastIndexOf('\n', start + CONTENT_MAX - 1)
    // 换行太靠前时硬切，免得分出很多小段。
    let end = newline >= start + CONTENT_MAX / 2 ? newline + 1 : start + CONTENT_MAX
    if (/[\ud800-\udbff]/.test(text.charAt(end - 1))) {
      end -= 1
    }
    parts.push(text.slice(start, end))
    start = end
  }
  parts.push(text.slice(start))
  return parts
}

/** 存档读不到返回 null。 */
export async function readPlanText(archive: Archive): Promise<string | null> {
  try {
    return await readFile(archive.path, 'utf8')
  } catch {
    return null
  }
}

/** 原文件与登记的内容一样；文本按存档时的口径去掉 BOM 再比。 */
export async function isSameAsArchive(
  path: string,
  archive: Archive,
  kind: SubPlanFile['kind']
): Promise<boolean> {
  try {
    const saved = await readFile(archive.path)
    // 先比大小：原文件可能已被换成很大的东西。
    if ((await lstat(path)).size > saved.length + 3) {
      return false
    }
    const now = await readFile(path)
    const bom = kind === 'text' && now[0] === 0xef && now[1] === 0xbb && now[2] === 0xbf
    const content = bom ? now.subarray(3) : now
    return saved.length === content.length && saved.every((byte, i) => byte === content[i])
  } catch {
    return false
  }
}

async function writeAtomic(target: string, content: string | Uint8Array): Promise<void> {
  const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`
  try {
    await writeFile(temporary, content)
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** 复制到图片目录供 `<Image source="data">`；返回相对路径。文件名带内容指纹，内容变了 src 跟着变。 */
export async function copyPlanImage(
  target: { dataDir: string; imagesDir: string; subId: string; fileId: string },
  bytes: Uint8Array,
  extension: string
): Promise<string> {
  const { dataDir, imagesDir, subId, fileId } = target
  const folder = `plans/${subId}`
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
  const name = `${fileId}.${hash}.${extension}`
  await writeAtomic(join(dataDir, IMAGES_POINTER), JSON.stringify({ dir: imagesDir }))
  await mkdir(join(imagesDir, folder), { recursive: true })
  await writeAtomic(join(imagesDir, folder, name), bytes)
  for (const old of await readdir(join(imagesDir, folder))) {
    if (old !== name && old.startsWith(`${fileId}.`) && !old.endsWith('.tmp')) {
      await rm(join(imagesDir, folder, old), { force: true })
    }
  }
  return `${folder}/${name}`
}

async function copiesDir(dataDir: string): Promise<string | null> {
  try {
    const pointer: unknown = JSON.parse(await readFile(join(dataDir, IMAGES_POINTER), 'utf8'))
    return isRecord(pointer) && typeof pointer.dir === 'string' && pointer.dir ? pointer.dir : null
  } catch {
    return null
  }
}

/** 删不掉只写日志：任务数据已经改完，残留文件无害。 */
export async function removePlans(
  dataDir: string,
  subIds: readonly string[],
  log: (message: string) => void
): Promise<void> {
  const images = await copiesDir(dataDir)
  for (const subId of subIds) {
    if (!PLAN_ID.test(subId)) {
      continue
    }
    const paths = [join(dataDir, 'plans', `${subId}.md`), join(dataDir, 'plans', subId)]
    if (images) {
      paths.push(join(images, 'plans', subId))
    }
    for (const [index, path] of paths.entries()) {
      // 第一个是单个文件，其余是目录。
      await rm(path, { force: true, recursive: index > 0 }).catch((error: unknown) =>
        log(`删除方案存档失败：${String(error)}`)
      )
    }
  }
}
