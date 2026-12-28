// 面板不打开时后台照常对账：启动只藏状态栏项、不读写数据，到点才对账。
// 数据目录与派发记录都在临时目录，验收接口是替身。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { RELATIONS_ENV } from './integration/dispatch-reader'
import { ACCEPT_FILE } from './storage/dispatch-accept-store'
import { DATA_DIR_ENV } from './storage/task-file-store'
import * as main from './worker'

const AT = '2026-01-02T00:00:00.000Z'
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

test('不打开面板：启动不碰数据，到 5 分钟自己对账', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'accept-background-'))
  const relationsFile = join(dataDir, 'relations.json')
  const saved = [process.env[DATA_DIR_ENV], process.env[RELATIONS_ENV]]
  process.env[DATA_DIR_ENV] = dataDir
  process.env[RELATIONS_ENV] = relationsFile
  const ticks: (() => void)[] = []
  const realSetInterval = globalThis.setInterval
  globalThis.setInterval = Object.assign((run: () => void, ms: number) => {
    if (ms === 300_000) {
      ticks.push(run)
    }
    return realSetInterval(run, ms)
  }, realSetInterval)
  const hostCalls: unknown[][] = []
  const host = mockHost({})
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined
  try {
    worker = await mountWorker(
      {
        ...main,
        default: (orca: Parameters<typeof main.default>[0]) =>
          main.default(
            Object.assign({}, orca, {
              host: Object.assign({}, orca.host, {
                has: () => true,
                call: async (method: string, params: unknown) => {
                  hostCalls.push([method, params])
                  return method === 'orchestration.accept'
                    ? { ok: true, changed: true, own: true }
                    : { ok: true }
                }
              })
            })
          )
      },
      { host }
    )
    await sleep(100)
    assert.deepEqual(hostCalls, [['statusBar.update', { id: 'sync', visible: false }]])
    await assert.rejects(readFile(join(dataDir, ACCEPT_FILE)))

    await writeFile(
      join(dataDir, ACCEPT_FILE),
      JSON.stringify({ version: 1, enabledAt: '2026-01-01T00:00:00.000Z', entries: {} })
    )
    await writeFile(
      relationsFile,
      JSON.stringify({
        relations: [
          {
            dispatchId: 'ctx_bg',
            recordedAt: 1,
            finalState: { status: 'completed', endedAt: 1, awaiting: 'review' }
          }
        ]
      })
    )
    const sub = {
      id: 's_1',
      key: 'T-1.1',
      title: '子任务',
      description: '',
      status: 'done',
      stage: null,
      assignee: null,
      assignHistory: [],
      progress: null,
      dispatches: ['ctx_bg'],
      acceptance: null,
      activity: [{ at: AT, by: '命令行', action: 'status', from: 'doing', to: 'done', note: '' }],
      createdAt: AT,
      updatedAt: AT
    }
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
      subtasks: [sub],
      createdAt: AT,
      updatedAt: AT
    }
    await writeFile(
      join(dataDir, 'tasks.json'),
      JSON.stringify({ schemaVersion: 2, nextSeq: 2, tasks: [task] })
    )
    // 文件监听也会触发对账，这里只看定时器：等监听那轮过去后清掉记录再到点。
    await sleep(500)
    hostCalls.length = 0
    await writeFile(
      join(dataDir, ACCEPT_FILE),
      JSON.stringify({ version: 1, enabledAt: '2026-01-01T00:00:00.000Z', entries: {} })
    )
    assert.equal(ticks.length, 1)
    ticks[0]()
    for (let i = 0; i < 100 && hostCalls.length === 0; i += 1) {
      await sleep(20)
    }
    assert.deepEqual(hostCalls, [
      [
        'orchestration.accept',
        { dispatchId: 'ctx_bg', accepted: true, note: 'T-1.1 已验收（任务插件同步）' }
      ]
    ])
    await sleep(50)
    const state = JSON.parse(await readFile(join(dataDir, ACCEPT_FILE), 'utf8'))
    assert.equal(state.entries.ctx_bg.state, 'recorded')
  } finally {
    await worker?.deactivate()
    globalThis.setInterval = realSetInterval
    for (const [i, name] of [DATA_DIR_ENV, RELATIONS_ENV].entries()) {
      if (saved[i] === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = saved[i]
      }
    }
    await rm(dataDir, { recursive: true, force: true })
  }
})
