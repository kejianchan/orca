// 截图复制的边界：只认列出的文件，软链接不认，超尺寸给原因，内容变了 src 变，旧执行副本清掉。
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { registrationOf, writeFakeRun } from '../storage/task-cli-gate.fixture'
import { shotImages } from './acceptance-runner'
import { copyShots } from './shot-images'

function png(width: number, height: number, tail = 0): Uint8Array {
  const bytes = new Uint8Array(34)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])
  bytes.set([width >> 24, width >> 16, width >> 8, width, height >> 24, height >> 16], 16)
  bytes.set([height >> 8, height], 22)
  bytes[33] = tail
  return bytes
}

test('截图复制到插件图片目录', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acc-shot-'))
  try {
    const dataDir = join(root, 'data')
    const images = join(root, 'images')
    const target = { dataDir, taskId: 't', itemId: 't', acceptance: registrationOf() }
    const shotsOf = async (runId: string, startedAt: string): Promise<string> => {
      await writeFakeRun(dataDir, { taskId: 't', itemId: 't', runId, startedAt })
      const dir = join(
        dataDir,
        'acceptance-runs',
        runId,
        'evidence',
        'demo',
        'r1',
        'raw',
        's',
        'screenshots'
      )
      await mkdir(dir, { recursive: true })
      return dir
    }
    const get = (runId: string, caseId = 'T1') =>
      shotImages(target, { runId, caseId }, async () => images)
    const failed = async (promise: Promise<unknown>): Promise<string> =>
      promise.then(
        () => 'ok',
        (error: { code?: string }) => String(error.code)
      )

    const first = await shotsOf('acc-1', '2026-12-22T01:00:00.000Z')
    await writeFile(join(first, 'T1-1.png'), png(10, 10))
    await writeFile(join(first, 'T1-2.png'), png(5000, 10))
    await writeFile(join(root, 'secret.png'), png(1, 1))
    await symlink(join(root, 'secret.png'), join(first, 'T1-3.png'))
    const answer = await get('acc-1')
    assert.deepEqual(
      answer.images.map((image) => image.name),
      ['T1-1.png', 'T1-2.png']
    )
    const [shown, large] = answer.images
    assert.equal('src' in shown && /^shots\/t\/acc-1\/[0-9a-f]{32}\.png$/.test(shown.src), true)
    assert.equal('error' in large && large.error, '图片超过 4096×4096 像素（5000×10）')

    await writeFile(join(first, 'T1-1.png'), png(10, 10, 1))
    const [changed] = (await get('acc-1')).images
    assert.equal('src' in changed && 'src' in shown && changed.src !== shown.src, true)
    if ('src' in changed) {
      assert.equal((await readFile(join(images, changed.src))).length, 34)
    }

    // 没有截图的用例、不是最近一次的执行。
    assert.equal(await failed(get('acc-1', 'T2')), 'not_found')
    const second = await shotsOf('acc-2', '2026-12-22T03:00:00.000Z')
    await writeFile(join(second, 'T1.png'), png(10, 10))
    assert.equal(await failed(get('acc-1')), 'not_found')
    await get('acc-2')
    assert.deepEqual(await readdir(join(images, 'shots', 't')), ['acc-2'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('内容相同的图同时复制都成功；列出后被换成软链接或超大文件的不复制', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'acc-shot-')))
  try {
    const images = join(root, 'images')
    await writeFile(join(root, 'a.png'), png(10, 10))
    await symlink(join(root, 'a.png'), join(root, 'link.png'))
    const huge = new Uint8Array(8 * 1024 * 1024 + 1)
    huge.set(png(10, 10))
    await writeFile(join(root, 'huge.png'), huge)
    const copy = (...names: string[]) =>
      copyShots(
        images,
        { itemId: 't', runId: 'acc-1' },
        names.map((name) => ({ name, path: join(root, name) }))
      )
    const same = await Promise.all(Array.from({ length: 8 }, () => copy('a.png', 'a.png')))
    assert.equal(
      same.flatMap((list) => list ?? []).every((image) => 'src' in image),
      true
    )
    const refused = (await copy('link.png', 'huge.png')) ?? []
    assert.deepEqual(
      refused.map((image) => 'src' in image),
      [false, false]
    )
    assert.equal((await readdir(join(images, 'shots', 't', 'acc-1'))).length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
