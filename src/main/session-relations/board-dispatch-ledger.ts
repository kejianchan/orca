import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import type { BoardDispatchRecord } from '../../shared/session-relations/board-dispatch'

const FILE_VERSION = 1
export const BOARD_DISPATCH_FILE = 'orchestration-board-dispatches.json'
const MAX_RECORDS = 200

function parseRecords(text: string): BoardDispatchRecord[] | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || !('records' in parsed)) {
      return null
    }
    // The file is this ledger's own writing; its rows are trusted once the shape is right.
    return Array.isArray(parsed.records) ? parsed.records : null
  } catch {
    return null
  }
}

/** The board's record of each review dispatch it sent, in the profile directory beside the hook block records. */
export class BoardDispatchLedger {
  private records: BoardDispatchRecord[] = []
  private writes: Promise<void> = Promise.resolve()
  /** Resolves once the saved file is read; every other method runs after it. */
  readonly ready: Promise<void>

  constructor(private readonly userDataPath: string) {
    this.ready = this.load()
  }

  private get path(): string {
    return join(this.userDataPath, BOARD_DISPATCH_FILE)
  }

  private async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return
    }
    const records = parseRecords(text)
    if (!records) {
      await rename(this.path, `${this.path}.corrupt-${Date.now()}`).catch(() => {})
      return
    }
    this.records = [...records, ...this.records]
  }

  private persist(): void {
    this.writes = this.writes
      .then(async () => {
        await this.ready
        const file = JSON.stringify({ version: FILE_VERSION, records: this.records })
        await mkdir(dirname(this.path), { recursive: true })
        await writeFileDurable(durableWriteTempPath(this.path), this.path, file)
      })
      .catch((error: unknown) => {
        console.warn('[orchestration-board] could not persist board dispatches:', error)
      })
  }

  flush(): Promise<void> {
    return this.writes
  }

  add(record: BoardDispatchRecord): void {
    this.records.push(record)
    this.records.splice(0, Math.max(0, this.records.length - MAX_RECORDS))
    this.persist()
  }

  get(id: string): BoardDispatchRecord | undefined {
    return this.records.find((record) => record.id === id)
  }

  /** Changes one record in place; false when it is gone. */
  update(id: string, change: Partial<BoardDispatchRecord>): boolean {
    const record = this.get(id)
    if (!record) {
      return false
    }
    Object.assign(record, change)
    this.persist()
    return true
  }

  /** Oldest first. */
  list(): BoardDispatchRecord[] {
    return this.records.map((record) => ({ ...record }))
  }
}
