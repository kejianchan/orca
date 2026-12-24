import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readPluginPanelImage } from './plugin-panel-image'

// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

describe('components panel data images', () => {
  let dataRoot: string
  let own: string
  let other: string
  let session: string | null

  const read = (path: string) =>
    readPluginPanelImage(
      {
        resolveComponentsPanelRoot: () => null,
        // Null is what the panel controller answers for a disabled or unapproved plugin.
        resolveComponentsPanelPlugin: () => session,
        pluginsDataDir: dataRoot
      },
      { sessionToken: 'token', source: 'data', path }
    )

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), 'orca-panel-image-'))
    own = join(dataRoot, 'acme.own')
    other = join(dataRoot, 'acme.other')
    session = 'acme.own'
    mkdirSync(join(own, 'images', 'shots'), { recursive: true })
    mkdirSync(join(other, 'images'), { recursive: true })
    writeFileSync(join(own, 'images', 'shots', 'a.png'), PNG)
    writeFileSync(join(own, 'sibling.png'), PNG)
    writeFileSync(join(own, 'storage.json'), '{}')
    writeFileSync(join(other, 'images', 'b.png'), PNG)
  })

  afterEach(() => rmSync(dataRoot, { recursive: true, force: true }))

  it("reads an image in the plugin's own images folder", async () => {
    expect(await read('shots/a.png')).toEqual({
      contentType: 'image/png',
      bytes: new Uint8Array(PNG)
    })
  })

  it('reads nothing outside that folder', async () => {
    // Directory links are junctions on Windows, which need no privilege.
    symlinkSync(own, join(own, 'images', 'up'), 'junction')
    symlinkSync(join(other, 'images'), join(own, 'images', 'peer'), 'junction')

    for (const path of [
      '../storage.json',
      '../sibling.png',
      'storage.json',
      'up/sibling.png',
      'peer/b.png',
      '../../acme.other/images/b.png',
      join(other, 'images', 'b.png')
    ]) {
      expect(await read(path), path).toBeNull()
    }
  })

  it.skipIf(process.platform === 'win32')('refuses a file link leading out', async () => {
    symlinkSync(join(own, 'sibling.png'), join(own, 'images', 'link.png'))
    expect(await read('link.png')).toBeNull()
  })

  it('refuses an images folder that is itself a link', async () => {
    rmSync(join(own, 'images'), { recursive: true })
    symlinkSync(join(other, 'images'), join(own, 'images'), 'junction')
    expect(await read('b.png')).toBeNull()
  })

  it('reads nothing for a session without an approved plugin', async () => {
    session = null
    expect(await read('shots/a.png')).toBeNull()
  })
})
