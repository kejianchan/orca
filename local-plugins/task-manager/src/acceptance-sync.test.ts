// 验收同步的写入规则：启用时间、只撤自己记的、撤销后不自动写回、数据缺失与多实例。
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { FUTURE, PAST, world } from './acceptance-sync-fixtures'
import { foreignOrca } from './integration/acceptance-sync-lists'
import { ACCEPT_FILE } from './storage/dispatch-accept-store'
import { DATA_DIR_ENV, resolveDataDir } from './storage/task-file-store'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const later = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString()
/** 超时为 false。 */
const within = (ms: number, work: Promise<unknown>): Promise<boolean> =>
  Promise.race([work.then(() => true), sleep(ms).then(() => false)])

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

test('R1 撤销之前的重新完成不算：主人撤掉后不写回，撤销之后重新完成才再记', async () => {
  await world(async (w) => {
    await w.round()
    await w.subtask('ctx_two', 'done', later(1))
    await w.subtask('ctx_two', 'done', later(1), 'b')
    await w.round()
    await w.subtask('ctx_two', 'doing', later(2))
    await w.round()
    await w.subtask('ctx_two', 'done', later(3))
    await w.round()
    // 单个依据：两轮对账之间完成、改回、又完成，然后主人撤掉。
    await w.subtask('ctx_one', 'done', later(1))
    await w.round()
    await w.subtask('ctx_one', 'done', later(4))
    await w.setAcceptance('ctx_one', null)
    await w.setAcceptance('ctx_two', null)
    await w.round()
    await w.round()
    await w.round()
    assert.equal(await w.accepted('ctx_one'), undefined)
    assert.equal(await w.accepted('ctx_two'), undefined)
    await w.subtask('ctx_one', 'doing', later(5))
    await w.round()
    await w.subtask('ctx_one', 'done', later(6))
    await w.round()
    assert.equal(await w.accepted('ctx_one'), 'plugin:local.task-manager')
  })
})

test('R2 tasks.json 不存在时不撤销、不删条目', async () => {
  await world(async (w) => {
    await w.subtask('ctx_old', 'done', PAST)
    await w.round()
    await w.subtask('ctx_new', 'done', later(1))
    await w.round()
    await w.sync.backfill(['ctx_old'])
    const before = w.calls.length
    await rm(join(w.dataDir, 'tasks.json'))
    await w.round()
    assert.equal(w.calls.length, before)
    assert.deepEqual(Object.keys(await w.entries()).sort(), ['ctx_new', 'ctx_old'])
  })
})

test('Y1 记录文件丢失或损坏后，插件记过的仍能撤销，并出现在已补记里', async () => {
  await world(async (w) => {
    await w.round()
    await w.subtask('ctx_new', 'done', later(1))
    await w.round()
    await writeFile(join(w.dataDir, ACCEPT_FILE), '{ 坏掉')
    await sleep(5)
    await w.round()
    const { backfilled, pending } = await w.sync.status()
    assert.deepEqual([backfilled.map((item) => item.dispatchId), pending], [['ctx_new'], []])
    await w.subtask('ctx_new', 'doing', later(2))
    await w.round()
    assert.equal(await w.accepted('ctx_new'), undefined)
  })
})

test('Y2 不是默认数据目录的 Orca 不对账、不写记录文件，并说明原因', async () => {
  const saved = [process.env.ORCA_USER_DATA_PATH, process.env[DATA_DIR_ENV]]
  try {
    await world(async (w) => {
      await w.subtask('ctx_new', 'done', later(1))
      process.env.ORCA_USER_DATA_PATH = join(w.dataDir, 'orca-dev')
      delete process.env[DATA_DIR_ENV]
      await w.sync.ensureEnabled(w.dataDir)
      await w.round()
      await w.sync.backfill(['ctx_new'])
      const status = await w.sync.status()
      assert.deepEqual(w.calls, [])
      await assert.rejects(w.entries())
      assert.ok(status.error?.includes('数据目录'), status.error)
    })
  } finally {
    for (const [i, name] of ['ORCA_USER_DATA_PATH', DATA_DIR_ENV].entries()) {
      if (saved[i] === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = saved[i]
      }
    }
  }
})

test('Y2 写记录文件只改自己那一条：别的进程写的条目留着', async () => {
  let file = ''
  const other = {
    subtasks: ['s_x'],
    doneAt: {},
    at: PAST,
    mode: 'auto',
    state: 'recorded'
  }
  await world(
    async (w) => {
      await w.round()
      file = join(w.dataDir, ACCEPT_FILE)
      await w.subtask('ctx_new', 'done', later(1))
      await w.round()
      assert.deepEqual(Object.keys(await w.entries()).sort(), ['ctx_new', 'ctx_other'])
    },
    {
      // 请求在途时另一个进程记了一条。
      answer: async () => {
        const state = JSON.parse(await readFile(file, 'utf8'))
        state.entries.ctx_other = other
        await writeFile(file, JSON.stringify(state))
        return undefined
      }
    }
  )
})

test('Y3 命令行失败也计入查询间隔，一轮里连续失败就停', async () => {
  let queries = 0
  await world(
    async (w) => {
      for (let i = 0; i < 5; i += 1) {
        await w.unfinished(`ctx_${i}`)
        await w.subtask(`ctx_${i}`, 'done', later(1))
      }
      await w.round()
      assert.ok(queries <= 2, `一轮查了 ${queries} 次`)
      for (let i = 0; i < 6; i += 1) {
        await w.round()
      }
      assert.equal(queries, 5)
    },
    {
      runOrca: async () => {
        queries += 1
        throw new Error('命令行不可用')
      }
    }
  )
})

test('Y3 命令行卡住时，手动补记和列表都不跟着等', async () => {
  let release = (): void => {}
  const stuck = new Promise<string>((_resolve, reject) => {
    release = () => reject(new Error('超时'))
  })
  await world(
    async (w) => {
      await w.subtask('ctx_old', 'done', PAST)
      await w.round()
      await w.unfinished('ctx_stuck')
      await w.subtask('ctx_stuck', 'done', later(1))
      w.sync.request()
      await sleep(50)
      try {
        assert.ok(await within(2_000, w.sync.backfill(['ctx_old'])), '补记在排队等命令行')
        assert.equal(await w.accepted('ctx_old'), 'plugin:local.task-manager')
        assert.ok(await within(4_000, w.sync.status()), '列表在等命令行')
      } finally {
        release()
      }
    },
    { runOrca: () => stuck }
  )
})

test('G2 不会变的拒绝不每轮重试，重新完成后再试', async () => {
  await world(
    async (w) => {
      await w.round()
      await w.subtask('ctx_new', 'done', later(1))
      await w.round()
      await w.round()
      await w.round()
      assert.equal(w.calls.length, 1)
      await w.subtask('ctx_new', 'done', later(2))
      await w.round()
      assert.equal(w.calls.length, 2)
    },
    { answer: () => ({ ok: false, reason: 'not_awaiting' }) }
  )
})

test('G3 已由本插件记上的再次补记算成功，撤销同理', async () => {
  await world(async (w) => {
    await w.subtask('ctx_old', 'done', PAST)
    await w.round()
    await w.sync.backfill(['ctx_old'])
    assert.deepEqual(await w.sync.backfill(['ctx_old']), { succeeded: ['ctx_old'], failed: [] })
    await w.sync.undo(['ctx_old'])
    assert.deepEqual(await w.sync.undo(['ctx_old']), { succeeded: ['ctx_old'], failed: [] })
    assert.equal(w.calls.length, 2)
  })
})

test('Y4 依据之一被删除后，其余依据都改回也撤销', async () => {
  await world(async (w) => {
    await w.round()
    await w.subtask('ctx_two', 'done', later(1))
    await w.subtask('ctx_two', 'done', later(1), 'b')
    await w.round()
    await w.remove('ctx_two')
    await w.round()
    assert.equal(await w.accepted('ctx_two'), 'plugin:local.task-manager')
    await w.subtask('ctx_two', 'doing', later(2), 'b')
    await w.round()
    assert.equal(await w.accepted('ctx_two'), undefined)
  })
})

test('Y5 同一个数据目录换个写法（大小写、软链接、末尾分隔符）不算别的 Orca', async () => {
  const home = await mkdtemp(join(tmpdir(), 'accept-home-'))
  const saved = process.env.HOME
  process.env.HOME = home
  try {
    const userData = dirname(resolveDataDir({ env: {} }))
    await mkdir(userData, { recursive: true })
    const link = join(home, 'linked')
    await symlink(userData, link)
    const foreign = (path: string): Promise<boolean> => foreignOrca({ ORCA_USER_DATA_PATH: path })
    assert.equal(await foreign(`${userData}/`), false)
    assert.equal(await foreign(link), false)
    if (process.platform !== 'linux') {
      assert.equal(await foreign(join(dirname(userData), 'Orca')), false)
    }
    assert.equal(await foreign(join(dirname(userData), 'orca-dev')), true)
  } finally {
    process.env.HOME = saved
    await rm(home, { recursive: true, force: true })
  }
})

test('G5 找回时只把原本的依据算上：改回后照样撤销', async () => {
  await world(async (w) => {
    await w.round()
    // 交付之前就完成的子任务不是依据。
    await w.subtask('ctx_new', 'done', '2019-01-01T00:00:00.000Z', 'early')
    await w.subtask('ctx_new', 'done', later(1))
    await w.round()
    await rm(join(w.dataDir, ACCEPT_FILE))
    await w.round()
    await w.subtask('ctx_new', 'doing', later(2))
    await w.round()
    assert.equal(await w.accepted('ctx_new'), undefined)
  })
})

test('G8 停用后不再新建记录文件', async () => {
  await world(async (w) => {
    const enabling = w.sync.ensureEnabled(w.dataDir)
    await w.sync.close()
    await enabling
    await assert.rejects(w.entries())
  })
})
