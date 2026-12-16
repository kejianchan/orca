// Reading and saving the drawer's files through the local fs bridge. Kept free of React and the store so the
// outcome classification (what counts as missing / changed / not UTF-8) is testable.
import {
  getDiskBaselineSignature,
  getWrittenContentDiskSignature
} from '../../../../shared/file-write/disk-baseline-signature'
import {
  isConfirmedFileNotFoundError,
  isFileTooLargeMessage,
  type FileWriteDiskPrecondition
} from '../../../../shared/file-write/file-write-disk-precondition'
import type { DrawerTabContent } from './orchestration-board-review-file-drawer-store'

export const REVIEW_FILE_MAX_BYTES = 2 * 1024 * 1024

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Reads a file for the drawer: size is checked first so a huge file is never pulled into the renderer. */
export async function readReviewFile(filePath: string): Promise<DrawerTabContent> {
  try {
    const stat = await window.api.fs.stat({ filePath })
    if (stat.size > REVIEW_FILE_MAX_BYTES) {
      return { status: 'too-large', size: stat.size }
    }
    const read = await window.api.fs.readFile({ filePath })
    if (read.isBinary || read.isImage) {
      return { status: 'binary' }
    }
    return {
      status: 'ready',
      content: read.content,
      signature: getDiskBaselineSignature(read.content)
    }
  } catch (error) {
    if (isConfirmedFileNotFoundError(error)) {
      return { status: 'deleted' }
    }
    const message = messageOf(error)
    if (isFileTooLargeMessage(message)) {
      return { status: 'too-large', size: REVIEW_FILE_MAX_BYTES + 1 }
    }
    return { status: 'error', message }
  }
}

export type ReviewFileSaveResult =
  | { kind: 'saved'; signature: string }
  | { kind: 'changed' }
  | { kind: 'missing' }
  | { kind: 'not-utf8' }
  | { kind: 'error'; message: string }

/** `baseline` is the disk signature the edits are based on; `recreate` writes even though the file is gone. */
export async function saveReviewFile(
  filePath: string,
  content: string,
  baseline: string,
  options: { recreate?: boolean } = {}
): Promise<ReviewFileSaveResult> {
  const diskPrecondition: FileWriteDiskPrecondition = options.recreate
    ? { expectedSignature: baseline, allowMissing: true }
    : { expectedSignature: baseline, requireLosslessUtf8: true }
  try {
    const result = await window.api.fs.writeFile({ filePath, content, diskPrecondition })
    if (result.ok) {
      return { kind: 'saved', signature: getWrittenContentDiskSignature(content) }
    }
    return { kind: result.diskConflict }
  } catch (error) {
    return { kind: 'error', message: messageOf(error) }
  }
}

/**
 * Saves over a file that changed on disk after the tab opened: re-reads it for the current signature, so the write
 * still refuses a non-UTF-8 file or one that changes yet again in between.
 */
export async function overwriteReviewFile(
  filePath: string,
  content: string
): Promise<ReviewFileSaveResult> {
  const disk = await readReviewFile(filePath)
  if (disk.status === 'deleted') {
    return { kind: 'missing' }
  }
  if (disk.status === 'ready') {
    return saveReviewFile(filePath, content, disk.signature)
  }
  if (disk.status === 'error') {
    return { kind: 'error', message: disk.message }
  }
  // Binary or oversized on disk now: not something this editor can safely overwrite.
  return { kind: 'not-utf8' }
}
