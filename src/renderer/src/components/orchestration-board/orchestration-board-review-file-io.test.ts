import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import {
  REVIEW_FILE_MAX_BYTES,
  overwriteReviewFile,
  readReviewFile,
  saveReviewFile
} from './orchestration-board-review-file-io'

const fs = { stat: vi.fn(), readFile: vi.fn(), writeFile: vi.fn() }

beforeEach(() => {
  vi.stubGlobal('window', { api: { fs } })
  Object.values(fs).forEach((fn) => fn.mockReset())
})
afterEach(() => vi.unstubAllGlobals())

function enoent(): Error {
  return Object.assign(new Error("ENOENT: no such file or directory, stat '/x'"), {
    code: 'ENOENT'
  })
}

describe('readReviewFile', () => {
  it('returns text with its disk signature', async () => {
    fs.stat.mockResolvedValue({ size: 5 })
    fs.readFile.mockResolvedValue({ content: 'a\r\nb', isBinary: false })
    expect(await readReviewFile('/x')).toEqual({
      status: 'ready',
      content: 'a\r\nb',
      signature: getDiskBaselineSignature('a\r\nb')
    })
  })

  it('classifies large, binary, image, missing and failing reads', async () => {
    fs.stat.mockResolvedValue({ size: REVIEW_FILE_MAX_BYTES + 1 })
    expect(await readReviewFile('/x')).toEqual({
      status: 'too-large',
      size: REVIEW_FILE_MAX_BYTES + 1
    })
    expect(fs.readFile).not.toHaveBeenCalled()

    fs.stat.mockResolvedValue({ size: 1 })
    fs.readFile.mockResolvedValue({ content: '', isBinary: true })
    expect(await readReviewFile('/x')).toEqual({ status: 'binary' })
    fs.readFile.mockResolvedValue({ content: '', isBinary: true, isImage: true })
    expect(await readReviewFile('/x')).toEqual({ status: 'binary' })

    fs.stat.mockRejectedValue(enoent())
    expect(await readReviewFile('/x')).toEqual({ status: 'deleted' })

    fs.stat.mockResolvedValue({ size: 1 })
    fs.readFile.mockRejectedValue(new Error('EACCES: permission denied'))
    expect(await readReviewFile('/x')).toEqual({
      status: 'error',
      message: 'EACCES: permission denied'
    })
  })
})

describe('saveReviewFile', () => {
  it('writes against the baseline and refuses non-UTF-8 files', async () => {
    fs.writeFile.mockResolvedValue({ ok: true })
    const result = await saveReviewFile('/x', 'new', 'sig')
    expect(result.kind).toBe('saved')
    expect(fs.writeFile).toHaveBeenCalledWith({
      filePath: '/x',
      content: 'new',
      diskPrecondition: { expectedSignature: 'sig', requireLosslessUtf8: true }
    })
  })

  it.each(['changed', 'missing', 'not-utf8'] as const)('reports a %s conflict', async (kind) => {
    fs.writeFile.mockResolvedValue({ ok: false, diskConflict: kind })
    expect(await saveReviewFile('/x', 'new', 'sig')).toEqual({ kind })
  })

  it('reports a thrown write as an error and recreates a deleted file on request', async () => {
    fs.writeFile.mockRejectedValue(new Error('EACCES'))
    expect(await saveReviewFile('/x', 'new', 'sig')).toEqual({ kind: 'error', message: 'EACCES' })
    fs.writeFile.mockResolvedValue({ ok: true })
    await saveReviewFile('/x', 'new', 'sig', { recreate: true })
    expect(fs.writeFile.mock.calls.at(-1)?.[0].diskPrecondition).toEqual({
      expectedSignature: 'sig',
      allowMissing: true
    })
  })
})

describe('overwriteReviewFile', () => {
  it('saves against the signature of what is on disk now', async () => {
    fs.stat.mockResolvedValue({ size: 3 })
    fs.readFile.mockResolvedValue({ content: 'theirs', isBinary: false })
    fs.writeFile.mockResolvedValue({ ok: true })
    expect((await overwriteReviewFile('/x', 'mine')).kind).toBe('saved')
    expect(fs.writeFile.mock.calls[0][0].diskPrecondition.expectedSignature).toBe(
      getDiskBaselineSignature('theirs')
    )
  })

  it('reports a file deleted meanwhile as missing', async () => {
    fs.stat.mockRejectedValue(enoent())
    expect(await overwriteReviewFile('/x', 'mine')).toEqual({ kind: 'missing' })
    expect(fs.writeFile).not.toHaveBeenCalled()
  })
})
