// 验收同步测试的公共环境（不是测试文件）：数据目录与派发记录都在临时目录，验收接口是替身，不会写真实编排。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAcceptanceSync, PLUGIN_ACTOR } from './integration/acceptance-sync'
import { RELATIONS_ENV } from './integration/dispatch-reader'
import { ACCEPT_FILE } from './storage/dispatch-accept-store'
import { DATA_DIR_ENV, createTaskFileStore } from './storage/task-file-store'

export const PAST = '2020-01-01T00:00:00.000Z'
export const FUTURE = '2999-01-01T00:00:00.000Z'

type Call = { dispatchId: string; accepted: boolean }
type Relation = { dispatchId: string; acceptance?: { by: string } } & Record<string, unknown>

export type Options = {
  /** 验收接口替身的答复；返回 undefined 按「记上了」处理。 */
  answer?: (input: Call) => Promise<object | undefined> | object | undefined
  runOrca?: (args: string[]) => Promise<string>
}

export async function world(
  run: (w: {
    dataDir: string
    calls: Call[]
    round: () => Promise<void>
    subtask: (dispatchId: string, status: string, doneAt: string, name?: string) => Promise<void>
    accepted: (dispatchId: string) => Promise<string | undefined>
    setAcceptance: (dispatchId: string, by: string | null) => Promise<void>
    sync: ReturnType<typeof createAcceptanceSync>
    /** 删掉依据 `dispatchId` 的那个子任务（不带后缀的）。 */
    remove: (dispatchId: string) => Promise<void>
    /** 没有结束记录的派发，交付情况要问 orca 命令。 */
    unfinished: (dispatchId: string) => Promise<void>
    entries: () => Promise<Record<string, { state: string }>>
    /** 同一数据目录上的另一个实例，记着同样的派发记录。 */
    reopen: () => ReturnType<typeof createAcceptanceSync>
  }) => Promise<void>,
  options: Options = {}
): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), 'accept-sync-'))
  const relationsFile = join(dataDir, 'session-relations.json')
  const previous = process.env[RELATIONS_ENV]
  process.env[RELATIONS_ENV] = relationsFile
  const previousDataDir = process.env[DATA_DIR_ENV]
  process.env[DATA_DIR_ENV] = dataDir
  const relations: Relation[] = []
  const subtasks: Record<string, unknown>[] = []
  const save = async (): Promise<void> => {
    await writeFile(relationsFile, JSON.stringify({ version: 1, relations }))
  }
  const calls: Call[] = []
  const at = PAST
  const store = createTaskFileStore({ dataDir })
  const writeTasks = async (): Promise<void> => {
    const task = {
      id: 't_1',
      key: 'T-1',
      title: '任务',
      source: '',
      description: '',
      priority: 'medium',
      status: 'doing',
      planDate: null,
      dueDate: null,
      labels: [],
      assignee: null,
      assignHistory: [],
      activity: [],
      subtasks,
      createdAt: at,
      updatedAt: at
    }
    await writeFile(
      join(dataDir, 'tasks.json'),
      JSON.stringify({ schemaVersion: 2, nextSeq: 2, tasks: [task] })
    )
  }
  let changed = (): void => {}
  const orca = {
    log: () => {},
    host: {
      has: () => true,
      call: async (_method: string, input: Call) => {
        calls.push(input)
        const scripted = await options.answer?.(input)
        if (scripted) {
          return scripted
        }
        const found = relations.find((r) => r.dispatchId === input.dispatchId)
        if (found) {
          if (input.accepted) {
            found.acceptance = { by: PLUGIN_ACTOR }
          } else {
            delete found.acceptance
          }
          await save()
        }
        return { ok: true, changed: true, own: true }
      }
    }
  }
  const create = (): ReturnType<typeof createAcceptanceSync> => {
    const made = createAcceptanceSync({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 这里只用到 log 与 host。
      orca: orca as unknown as Parameters<typeof createAcceptanceSync>[0]['orca'],
      runOrca: () =>
        options.runOrca ??
        (async () => {
          throw new Error('不应执行 orca 命令')
        }),
      onChanged: () => changed()
    })
    made.use(store)
    return made
  }
  const sync = create()
  try {
    await run({
      dataDir,
      calls,
      sync,
      reopen: create,
      remove: async (dispatchId) => {
        subtasks.splice(
          subtasks.findIndex((s) => s.id === `s_${dispatchId}`),
          1
        )
        await writeTasks()
      },
      unfinished: async (dispatchId) => {
        relations.push({ dispatchId, recordedAt: 1, child: { sessionId: `worker-${dispatchId}` } })
        await save()
      },
      entries: async () => JSON.parse(await readFile(join(dataDir, ACCEPT_FILE), 'utf8')).entries,
      // 手动操作与对账排同一队：空操作返回时，之前请求的那轮已经跑完。
      round: async () => {
        sync.request()
        changed = () => {}
        await sync.backfill([])
      },
      subtask: async (dispatchId, status, doneAt, name = '') => {
        if (!relations.some((r) => r.dispatchId === dispatchId)) {
          relations.push({
            dispatchId,
            recordedAt: 1,
            child: { sessionId: `worker-${dispatchId}` },
            finalState: { status: 'completed', endedAt: Date.parse(PAST), awaiting: 'review' }
          })
          await save()
        }
        const id = `s_${dispatchId}${name}`
        const index = subtasks.findIndex((s) => s.id === id)
        const sub = {
          id,
          key: `T-1.${index === -1 ? subtasks.length + 1 : index + 1}`,
          title: dispatchId,
          description: '',
          status,
          stage: null,
          assignee: null,
          assignHistory: [],
          progress: null,
          dispatches: [dispatchId],
          acceptance: null,
          activity: [
            { at: doneAt, by: '主人', action: 'status', from: 'review', to: 'done', note: '' }
          ],
          createdAt: at,
          updatedAt: at
        }
        if (index === -1) {
          subtasks.push(sub)
        } else {
          subtasks[index] = sub
        }
        await writeTasks()
      },
      accepted: async (dispatchId) => {
        const file: { relations: Relation[] } = JSON.parse(await readFile(relationsFile, 'utf8'))
        return file.relations.find((r) => r.dispatchId === dispatchId)?.acceptance?.by
      },
      setAcceptance: async (dispatchId, by) => {
        const found = relations.find((r) => r.dispatchId === dispatchId)
        if (found) {
          if (by) {
            found.acceptance = { by }
          } else {
            delete found.acceptance
          }
          await save()
        }
      }
    })
  } finally {
    await sync.close()
    if (previous === undefined) {
      delete process.env[RELATIONS_ENV]
    } else {
      process.env[RELATIONS_ENV] = previous
    }
    if (previousDataDir === undefined) {
      delete process.env[DATA_DIR_ENV]
    } else {
      process.env[DATA_DIR_ENV] = previousDataDir
    }
    await rm(dataDir, { recursive: true, force: true })
  }
}
