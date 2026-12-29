// 验收通过通知与打回修复共用：经 orca 命令行先只读查 Bot 和会话，再按 ChatRoute 的顺序
// 发到第一个能收消息的会话，都没有就发 Bot 的主会话。不新开会话。不读写数据文件。
import type { ChatCandidate, ChatRoute } from '../domain/chat-route'
import { isRecord } from '../type-guards'
import { describeFailure, firstLine, listBots, type RunOrca } from './orca-cli'

/** 每次用时取；发送命令单独给更长的超时。 */
export type OrcaRunner = (options?: { timeoutMs?: number }) => RunOrca

/** 验收通过通知用：通知模块自己 2 分钟就不等了；命令留得更久，迟到的「已发出」才能更正记录。 */
const SEND_COMMAND_TIMEOUT_MS = 3 * 60_000
const SENDER = 'task-manager-plugin'
const REASON_MAX = 100

export type NoticeMessage = {
  bot: string
  route: ChatRoute
  title: string
  body: string
}

export type Delivery =
  | { state: 'sent'; detour?: string }
  | { state: 'unsure' }
  /** 确定没发出去。 */
  | { state: 'failed'; reason: string }

type Options = {
  runOrca: OrcaRunner
  log: (message: string) => void
  /** 为真后不再发起发送命令。 */
  halted: () => boolean
  /** 第一次发起发送命令前调用。 */
  onSend: () => void
}

/** 命令失败的说明：可能在 Error 的说明里，也可能只在标准输出的 JSON 里。 */
function failureTexts(error: unknown): string[] {
  const stdout = isRecord(error) && typeof error.stdout === 'string' ? error.stdout : ''
  const message = error instanceof Error ? error.message : String(error)
  return [describeFailure(stdout), message].filter((text) => text !== '')
}

export const reasonOf = (error: unknown): string =>
  firstLine(failureTexts(error)[0] ?? 'orca 命令执行失败').slice(0, REASON_MAX)

/** --json 的答复；ok 不为 true 时抛错。 */
function resultOf(stdout: string): unknown {
  const parsed: unknown = JSON.parse(stdout)
  if (!isRecord(parsed) || parsed.ok !== true) {
    throw new Error(describeFailure(stdout) || 'orca 返回失败')
  }
  return parsed.result
}

/** `bot chats` 的行；不带 --all 时只列能收消息的。 */
async function chatRows(
  run: RunOrca,
  bot: string,
  all: boolean
): Promise<Record<string, unknown>[]> {
  const args = ['bot', 'chats', '--bot', bot, ...(all ? ['--all'] : []), '--json']
  const result = resultOf(await run(args))
  if (!isRecord(result) || !Array.isArray(result.chats)) {
    throw new Error('orca 返回的会话列表格式不对')
  }
  return result.chats.filter(isRecord)
}

/**
 * 某个会话现在能不能收消息；暂时查不清时抛错（还没发，稍后重试），不能当成已关闭。
 * 两份列表各最多查一次，与要问几个会话无关。
 */
function chatChecker(run: RunOrca, bot: string): (chat: string) => Promise<boolean> {
  let open: Promise<Record<string, unknown>[]> | undefined
  let every: Promise<Record<string, unknown>[]> | undefined
  return async (chat) => {
    const listed = (await (open ??= chatRows(run, bot, false))).find((item) => item.id === chat)
    if (listed && listed.closed !== true) {
      return true
    }
    const row = (await (every ??= chatRows(run, bot, true))).find((item) => item.id === chat)
    if (row?.reason === 'unverifiable') {
      throw new Error('暂时查不到原会话的状态')
    }
    // 两次查询之间又能收了的也算；ended、other-host、旧宿主没给原因、列表里没有都看下一个。
    return row !== undefined && row.closed !== true
  }
}

async function send(
  run: RunOrca,
  { bot, title, body }: NoticeMessage,
  chat: string | null
): Promise<void> {
  const target = chat === null ? [] : ['--chat', chat]
  resultOf(
    await run([
      'orchestration',
      'send',
      '--from',
      SENDER,
      '--to',
      `bot:${bot}`,
      ...target,
      '--type',
      'handoff',
      '--subject',
      title,
      '--body',
      body,
      '--json'
    ])
  )
}

/** 定下来发到哪：chat 为 null = 主会话；detour 写明为什么没发到派出它的会话。 */
export type Place = {
  chat: string | null
  detour?: string
  /** 这个会话发送时才没了：接着给下一个能用的，不重查已查过的列表。 */
  next: () => Promise<Place>
}

/** 从头往后找，记下跳过每一个的原因；最后是主会话。 */
function walk(run: RunOrca, bot: string, route: ChatRoute): () => Promise<Place> {
  const usable = chatChecker(run, bot)
  const reasons = new Set(route.missing ? [route.missing] : [])
  let index = 0
  let current: ChatCandidate | undefined
  const next = async (): Promise<Place> => {
    if (current) {
      reasons.add(current.gone)
    }
    for (current = route.candidates[index++]; current; current = route.candidates[index++]) {
      const { chat, to, gone } = current
      if (await usable(chat)) {
        const detour = to && reasons.size > 0 ? `${to}：${[...reasons].join('，')}` : ''
        return { chat, ...(detour ? { detour } : {}), next }
      }
      reasons.add(gone)
    }
    const why = [...reasons, ...(route.assigned ? [] : ['没有当初指派的会话'])]
    return { chat: null, detour: `发到主会话：${why.join('，')}`, next }
  }
  return next
}

/** 查 Bot、定会话；查不到或命令失败抛错（这时一定还没发）。 */
export async function locate(
  run: RunOrca,
  { bot, route }: Pick<NoticeMessage, 'bot' | 'route'>
): Promise<Place> {
  const found = (await listBots(run)).find((item) => item.name === bot)
  if (!found) {
    throw new Error('找不到这个 Bot')
  }
  if (found.paused) {
    throw new Error('Bot 已暂停')
  }
  return walk(run, bot, route)()
}

/**
 * 发送时才发现原会话没了：删除的报 `has no chat <编号>`；只关闭的报会话已结束，
 * 那里的编号可能是 /clear 之后的新编号，所以不比编号。两种都确定没发出去。
 */
function chatGone(error: unknown, chat: string): boolean {
  const closed = /Agent session \S+ has ended: its chat was closed\./
  return failureTexts(error).some(
    (text) => text.includes(`has no chat ${chat}`) || closed.test(text)
  )
}

/**
 * 发到定好的地方；不抛错。第一条发送命令在本函数返回前就发起（中间没有 await）。
 * 查完之后会话才关掉的接着试下一个；halted 为真时不再发起任何发送。
 */
export async function deliver(
  run: RunOrca,
  message: NoticeMessage,
  place: Place,
  { halted, onError }: { halted: () => boolean; onError: (error: unknown) => void }
): Promise<Delivery> {
  let target = place
  try {
    for (;;) {
      try {
        await send(run, message, target.chat)
        break
      } catch (error) {
        // 查完之后会话刚被关掉或删除：这条确定没发。
        if (target.chat === null || !chatGone(error, target.chat)) {
          throw error
        }
        if (!halted()) {
          try {
            target = await target.next()
          } catch (lookup) {
            return { state: 'failed', reason: reasonOf(lookup) }
          }
        }
        if (halted()) {
          return { state: 'failed', reason: '原会话已关闭或删除' }
        }
      }
    }
  } catch (error) {
    onError(error)
    return { state: 'unsure' }
  }
  return { state: 'sent', ...(target.detour ? { detour: target.detour } : {}) }
}

/** 查完就发；不抛错。 */
export async function sendNotice(
  { key, message }: { key: string; message: NoticeMessage },
  { runOrca, log, halted, onSend }: Options
): Promise<Delivery> {
  const note = (what: string, error: unknown): void =>
    log(`通知 ${key} 给 ${message.bot} ${what}：${reasonOf(error)}`)
  let place: Place
  try {
    place = await locate(runOrca(), message)
  } catch (error) {
    note('没发出去', error)
    return { state: 'failed', reason: reasonOf(error) }
  }
  if (halted()) {
    return { state: 'failed', reason: '插件停用，还没发出' }
  }
  onSend()
  return deliver(runOrca({ timeoutMs: SEND_COMMAND_TIMEOUT_MS }), message, place, {
    halted,
    onError: (error) => note('结果不确定', error)
  })
}
