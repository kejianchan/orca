// 联动的状态机不变量：执行记录与标记造在临时数据目录里，跑真实的联动与完成门槛。
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import type { Task, TaskStatus } from '../domain/task-model'
import { applyRelease } from '../domain/task-release'
import { applyPatch } from '../domain/task-rules'
import { createTaskFileStore } from '../storage/task-file-store'
import {
  PRODUCT_A,
  PRODUCT_B,
  registrationOf,
  writeFakeRun
} from '../storage/task-cli-gate.fixture'
import { LINK_FILE, createLinker, linkAcceptance } from './acceptance-link'
import { writeManual } from './acceptance-manual-store'

const SINCE = '2026-12-01T00:00:00.000Z'
const CREATED = '2026-12-20T00:00:00.000Z'

type Item = { status: TaskStatus; own?: boolean }

function makeTask(parent: Item & { needsRelease?: boolean }, subs: Item[] = []): Task {
  const base = { createdAt: CREATED, updatedAt: CREATED, activity: [], assignee: null }
  return {
    ...base,
    id: 't',
    key: 'T-1',
    title: 'x',
    source: '',
    description: '',
    priority: 'medium',
    status: parent.status,
    planDate: null,
    dueDate: null,
    labels: [],
    assignHistory: [],
    needsRelease: parent.needsRelease,
    acceptance: parent.own ? registrationOf() : null,
    subtasks: subs.map((sub, index) => ({
      ...base,
      id: `s${index + 1}`,
      key: `T-1.${index + 1}`,
      title: 'x',
      description: '',
      status: sub.status,
      stage: null,
      assignHistory: [],
      progress: null,
      dispatches: [],
      acceptance: sub.own ? registrationOf() : null
    }))
  }
}

async function setup(task: Task, since = SINCE) {
  const dir = await mkdtemp(join(tmpdir(), 'acc-link-'))
  const store = createTaskFileStore({ dataDir: dir })
  await writeFile(join(dir, LINK_FILE), JSON.stringify({ since }))
  await store.transact(() => ({
    data: { schemaVersion: 2, nextSeq: 2, tasks: [task] },
    result: null
  }))
  let runs = 0
  const logs: string[] = []
  // 与后台一样跨轮保留结论缓存：新执行、改标后必须失效。
  const cache = new Map()
  const latest = async (): Promise<Task> => (await store.read()).tasks[0]
  return {
    dir,
    store,
    logs,
    latest,
    link: () =>
      linkAcceptance(
        store,
        (message) => logs.push(message),
        () => false,
        cache
      ),
    /** 状态依次为父任务、各子任务。 */
    statuses: async () => {
      const t = await latest()
      return [t.status, ...(t.subtasks ?? []).map((s) => s.status)].join(' ')
    },
    /** 一次跑完的面板验收（T1、T2），时间按调用顺序递增。 */
    run: (itemId: string, extra: Partial<Parameters<typeof writeFakeRun>[1]> = {}) => {
      runs += 1
      const at = new Date(Date.now() + runs * 5).toISOString()
      return writeFakeRun(dir, {
        taskId: 't',
        itemId,
        runId: `acc-${runs}`,
        startedAt: at,
        ...extra
      })
    },
    mark: async (
      itemId: string,
      marks: Record<string, 'passed' | 'failed'>,
      manualOnly = false
    ) => {
      const { ref, products } = registrationOf()
      const at = new Date(Date.now() + 1).toISOString()
      const registration = {
        ref,
        products,
        manual: ['M1', 'M2'],
        ...(manualOnly ? { manualOnly: true } : {}),
        marks: Object.fromEntries(
          Object.entries(marks).map(([id, status]) => [id, { status, reason: '', by: '主人', at }])
        )
      }
      await writeManual(dir, itemId, () => ({
        registrations: [registration]
      }))
    },
    close: () => rm(dir, { recursive: true, force: true })
  }
}

const FAIL = { statuses: { T1: 'passed', T2: 'failed' }, outcome: 'FAIL', code: 1 }
const later = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30))

test('子任务自己的登记：通过改为已完成；失败只退回待验收；停止、没跑成不动；取消的不动', async () => {
  const t = await setup(
    makeTask({ status: 'doing' }, [
      { status: 'todo', own: true },
      { status: 'doing', own: true },
      { status: 'review', own: true },
      { status: 'review', own: true },
      { status: 'review', own: true },
      { status: 'cancelled', own: true }
    ])
  )
  try {
    await t.run('s1')
    await t.run('s2', FAIL)
    await t.run('s3', FAIL)
    await t.run('s4', { stopped: true })
    await t.run('s5', { statuses: null, code: 1 })
    await t.run('s6')
    await later()
    assert.equal(await t.link(), 1)
    assert.equal(await t.statuses(), 'doing done doing doing review review cancelled')
    const [done, , failed] = (await t.latest()).subtasks ?? []
    assert.equal(done.activity.length, 1)
    assert.equal(done.activity[0].by, '主人')
    assert.equal(done.activity[0].note, '验收用例全部通过，自动改为已完成')
    assert.equal(done.activity[0].link?.kind, 'passed')
    assert.equal(failed.activity[0].note, '验收未通过（T2），自动退回进行中')

    // 没有变化不写文件。
    const text = await readFile(join(t.dir, 'tasks.json'), 'utf8')
    assert.equal(await t.link(), null)
    assert.equal(await readFile(join(t.dir, 'tasks.json'), 'utf8'), text)

    // 重跑通过：退回的也能完成。
    await t.run('s3')
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'doing done doing done review review cancelled')
  } finally {
    await t.close()
  }
})

test('人工用例：没标完不动，失败退回，改标恢复待验收，全过完成，再标失败连父任务退回', async () => {
  const t = await setup(
    makeTask({ status: 'review', own: true, needsRelease: true }, [{ status: 'review', own: true }])
  )
  const manual = { manual: ['M1', 'M2'] }
  try {
    await t.run('t', { runId: 'acc-parent' })
    await t.run('s1', manual)
    await later()
    assert.equal(await t.link(), null)

    await t.mark('s1', { M1: 'failed' })
    await t.link()
    assert.equal(await t.statuses(), 'review doing')

    await later()
    await t.mark('s1', { M1: 'passed' })
    await t.link()
    assert.equal(await t.statuses(), 'review review')
    assert.equal((await t.latest()).subtasks?.[0].activity.at(-1)?.link?.kind, 'recovered')

    await later()
    await t.mark('s1', { M1: 'passed', M2: 'passed' })
    await t.link()
    assert.equal(await t.statuses(), 'release done')

    await later()
    await t.mark('s1', { M1: 'passed', M2: 'failed' })
    await t.link()
    assert.equal(await t.statuses(), 'doing doing')
    assert.equal(
      (await t.latest()).activity.at(-1)?.note,
      '子任务 T-1.1 验收未通过，自动退回进行中'
    )
  } finally {
    await t.close()
  }
})

test('借用父任务登记：通过只改待验收的；父任务等子任务都完成；失败只退父任务', async () => {
  const t = await setup(
    makeTask({ status: 'review', own: true }, [{ status: 'review' }, { status: 'doing' }])
  )
  try {
    await t.run('t')
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'review done doing')

    await t.run('t', FAIL)
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'doing done doing')
  } finally {
    await t.close()
  }
})

test('手动改回、启用之前的结果、换了登记都不改；子任务刚完成才让父任务完成', async () => {
  const t = await setup(makeTask({ status: 'review', own: true }, [{ status: 'doing' }]))
  try {
    await t.run('t')
    await later()
    assert.equal(await t.link(), null)
    const finishSub = async (status: TaskStatus): Promise<void> => {
      await later()
      const task = await t.latest()
      const now = new Date().toISOString()
      const sub = task.subtasks![0]
      const entry = { at: now, by: '主人', action: 'status' as const, note: '' }
      const activity = [...sub.activity, { ...entry, from: sub.status, to: status }]
      await t.store.transact((data) => ({
        data: { ...data, tasks: [{ ...task, subtasks: [{ ...sub, status, activity }] }] },
        result: null
      }))
    }
    await finishSub('done')
    await t.link()
    assert.equal(await t.statuses(), 'done done')

    await later()
    await t.store.transact((data) => {
      const applied = applyPatch(data.tasks[0], { status: 'review' }, new Date().toISOString())
      return { data: applied.ok ? { ...data, tasks: [applied.task] } : null, result: null }
    })
    assert.equal(await t.link(), null)

    // 手动改的完成不会被新的失败退回。
    await t.store.transact((data) => {
      const applied = applyPatch(data.tasks[0], { status: 'done' }, new Date().toISOString())
      return { data: applied.ok ? { ...data, tasks: [applied.task] } : null, result: null }
    })
    await later()
    await t.run('t', FAIL)
    await later()
    assert.equal(await t.link(), null)
    assert.equal(await t.statuses(), 'done done')
  } finally {
    await t.close()
  }

  const old = await setup(makeTask({ status: 'review', own: true }), '2099-01-01T00:00:00.000Z')
  const changed = await setup({
    ...makeTask({ status: 'review', own: true }),
    acceptance: registrationOf(PRODUCT_B)
  })
  try {
    await old.run('t')
    await changed.run('t', { product: PRODUCT_A })
    await later()
    assert.equal(await old.link(), null)
    assert.equal(await changed.link(), null)
  } finally {
    await old.close()
    await changed.close()
  }
})

test('只有人工用例：全部通过即完成；同时触发多次只写一条；启用时间坏了按当前重记', async () => {
  const t = await setup(makeTask({ status: 'todo', own: true }))
  try {
    await later()
    await t.mark('t', { M1: 'passed', M2: 'passed' }, true)
    await Promise.all([t.link(), t.link(), t.link()])
    assert.equal(await t.statuses(), 'done')
    assert.equal((await t.latest()).activity.length, 1)

    await writeFile(join(t.dir, LINK_FILE), 'broken')
    await t.link()
    const { since } = JSON.parse(await readFile(join(t.dir, LINK_FILE), 'utf8'))
    assert.equal(Date.now() - Date.parse(since) < 5000, true)
    assert.deepEqual(t.logs, [])
  } finally {
    await t.close()
  }
})

test('正在重跑、被停止、换登记不恢复；发版登记过的不退；没登记的父任务与借用的待处理不动', async () => {
  const t = await setup(
    makeTask({ status: 'review' }, [
      { status: 'review', own: true },
      { status: 'review', own: true }
    ])
  )
  let rerun: ReturnType<typeof spawn> | undefined
  try {
    const manual = { manual: ['M1'] }
    await t.run('s1', { ...FAIL, ...manual })
    await t.run('s2', { ...FAIL, ...manual })
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'review doing doing')

    // s1 重跑中（进程活着、命令行带执行编号），s2 重跑被停止。
    rerun = spawn('node', ['-e', 'setTimeout(() => {}, 30000)', 'acc-running'], {
      detached: true,
      stdio: 'ignore'
    })
    await t.run('s1', { ...manual, runId: 'acc-running', pid: rerun.pid, code: undefined })
    await t.run('s2', { ...manual, stopped: true })
    await later()
    assert.equal(await t.link(), null)

    // 换了登记：旧的失败退回不再因新登记的结果恢复。
    const task = await t.latest()
    const subtasks = task.subtasks!.map((sub) => ({
      ...sub,
      acceptance: registrationOf(PRODUCT_B)
    }))
    await t.store.transact((data) => ({
      data: { ...data, tasks: [{ ...task, subtasks }] },
      result: null
    }))
    await t.run('s2', { ...manual, product: PRODUCT_B })
    await later()
    assert.equal(await t.link(), null)
    assert.equal(await t.statuses(), 'review doing doing')
  } finally {
    rerun?.kill('SIGKILL')
    await t.close()
  }

  const released = await setup(
    makeTask({ status: 'review', own: true, needsRelease: true }, [{ status: 'done' }])
  )
  const borrowed = await setup(makeTask({ status: 'doing', own: true }, [{ status: 'todo' }]))
  try {
    await released.run('t')
    await borrowed.run('t')
    await later()
    await released.link()
    assert.equal(await released.statuses(), 'release done')
    await released.store.transact((data) => {
      const applied = applyRelease(data.tasks[0], new Date().toISOString())
      return { data: applied.ok ? { ...data, tasks: [applied.task] } : null, result: null }
    })
    await released.run('t', FAIL)
    await later()
    assert.equal(await released.link(), null)
    assert.equal(await released.statuses(), 'done done')
    assert.equal(await borrowed.link(), null)
    assert.equal(await borrowed.statuses(), 'doing todo')
  } finally {
    await released.close()
    await borrowed.close()
  }
})

test('没登记的父任务随子任务完成；改回后等再次完成；联动完成的子任务失败时一起退回', async () => {
  const t = await setup(makeTask({ status: 'doing' }, [{ status: 'review', own: true }]))
  const released = await setup(
    makeTask({ status: 'todo', needsRelease: true }, [{ status: 'review', own: true }])
  )
  try {
    await t.run('s1')
    await released.run('s1')
    await later()
    await released.link()
    assert.equal(await released.statuses(), 'release done')

    await t.link()
    assert.equal(await t.statuses(), 'done done')
    const parent = await t.latest()
    assert.equal(parent.activity.length, 1)
    assert.equal(parent.activity[0].note, '子任务已全部完成，自动改为已完成')
    assert.deepEqual(parent.activity[0].link, { kind: 'passed', registered: '' })
    assert.equal(await t.link(), null)

    await later()
    await t.run('s1', FAIL)
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'doing doing')

    await later()
    await t.run('s1')
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'done done')

    // 主人改回后不被旧的完成覆盖，手动完成的也不随子任务退回。
    await later()
    for (const status of ['doing', 'done'] as const) {
      await t.store.transact((data) => {
        const applied = applyPatch(data.tasks[0], { status }, new Date().toISOString())
        return { data: applied.ok ? { ...data, tasks: [applied.task] } : null, result: null }
      })
      assert.equal(await t.link(), null)
    }
    await later()
    await t.run('s1', FAIL)
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'done doing')

    // Bot 交付回写「待验收」：只跳过交付回写和联动完成，主人改回、发版、连带退回仍挡得住。
    const write = async (on: typeof t, status: TaskStatus, by: string): Promise<void> => {
      await later()
      await on.store.transact((data) => {
        const applied = applyPatch(data.tasks[0], { status }, new Date().toISOString(), by)
        return { data: applied.ok ? { ...data, tasks: [applied.task] } : null, result: null }
      })
    }
    const finishSub = async (): Promise<void> => {
      await later()
      await t.run('s1', FAIL)
      await later()
      await t.link()
      await later()
      await t.run('s1')
      await later()
      await t.link()
    }
    // 主人改回后 Bot 回写不算数，子任务再次完成才完成。
    await write(t, 'doing', '主人')
    await write(t, 'review', 'Bot')
    assert.equal(await t.link(), null)
    await finishSub()
    assert.equal(await t.statuses(), 'done done')

    // 自动完成后 Bot 回写：再完成一次，不循环。
    await write(t, 'review', 'Bot')
    assert.equal(await t.link(), 1)
    assert.equal(await t.statuses(), 'done done')
    assert.equal(await t.link(), null)

    // 连带退回后 Bot 回写、子任务没再完成。
    await later()
    await t.run('s1', FAIL)
    await later()
    await t.link()
    assert.equal(await t.statuses(), 'doing doing')
    await write(t, 'review', 'Bot')
    assert.equal(await t.link(), null)

    // 子任务都完成后 Bot 才回写。
    const delivered = await setup(makeTask({ status: 'doing' }, [{ status: 'review', own: true }]))
    try {
      await delivered.run('s1')
      await later()
      // 子任务先完成、父任务还没联动时 Bot 回写：晚于子任务完成也不挡。
      const task = await delivered.latest()
      const at = new Date().toISOString()
      const entry = { at, by: '主人', action: 'status' as const, note: '' }
      const sub = task.subtasks![0]
      const activity = [{ ...entry, from: 'review', to: 'done' }]
      await delivered.store.transact((data) => ({
        data: { ...data, tasks: [{ ...task, subtasks: [{ ...sub, status: 'done', activity }] }] },
        result: null
      }))
      await write(delivered, 'review', 'Bot')
      await delivered.link()
      assert.equal(await delivered.statuses(), 'done done')
    } finally {
      await delivered.close()
    }

    // 发版登记过的不变回待发布。
    await released.store.transact((data) => {
      const applied = applyRelease(data.tasks[0], new Date().toISOString())
      return { data: applied.ok ? { ...data, tasks: [applied.task] } : null, result: null }
    })
    await write(released, 'review', 'Bot')
    assert.equal(await released.link(), null)
    assert.equal(await released.statuses(), 'review done')

    // 启用时间之前的子任务完成仍不算。
    await writeFile(join(t.dir, LINK_FILE), JSON.stringify({ since: '2099-01-01T00:00:00.000Z' }))
    assert.equal(await t.link(), null)
  } finally {
    await t.close()
    await released.close()
  }

  const cancelled = await setup(makeTask({ status: 'doing' }, [{ status: 'cancelled' }]))
  try {
    assert.equal(await cancelled.link(), null)
  } finally {
    await cancelled.close()
  }
})

test('启用时间在将来时标记不起作用；关闭后不再写，换目录后不动旧目录', async () => {
  const t = await setup(makeTask({ status: 'todo', own: true }), '2099-01-01T00:00:00.000Z')
  try {
    await t.mark('t', { M1: 'passed', M2: 'passed' }, true)
    assert.equal(await t.link(), null)

    await writeFile(join(t.dir, LINK_FILE), JSON.stringify({ since: SINCE }))
    const closed = createLinker({ log: () => {}, onChanged: () => {} })
    closed.use(t.store)
    closed.request()
    await closed.close()
    const moved = createLinker({ log: () => {}, onChanged: () => {} })
    moved.use(t.store)
    moved.request()
    moved.use(createTaskFileStore({ dataDir: join(t.dir, 'other') }))
    await moved.settled()
    assert.equal(await t.statuses(), 'todo')
    await moved.close()
  } finally {
    await t.close()
  }
})
