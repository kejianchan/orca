// 命令不答复与停用：队列不堵、停用不卡、迟到答复不重发。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { CLOSE_WAIT_MS, SEND_TIMEOUT_MS } from './pass-notify'
import {
  OK,
  SIX_MINUTES,
  commandFailed,
  hangFirst,
  makeTask,
  passed,
  pause,
  round,
  states,
  twoPassed,
  until,
  withEnv
} from './pass-notify-fixtures'

test('停用时正在发的那一条记完结果，之后不再开始新的发送', async () => {
  await withEnv(twoPassed(), async (env) => {
    const hung = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await until(() => env.sends.length === 1)
    const closing = notifier.close()
    hung.reply(OK)
    await closing
    assert.deepEqual(await states(env.store), ['sent', 'pending'])
    await round(notifier)
    assert.equal(env.sends.length, 1)
  })
})

test('发送 2 分钟没答复记为结果不确定、后面的照常发；迟到的已发出只更正记录不重发', async () => {
  await withEnv(twoPassed(), async (env) => {
    const hung = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await env.fire(SEND_TIMEOUT_MS)
    await notifier.settled()
    assert.deepEqual(await states(env.store), ['unsure', 'sent'])
    assert.equal(env.sends.length, 2)

    hung.reply(OK)
    await pause()
    await round(notifier)
    assert.deepEqual(await states(env.store), ['sent', 'sent'])
    assert.equal(env.sends.length, 2)
  })
})

test('超时之后才说没有这个会话的，不再改发主会话', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const hung = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await env.fire(SEND_TIMEOUT_MS)
    await notifier.settled()
    hung.fail(commandFailed('Dev Bot has no chat chat-1'))
    await pause()
    await notifier.settled()
    assert.equal(env.sends.length, 1)
    assert.equal((await env.notice())?.state, 'unsure')
  })
})

test('查 Bot 2 分钟没答复算确定没发出去，迟到的查询结果不再发', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    let release = (): void => {}
    env.orca.query = () => new Promise<void>((resolve) => (release = resolve))
    const notifier = env.notifier()
    notifier.request()
    await env.fire(SEND_TIMEOUT_MS)
    await notifier.settled()
    env.orca.query = () => {}
    release()
    await pause()
    assert.equal(env.sends.length, 0)
    assert.equal((await env.notice())?.state, 'failed')
  })
})

test('停用不被不答复的命令卡住；放手后的迟到答复不写文件、不改发，之后也不重发', async () => {
  await withEnv(twoPassed(), async (env) => {
    const hung = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await until(() => env.sends.length === 1)
    const closing = notifier.close()
    await env.fire(CLOSE_WAIT_MS)
    await closing
    const text = await readFile(join(env.dir, 'tasks.json'), 'utf8')

    hung.fail(commandFailed('Dev Bot has no chat chat-1'))
    await pause()
    await notifier.settled()
    assert.equal(env.sends.length, 1)
    assert.equal(await readFile(join(env.dir, 'tasks.json'), 'utf8'), text)
    env.advance(SIX_MINUTES)
    await round(env.notifier())
    assert.deepEqual(await states(env.store), ['unsure', 'sent'])
    assert.equal(env.sends.length, 2)
  })
})

test('超时之后才停用：迟到的已发出不再写文件', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const hung = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await env.fire(SEND_TIMEOUT_MS)
    await notifier.settled()
    await notifier.close()
    hung.reply(OK)
    await pause()
    await notifier.settled()
    assert.equal((await env.notice())?.state, 'unsure')
  })
})
