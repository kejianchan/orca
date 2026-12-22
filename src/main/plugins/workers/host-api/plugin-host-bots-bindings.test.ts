import { expect, it, vi } from 'vitest'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginHostServices } from './plugin-host-method-bindings'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'

const SENT = { sent: true, chatId: '11111111-1111-4111-8111-111111111111', messageId: 'msg_1' }

function call(
  params: unknown,
  options: {
    granted?: PluginCapabilityKind[]
    surface?: 'worker' | 'panel'
    answer?: unknown
  } = {}
) {
  const runtimeRpc = vi.fn(async (_method: string, _params: unknown, _options?: unknown) =>
    options.answer === undefined ? SENT : options.answer
  )
  const audit = { record: vi.fn(async () => undefined) }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bots.handoff reads only runtimeRpc.
  const services = { runtimeRpc } as unknown as PluginHostServices
  const outcome = executePluginHostCall({
    pluginId: 'local.task-manager',
    method: 'bots.handoff',
    params,
    surface: options.surface ?? 'worker',
    grantedCapabilities: options.granted ?? ['bots:handoff'],
    services,
    audit
  })
  return { outcome, runtimeRpc, audit }
}

const params = { bot: 'Docs', title: 'Task 7', body: 'Please do it.' }

it('hands off through the runtime as the calling plugin', async () => {
  const { outcome, runtimeRpc, audit } = call(params)
  await expect(outcome).resolves.toEqual({ ok: true, value: SENT })
  expect(runtimeRpc).toHaveBeenCalledTimes(1)
  const [method, sent, options] = runtimeRpc.mock.calls[0]!
  expect(method).toBe('bots.pluginHandoff')
  // No sender in what is sent; the runtime names it from the plugin passed beside it.
  expect(sent).toEqual({ bot: 'Docs', subject: 'Task 7', body: 'Please do it.' })
  expect(options).toMatchObject({ plugin: { key: 'local.task-manager' } })
  expect(audit.record).toHaveBeenCalledWith(
    expect.objectContaining({ actor: 'plugin:local.task-manager', method: 'bots.handoff' })
  )
})

it('passes a refusal on as a result the plugin can tell apart', async () => {
  const answer = { sent: false, reason: 'bot-paused', message: 'Docs is paused' }
  await expect(call(params, { answer }).outcome).resolves.toEqual({ ok: true, value: answer })
})

it('denies a plugin without the capability', async () => {
  const { outcome, runtimeRpc } = call(params, { granted: ['workspace:read'] })
  await expect(outcome).resolves.toMatchObject({ ok: false, code: 'capability_denied' })
  expect(runtimeRpc).not.toHaveBeenCalled()
})

it('refuses a sender or any other field the plugin passes', async () => {
  for (const extra of [{ from: 'plugin:local.other' }, { type: 'status' }, { sender: 'owner' }]) {
    const { outcome, runtimeRpc } = call({ ...params, ...extra })
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'invalid_params' })
    expect(runtimeRpc).not.toHaveBeenCalled()
  }
})

it('does not offer the method to a panel', async () => {
  const { outcome, runtimeRpc } = call(params, { surface: 'panel' })
  await expect(outcome).resolves.toMatchObject({ ok: false, code: 'not_permitted' })
  expect(runtimeRpc).not.toHaveBeenCalled()
})
