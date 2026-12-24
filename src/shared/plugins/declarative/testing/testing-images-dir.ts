import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const created: string[] = []

function removeCreated(): void {
  for (const directory of created) {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** A real, writable folder for one mock host's `storage.imagesDir`, gone when the test exits. */
export function createMockImagesDir(): string {
  if (created.length === 0) {
    process.once('exit', removeCreated)
  }
  const directory = mkdtempSync(join(tmpdir(), 'orca-plugin-images-'))
  created.push(directory)
  return directory
}
