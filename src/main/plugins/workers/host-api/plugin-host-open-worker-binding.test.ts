import { expect, it, vi } from 'vitest'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginHostServices } from './plugin-host-method-bindings'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'

function call(
  params: unknown,
  options: {
    granted?: PluginCapabilityKind[]
    surface?: 'worker' | 'panel'
    noWindow?: boolean
  } = {}
) {
  const openOrchestrationWorker = vi.fn(async () => ({ opened: false }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: orchestration.openWorker reads only renderer.
  const services = {
    renderer: options.noWindow ? null : { openOrchestrationWorker }
  } as unknown as PluginHostServices
  const outcome = executePluginHostCall({
    pluginId: 'local.task-manager',
    method: 'orchestration.openWorker',
    params,
    surface: options.surface ?? 'worker',
    grantedCapabilities: options.granted ?? ['workspace:write'],
    services,
    audit: { record: vi.fn(async () => undefined) }
  })
  return { outcome, openOrchestrationWorker }
}

const params = { dispatchId: 'ctx_1', title: 'Task 7' }

it('passes what the window answered back to the worker', async () => {
  await expect(call(params).outcome).resolves.toEqual({ ok: true, value: { opened: false } })
})

it('refuses a plugin without workspace:write, a panel, and a headless host', async () => {
  const refused = [
    [call(params, { granted: ['workspace:read'] }), 'capability_denied'],
    [call(params, { surface: 'panel' }), 'not_permitted'],
    [call(params, { noWindow: true }), 'unavailable']
  ] as const
  for (const [{ outcome, openOrchestrationWorker }, code] of refused) {
    await expect(outcome).resolves.toMatchObject({ ok: false, code })
    expect(openOrchestrationWorker).not.toHaveBeenCalled()
  }
})

it('refuses ids and titles that are not bounded single lines, and extra fields', async () => {
  for (const bad of [
    { dispatchId: '' },
    { dispatchId: 'x'.repeat(129) },
    { dispatchId: 'ctx_1\nctx_2' },
    { ...params, title: 'x'.repeat(513) },
    { ...params, title: 'a\u202eb' },
    { ...params, host: 'remote' }
  ]) {
    const { outcome, openOrchestrationWorker } = call(bad)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'invalid_params' })
    expect(openOrchestrationWorker).not.toHaveBeenCalled()
  }
})
