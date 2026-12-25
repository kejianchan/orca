// 验收同步的写入规则：启用时间、记录文件丢失或损坏、只撤自己记的、撤销后不自动写回。
// 数据目录与派发记录都在临时目录，验收接口是替身，不会写真实编排。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { createAcceptanceSync, PLUGIN_ACTOR } from './integration/acceptance-sync'
import { RELATIONS_ENV } from './integration/dispatch-reader'
import { ACCEPT_FILE } from './storage/dispatch-accept-store'
import { createTaskFileStore } from './storage/task-file-store'

const PAST = '2020-01-01T00:00:00.000Z'
const FUTURE = '2999-01-01T00:00:00.000Z'

type Call = { dispatchId: string; accepted: boolean }
type Relation = { dispatchId: string; acceptance?: { by: string } } & Record<string, unknown>

async function world(
  run: (w: {
    dataDir: string
    calls: Call[]
    round: () => Promise<void>
    subtask: (dispatchId: string, status: string, doneAt: string) => Promise<void>
    accepted: (dispatchId: string) => Promise<string | undefined>
    setAcceptance: (dispatchId: string, by: string | null) => Promise<void>
    sync: ReturnType<typeof createAcceptanceSync>
  }) => Promise<void>
): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), 'accept-sync-'))
  const relationsFile = join(dataDir, 'session-relations.json')
  const previous = process.env[RELATIONS_ENV]
  process.env[RELATIONS_ENV] = relationsFile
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
  const sync = createAcceptanceSync({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 这里只用到 log 与 host。
    orca: orca as unknown as Parameters<typeof createAcceptanceSync>[0]['orca'],
    runOrca: () => async () => {
      throw new Error('不应执行 orca 命令')
    },
    onChanged: () => changed()
  })
  sync.use(store)
  try {
    await run({
      dataDir,
      calls,
      sync,
      // 手动操作与对账排同一队：空操作返回时，之前请求的那轮已经跑完。
      round: async () => {
        sync.request()
        changed = () => {}
        await sync.backfill([])
      },
      subtask: async (dispatchId, status, doneAt) => {
        if (!relations.some((r) => r.dispatchId === dispatchId)) {
          relations.push({
            dispatchId,
            recordedAt: 1,
            child: { sessionId: `worker-${dispatchId}` },
            finalState: { status: 'completed', endedAt: Date.parse(PAST), awaiting: 'review' }
          })
          await save()
        }
        const id = `s_${dispatchId}`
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
    sync.close()
    if (previous === undefined) {
      delete process.env[RELATIONS_ENV]
    } else {
      process.env[RELATIONS_ENV] = previous
    }
    await rm(dataDir, { recursive: true, force: true })
  }
}

test('启用前完成的不自动写；记录文件丢失或损坏按当前时间重新启用', async () => {
  await world(async (w) => {
    await w.subtask('ctx_old', 'done', PAST)
    await w.round()
    const file = join(w.dataDir, ACCEPT_FILE)
    // 启用后完成、但记录文件没了：当作以前完成的。
    await w.subtask('ctx_new', 'done', new Date().toISOString())
    for (const damage of [() => rm(file), () => writeFile(file, '{ 坏掉')]) {
      await damage()
      await new Promise((resolve) => setTimeout(resolve, 5))
      await w.round()
    }
    assert.deepEqual(w.calls, [])
    const { pending } = await w.sync.status()
    assert.deepEqual(pending.map((item) => item.dispatchId).sort(), ['ctx_new', 'ctx_old'])
  })
})

test('只撤插件记的：改回时不动别人的记录，被别处撤掉的不补回', async () => {
  await world(async (w) => {
    await w.round()
    await w.subtask('ctx_swap', 'done', FUTURE)
    await w.subtask('ctx_removed', 'done', FUTURE)
    await w.round()
    await w.setAcceptance('ctx_swap', 'board')
    await w.setAcceptance('ctx_removed', null)
    await w.round()
    assert.equal(await w.accepted('ctx_removed'), undefined)
    await w.subtask('ctx_swap', 'doing', FUTURE)
    await w.round()
    assert.equal(await w.accepted('ctx_swap'), 'board')
    assert.deepEqual(
      w.calls.filter((call) => !call.accepted),
      []
    )
  })
})

test('补记只接受待补记里的；撤销后回到待补记、不自动写回；改回已完成以外时撤销', async () => {
  await world(async (w) => {
    await w.subtask('ctx_old', 'done', PAST)
    await w.round()
    assert.deepEqual((await w.sync.backfill(['ctx_other', 'ctx_old'])).succeeded, ['ctx_old'])
    assert.deepEqual((await w.sync.undo(['ctx_old', 'ctx_other'])).succeeded, ['ctx_old'])
    await w.round()
    assert.equal(await w.accepted('ctx_old'), undefined)
    await w.sync.backfill(['ctx_old'])
    await w.subtask('ctx_old', 'doing', PAST)
    await w.round()
    assert.equal(await w.accepted('ctx_old'), undefined)
  })
})
