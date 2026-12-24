import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import { writePluginPanelImage } from './plugin-panel-image-upload'

// A 1x1 PNG and a 1x1 GIF.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

describe('components panel image upload', () => {
  let dataRoot: string
  let uploads: string
  let session: string | null
  let capabilities: PluginCapabilityKind[]

  const save = (bytes: Uint8Array, extra: { name?: string; preview?: Uint8Array } = {}) =>
    writePluginPanelImage(
      {
        resolveComponentsPanelPlugin: () => session,
        grantedCapabilities: () => capabilities,
        pluginsDataDir: dataRoot
      },
      { sessionToken: 'token', name: 'a.png', bytes, ...extra }
    )
  const saved = (): string[] => {
    try {
      return readdirSync(uploads)
    } catch {
      return []
    }
  }

  beforeEach(() => {
    dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'orca-panel-upload-')))
    uploads = join(dataRoot, 'acme.own', 'images', 'uploads')
    session = 'acme.own'
    capabilities = ['storage:own']
  })

  afterEach(() => rmSync(dataRoot, { recursive: true, force: true }))

  it('writes only for a live panel whose plugin may use its storage', async () => {
    capabilities = []
    expect(await save(PNG)).toEqual({ ok: false, reason: 'failed' })
    capabilities = ['storage:own']
    session = null
    expect(await save(PNG)).toEqual({ ok: false, reason: 'failed' })
    expect(saved()).toEqual([])
  })

  it('saves the bytes under a name of its own, keeping only the file name given', async () => {
    const result = await save(PNG, { name: '../../shot.png' })
    expect(result).toMatchObject({ ok: true, name: 'shot.png', size: PNG.length })
    expect(result.ok && result.preview === result.src).toBe(true)
    expect(result.ok && readFileSync(join(uploads, '..', result.src))).toEqual(PNG)
  })

  it('judges type, size and preview itself', async () => {
    const tooLarge = Buffer.alloc(10 * 1024 * 1024 + 1)
    PNG.copy(tooLarge)
    expect(await save(tooLarge)).toEqual({ ok: false, reason: 'size' })
    expect(await save(Buffer.from('<svg/>'))).toEqual({ ok: false, reason: 'type' })
    expect(await save(GIF)).toEqual({ ok: false, reason: 'failed' })
    expect(await save(GIF, { preview: GIF })).toEqual({ ok: false, reason: 'failed' })
    expect(saved()).toEqual([])
    expect(await save(GIF, { preview: PNG })).toMatchObject({ ok: true })
    expect(saved()).toHaveLength(2)
  })

  it.each(['images', 'uploads'])('refuses a %s folder that is a link', async (linked) => {
    const outside = join(dataRoot, 'outside')
    mkdirSync(outside)
    const images = join(dataRoot, 'acme.own', 'images')
    mkdirSync(linked === 'images' ? join(dataRoot, 'acme.own') : images, { recursive: true })
    // Directory links are junctions on Windows, which need no privilege.
    symlinkSync(outside, linked === 'images' ? images : uploads, 'junction')

    expect(await save(PNG)).toEqual({ ok: false, reason: 'failed' })
    expect(readdirSync(outside)).toEqual([])
  })
})
