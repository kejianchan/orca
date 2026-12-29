// The wiring of `orchestration.accept` from the plugin host call to the real acceptance rule: the plugin is named by
// Orca, and the record lands in the orchestration database and the relation record.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import {
  setAppEnvironment,
  type AppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import SyncDatabase from '../../../sqlite/sync-database'
import type { OrchestrationDb } from '../../../runtime/orchestration/db/orchestration-db'
import { getDispatchAcceptance } from '../../../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import { getSessionRelationStore } from '../../../session-relations/session-relation-store'
import { pluginRuntimeDelegate } from '../../runtime/plugin-runtime-binding'
import { executePluginHostCall } from './plugin-host-methods'
import { bindPluginHostServices } from './plugin-host-service-bindings'

let dir: string
let sql: InstanceType<typeof SyncDatabase>

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'plugin-accept-binding-'))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the wiring under test reads only the userData path.
  setAppEnvironment({ getPath: () => dir } as unknown as AppEnvironment)
  sql = new SyncDatabase(join(dir, 'orchestration.db'))
  sql.exec(`
    CREATE TABLE tasks(id TEXT PRIMARY KEY, task_title TEXT, result TEXT);
    CREATE TABLE dispatch_contexts(id TEXT PRIMARY KEY, run_id TEXT, task_id TEXT, status TEXT, last_failure TEXT,
      completed_at TEXT, assignee_orca_session_id TEXT, creator_orca_session_id TEXT, creator_pane_key TEXT,
      follow_up_of_dispatch_id TEXT);
    INSERT INTO tasks(id, result) VALUES ('task_1', '{"awaiting":"review"}');
    INSERT INTO dispatch_contexts(id, task_id, status) VALUES ('ctx_1', 'task_1', 'completed');
  `)
})

afterAll(async () => {
  sql.close()
  await rm(dir, { recursive: true, force: true })
})

it('records and removes the acceptance as the calling plugin', async () => {
  const store = getSessionRelationStore(dir)
  await store.record({
    dispatchId: 'ctx_1',
    parent: { agent: 'claude', sessionId: 'parent' },
    child: { agent: 'claude', sessionId: 'child' },
    recordedAt: 1
  })
  const runtime = {
    parts: {
      events: { mobileNotifications: { dispatchPlugin: vi.fn() } },
      host: { requireStore: () => ({ getSettings: () => ({}) }) },
      crew: { listAgentTasksByPaneKey: () => ({}) },
      input: { sendTerminal: vi.fn() },
      orchestration: {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: acceptance reads only the SQL handle.
        getOrchestrationDb: () => ({ db: sql }) as unknown as OrchestrationDb
      },
      queries: { listTerminals: vi.fn() },
      workers: { resolveActiveWorktreeContext: vi.fn() }
    }
  }
  const services = bindPluginHostServices({
    delegate: pluginRuntimeDelegate(runtime, () => []),
    pluginsDataDir: dir
  })
  const call = (accepted: boolean) =>
    executePluginHostCall({
      pluginId: 'local.task-manager',
      method: 'orchestration.accept',
      params: { dispatchId: 'ctx_1', accepted },
      surface: 'worker',
      grantedCapabilities: ['orchestration:accept'],
      services,
      audit: { record: vi.fn(async () => undefined) }
    })
  const recordedBy = async (): Promise<(string | undefined)[]> => [
    getDispatchAcceptance({ db: sql }, 'ctx_1')?.by,
    (await store.list())[0].acceptance?.by
  ]

  await expect(call(true)).resolves.toEqual({
    ok: true,
    value: { ok: true, changed: true, own: true }
  })
  expect(await recordedBy()).toEqual(['plugin:local.task-manager', 'plugin:local.task-manager'])
  await expect(call(false)).resolves.toEqual({
    ok: true,
    value: { ok: true, changed: true, own: true }
  })
  expect(await recordedBy()).toEqual([undefined, undefined])
})
