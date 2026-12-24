import { mkdtemp, rm } from 'node:fs/promises'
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
