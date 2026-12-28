// 只发一次与重试：黑盒用例难造的部分。
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import {
  DEV,
  SIX_MINUTES,
  commandFailed,
  makeTask,
  moved,
  passed,
  round,
  until,
  withEnv
} from './pass-notify-fixtures'

test('没发出去的满 5 分钟后由定时器自己重试成功', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const notifier = env.notifier()
    env.orca.paused = true
    await round(notifier)
    await round(notifier)
    assert.equal(env.sends.length, 0)
    assert.equal((await env.notice())?.state, 'failed')
    assert.equal((await env.notice())?.reason, 'Bot 已暂停')
    const timer = env.timers.at(-1)!
    assert.ok(timer.ms > 4 * 60_000 && timer.ms <= 5 * 60_000, String(timer.ms))

    env.orca.paused = false
    env.advance(timer.ms)
    timer.run()
    await notifier.settled()
    assert.equal(env.sends.length, 1)
    assert.equal(env.sends[0].chat, 'chat-1')
    assert.equal((await env.notice())?.state, 'sent')
    assert.equal((await env.notice())?.reason, undefined)
    assert.deepEqual((await env.sub()).assignHistory, [], '不记会话')
  })
})

test('两个后台同时跑只发一条', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    await Promise.all([round(env.notifier()), round(env.notifier())])
    assert.equal(env.sends.length, 1)
    assert.equal((await env.notice())?.state, 'sent')
  })
})

test('先占位落盘再发送；占住后中断的不重发，过 5 分钟记为结果不确定', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    // 命令一直不返回，也不放行：相当于发到一半进程没了。
    env.answer(() => new Promise(() => {}))
    env.notifier().request()
    await until(() => env.sends.length === 1)
    assert.equal(env.sends[0].onDisk, 'sending', '发送时占位必须已经落盘')

    const next = env.notifier()
    await round(next)
    assert.equal((await env.notice())?.state, 'sending')
    env.advance(SIX_MINUTES)
    await round(next)
    assert.equal((await env.notice())?.state, 'unsure')
    assert.equal(env.sends.length, 1)
  })
})

test('重试前子任务已退回则作废，之后手动改成已完成也不发', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const notifier = env.notifier()
    env.orca.paused = true
    await round(notifier)
    env.orca.paused = false
    await env.put(moved((await env.store.read()).tasks[0], 'doing'))
    env.advance(SIX_MINUTES)
    await round(notifier)
    assert.equal((await env.notice())?.state, 'void')
    await env.put(moved((await env.store.read()).tasks[0], 'done'))
    await round(notifier)
    assert.equal(env.sends.length, 0)
  })
})

test('不是默认数据目录的 Orca 不发', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    delete process.env.ORCA_TASK_MANAGER_DATA_DIR
    process.env.ORCA_USER_DATA_PATH = join(env.dir, 'orca-dev')
    await round(env.notifier())
    assert.equal(env.sends.length, 0)
    assert.equal((await env.notice())?.state, 'pending')
  })
})

test('派发编号包含续派继承的', async () => {
  await withEnv(passed(makeTask({ dispatches: ['ctx_first'] })), async (env) => {
    const relation = (dispatchId: string, followUpDispatchId = ''): unknown => ({
      dispatchId,
      recordedAt: 1,
      parentOrcaSessionId: 'elsewhere',
      followUpDispatchId
    })
    await writeFile(
      join(env.dir, 'relations.json'),
      JSON.stringify({ relations: [relation('ctx_first', 'ctx_again'), relation('ctx_again')] })
    )
    await round(env.notifier())
    assert.ok(env.sends[0].body.includes('关联派发：'), env.sends[0].body)
    assert.ok(env.sends[0].body.includes('ctx_again'), env.sends[0].body)
  })
})

test('旧版插件的改动和回写命令读写时保留通知记录', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    env.answer(() => {
      throw commandFailed('connection lost')
    })
    env.orca.chats = []
    await round(env.notifier())
    const before = (await env.sub()).activity.at(-1)
    assert.equal(before?.notice?.state, 'unsure')
    const cli = join(import.meta.dirname, '..', '..', 'bin', 'task.mjs')
    await new Promise<void>((resolve, reject) => {
      execFile(
        process.execPath,
        [cli, 'progress', 'T-1.1', '--note', '已合并', '--by', DEV],
        { env: { ...process.env } },
        (error) => (error ? reject(error) : resolve())
      )
    })
    // 插件改状态只追加记录，原条目原样带着。
    await env.put(moved((await env.store.read()).tasks[0], 'doing'))
    const kept = (await env.sub()).activity.find((entry) => entry.notice)
    assert.deepEqual(kept, before)
    assert.ok((await readFile(join(env.dir, 'tasks.json'), 'utf8')).includes('"schemaVersion": 2'))
  })
})
