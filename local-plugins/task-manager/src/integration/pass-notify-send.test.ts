// 发到哪个会话、命令失败时怎么认。orca 命令是替身。
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { CACHE_FILE } from './dispatch-reader'
import {
  OK,
  commandFailed,
  hangFirst,
  makeTask,
  passed,
  round,
  until,
  withEnv
} from './pass-notify-fixtures'
import {
  deliver as deliverAt,
  locate,
  sendNotice,
  type NoticeMessage,
  type OrcaRunner
} from './pass-notify-send'
import { readRouting } from './routing-reader'

/** 只有父任务指派的会话可试。 */
const route = {
  candidates: [{ chat: 'chat-1', to: '', gone: '原会话没了' }],
  missing: null,
  assigned: true
}
const message: NoticeMessage = { bot: 'Dev Bot', route, title: 't', body: 'b' }
const MAIN = { state: 'sent', detour: '发到主会话：原会话没了' }
const GONE = 'Dev Bot has no chat chat-1, so pick one that exists'

/** 带 --chat 的发送按 error 失败，查询照常。 */
function failing(error: Error, chats: (string | null)[]): OrcaRunner {
  return () => async (args) => {
    if (args[0] === 'bot') {
      const result =
        args[1] === 'list' ? { bots: [{ name: 'Dev Bot' }] } : { chats: [{ id: 'chat-1' }] }
      return JSON.stringify({ ok: true, result })
    }
    const chat = args.includes('--chat') ? args[args.indexOf('--chat') + 1] : null
    chats.push(chat)
    if (chat !== null) {
      throw error
    }
    return OK
  }
}

const deliver = (runOrca: OrcaRunner, halted = (): boolean => false) =>
  sendNotice({ key: 'T-1.1', message }, { runOrca, log: () => {}, halted, onSend: () => {} })

test('has no chat 在错误说明里或只在标准输出的 JSON 里都认得出', async () => {
  const inMessage = new Error(GONE)
  const inStdout = Object.assign(new Error('Command failed: orca'), {
    stdout: JSON.stringify({ ok: false, error: { message: GONE } })
  })
  for (const error of [inMessage, inStdout]) {
    const chats: (string | null)[] = []
    assert.deepEqual(await deliver(failing(error, chats)), MAIN)
    assert.deepEqual(chats, ['chat-1', null])
  }
})

// 运行时的原话（session-recipient.ts）；编号是 /clear 之后的，和传入的不同。
const CLOSED = 'Agent session 7f3a9c has ended: its chat was closed. No message was sent.'
const stdoutOnly = (message: string): Error =>
  Object.assign(new Error('Command failed: orca'), {
    stdout: JSON.stringify({ ok: false, error: { message } })
  })

test('查完之后原会话被关闭：改发主会话；原文在错误说明里或只在标准输出的 JSON 里都认', async () => {
  for (const error of [new Error(CLOSED), stdoutOnly(CLOSED)]) {
    const chats: (string | null)[] = []
    assert.deepEqual(await deliver(failing(error, chats)), MAIN)
    assert.deepEqual(chats, ['chat-1', null])
  }
})

test('其他拒绝不改发，仍是结果不确定', async () => {
  for (const text of [
    'Agent session chat-1 is a structured worker whose worker identity this host no longer has, so it can never read that mail. No message was sent.',
    'Agent session chat-1 cannot be verified: this Orca is not running its agent-session host. No message was sent.',
    'Agent session chat-1 runs on another host; mail reaches a session only on the host that runs it. Send from that host. No message was sent.'
  ]) {
    const chats: (string | null)[] = []
    assert.deepEqual(await deliver(failing(stdoutOnly(text), chats)), { state: 'unsure' })
    assert.deepEqual(chats, ['chat-1'])
  }
})

test('没发出去的原因：在错误说明里或只在标准输出的 JSON 里都取得到', async () => {
  const inStdout = Object.assign(new Error('Command failed: orca'), {
    stdout: JSON.stringify({ ok: false, error: { message: 'Bots are turned off' } })
  })
  for (const error of [new Error('Bots are turned off'), inStdout]) {
    const run: OrcaRunner = () => async () => {
      throw error
    }
    assert.deepEqual(await deliver(run), { state: 'failed', reason: 'Bots are turned off' })
  }
})

test('别的错误不改发；第一步之后已停用的不发第二步', async () => {
  const other: (string | null)[] = []
  const result = await deliver(failing(new Error('connection lost'), other))
  assert.equal(result.state, 'unsure')
  assert.deepEqual(other, ['chat-1'])

  const chats: (string | null)[] = []
  const halted = (): boolean => chats.length > 0
  assert.equal((await deliver(failing(new Error(GONE), chats), halted)).state, 'failed')
  assert.deepEqual(chats, ['chat-1'])
})

test('改发主会话时又出错：结果不确定，不重发', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    env.answer((sent) => {
      throw commandFailed(sent.chat === null ? 'connection lost' : GONE)
    })
    const notifier = env.notifier()
    await round(notifier)
    env.advance(6 * 60_000)
    await round(notifier)
    assert.deepEqual(
      env.sends.map((sent) => sent.chat),
      ['chat-1', null]
    )
    assert.equal((await env.notice())?.state, 'unsure')
  })
})

test('停用后正在发的那一条答复没有会话时不发起第二步', async () => {
  await withEnv(passed(makeTask()), async (env) => {
    const hung = hangFirst(env)
    const notifier = env.notifier()
    notifier.request()
    await until(() => env.sends.length === 1)
    const closing = notifier.close()
    hung.fail(commandFailed(GONE))
    await closing
    assert.equal(env.sends.length, 1)
    assert.equal((await env.notice())?.state, 'failed')
  })
})

/** 原会话不在可收消息的列表里，--all 里是给定的这一行。 */
function closedChat(row: Record<string, unknown> | null, calls: string[][]): OrcaRunner {
  return () => async (args) => {
    calls.push(args)
    if (args[0] !== 'bot') {
      return OK
    }
    const chats = args.includes('--all') && row ? [row] : []
    const result = args[1] === 'list' ? { bots: [{ name: 'Dev Bot' }] } : { chats }
    return JSON.stringify({ ok: true, result })
  }
}

const sendArgs = (calls: string[][]): string[][] => calls.filter((args) => args[1] === 'send')

test('原会话暂时查不清的算确定没发出去，不改发主会话', async () => {
  const calls: string[][] = []
  const row = { id: 'chat-1', closed: true, reason: 'unverifiable' }
  assert.deepEqual(await deliver(closedChat(row, calls)), {
    state: 'failed',
    reason: '暂时查不到原会话的状态'
  })
  assert.equal(sendArgs(calls).length, 0)
})

test('已结束、在别的主机、旧宿主没给原因、列表里没有的改发主会话', async () => {
  const closed = { id: 'chat-1', closed: true }
  const rows = [{ ...closed, reason: 'ended' }, { ...closed, reason: 'other-host' }, closed, null]
  for (const row of rows) {
    const calls: string[][] = []
    assert.deepEqual(await deliver(closedChat(row, calls)), MAIN)
    assert.equal(sendArgs(calls).length, 1)
    assert.ok(!sendArgs(calls)[0].includes('--chat'))
  }
})

test('没有当初指派的会话：不查会话列表，发主会话', async () => {
  const calls: string[][] = []
  const result = await sendNotice(
    {
      key: 'T-1.1',
      message: { ...message, route: { candidates: [], missing: null, assigned: false } }
    },
    { runOrca: closedChat(null, calls), log: () => {}, halted: () => false, onSend: () => {} }
  )
  assert.deepEqual(result, { state: 'sent', detour: '发到主会话：没有当初指派的会话' })
  assert.ok(calls.every((args) => args[1] !== 'chats' && !args.includes('--chat')))
})

/** 一个派发会话、一个子任务指派会话、一个父任务指派会话。 */
const full = {
  candidates: [
    { chat: 'd', to: '', gone: '派出的没了' },
    { chat: 's', to: '发到子任务指派的会话', gone: '子的没了' },
    { chat: 'p', to: '发到父任务指派的会话', gone: '父的没了' }
  ],
  missing: null,
  assigned: true
}

/** 能收消息的是 open；unsure 里的暂时查不清；gone 里的查时还在、发送时才没了。 */
function orcaWith(
  state: { open: string[]; unsure?: string[]; gone?: string[] },
  calls: string[][] = []
) {
  return async (args: string[]): Promise<string> => {
    calls.push(args)
    const chat = args.includes('--chat') ? args[args.indexOf('--chat') + 1] : null
    if (args[0] !== 'bot') {
      if (chat !== null && state.gone?.includes(chat)) {
        throw commandFailed(`Dev Bot has no chat ${chat}`)
      }
      return OK
    }
    const hidden = args.includes('--all') ? (state.unsure ?? []) : []
    const chats = [
      ...state.open.map((id) => ({ id })),
      ...hidden.map((id) => ({ id, closed: true, reason: 'unverifiable' }))
    ]
    const result = args[1] === 'list' ? { bots: [{ name: 'Dev Bot' }] } : { chats }
    return JSON.stringify({ ok: true, result })
  }
}

const through = async (run: ReturnType<typeof orcaWith>, halted = (): boolean => false) =>
  deliverAt(run, { ...message, route: full }, await locate(run, { bot: 'Dev Bot', route: full }), {
    halted,
    onError: () => {}
  })
const sentTo = (calls: string[][]): (string | null)[] =>
  sendArgs(calls).map((args) => (args.includes('--chat') ? args[args.indexOf('--chat') + 1] : null))

test('依次退回并写明跳过的原因；列表最多各查一次', async () => {
  for (const [open, chat, detour] of [
    [['d', 's', 'p'], 'd', undefined],
    [['s', 'p'], 's', '发到子任务指派的会话：派出的没了'],
    [['p'], 'p', '发到父任务指派的会话：派出的没了，子的没了'],
    [[], null, '发到主会话：派出的没了，子的没了，父的没了']
  ] as const) {
    const calls: string[][] = []
    const place = await locate(orcaWith({ open: [...open] }, calls), {
      bot: 'Dev Bot',
      route: full
    })
    assert.deepEqual([place.chat, place.detour], [chat, detour])
    assert.equal(calls.length, chat === 'd' ? 2 : 3)
  }
})

test('轮到的会话查不清时不发；排在能用的后面的不影响', async () => {
  const state = { open: ['p'], unsure: ['s'] }
  await assert.rejects(locate(orcaWith(state), { bot: 'Dev Bot', route: full }), /暂时查不到/)
  const place = await locate(orcaWith({ open: ['d'], unsure: ['s'] }), {
    bot: 'Dev Bot',
    route: full
  })
  assert.equal(place.chat, 'd')
})

test('发送时才没了接着试下一个；轮到查不清的就停；停用后不再发', async () => {
  const calls: string[][] = []
  const gone = { open: ['d', 's', 'p'], gone: ['d', 's'] }
  assert.deepEqual(await through(orcaWith(gone, calls)), {
    state: 'sent',
    detour: '发到父任务指派的会话：派出的没了，子的没了'
  })
  assert.deepEqual(sentTo(calls), ['d', 's', 'p'])

  const stuck: string[][] = []
  const unsure = { open: ['d'], unsure: ['s'], gone: ['d'] }
  assert.equal((await through(orcaWith(unsure, stuck))).state, 'failed')
  assert.deepEqual(sentTo(stuck), ['d'])

  const stopped: string[][] = []
  const halted = (): boolean => sentTo(stopped).length > 0
  assert.equal((await through(orcaWith(gone, stopped), halted)).state, 'failed')
  assert.deepEqual(sentTo(stopped), ['d'])
})

test('定会话用的续派关系按派发缓存补齐；记录读不出来为 null', async () => {
  await withEnv(makeTask(), async (env) => {
    const file = join(env.dir, 'relations.json')
    const rows = ['d1', 'd2'].map((dispatchId) => ({ dispatchId, recordedAt: 1 }))
    await writeFile(file, JSON.stringify({ relations: rows }))
    const cache = { dispatches: { d2: { title: '', followUpOf: 'd1' } } }
    await writeFile(join(env.dir, CACHE_FILE), JSON.stringify(cache))
    assert.equal((await readRouting(env.dir)).routing![0].followUpDispatchId, 'd2')
    await writeFile(file, '{')
    assert.deepEqual(await readRouting(env.dir), { relations: [], routing: null })
  })
})
