import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const created: Promise<string>[] = []

async function removeCreated(): Promise<void> {
  await Promise.allSettled(
    created
      .splice(0)
      .map(async (directory) => rm(await directory, { recursive: true, force: true }))
  )
}

/** A real, writable folder for one mock host's `storage.imagesDir`, removed once the test
 *  process has nothing left to do. Why `beforeExit`: `exit` cannot await a removal. */
export function createMockImagesDir(): Promise<string> {
  if (created.length === 0) {
    process.once('beforeExit', () => void removeCreated())
  }
  const directory = mkdtemp(join(tmpdir(), 'orca-plugin-images-'))
  created.push(directory)
  return directory
}

// A 1x1 png standing in for the still preview Orca renders of a gif, animation or oversized picture.
const STAND_IN_PREVIEW = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg=='
  ),
  (character) => character.charCodeAt(0)
)

/** Writes one `ImageInput` upload as Orca does, returning its paths relative to the images folder. */
export async function writeMockUpload(
  imagesDir: string,
  bytes: Uint8Array,
  info: { extension: string; displayable: boolean }
): Promise<{ src: string; preview: string }> {
  await mkdir(join(imagesDir, 'uploads'), { recursive: true })
  const src = `uploads/${randomUUID()}.${info.extension}`
  await writeFile(join(imagesDir, src), bytes)
  if (info.displayable) {
    return { src, preview: src }
  }
  const preview = `uploads/${randomUUID()}.png`
  await writeFile(join(imagesDir, preview), STAND_IN_PREVIEW)
  return { src, preview }
}
