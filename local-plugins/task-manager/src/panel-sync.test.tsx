// 验收同步面板里容易悄悄坏掉的部分：重复提交、关掉再打开时迟到的结果、刷新失败不清空。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SyncActionResult, SyncItem, SyncStatus } from './protocol'
import * as panelModule from './panel'

const item = (n: number): SyncItem => ({
  dispatchId: `ctx_${n}`,
  title: `派发${n}`,
  subtasks: [{ key: `T-1.${n}`, title: `子任务${n}` }],
  endedAt: '2026-12-20T06:37:00.000Z',
  doneBy: '主人'
})

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

test('补记进行中关掉再打开设置页，不能再提交；结果回来后列表和失败原因对得上', async () => {
  let status: SyncStatus = { state: 'ok', pending: [item(1), item(2)], backfilled: [] }
  const sent: string[][] = []
  let answer = (_result: SyncActionResult): void => {}
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [] }),
      'tasks.bots': () => ({ bots: [] }),
      'acceptance.projects': () => ({ projects: [], suggestions: [] }),
      'sync.status': () => status,
      'sync.backfill': ({ dispatchIds }) => {
        sent.push(dispatchIds)
        return new Promise<SyncActionResult>((resolve) => (answer = resolve))
      }
    }
  })
  panel = await mount(panelModule, {
    host,
    persisted: { plugin: { acceptanceSettings: { form: null } } }
  })
  await panel.settled()
  // 请求没回来时 press / settled 都不会结束，只能边推进边轮询。
  const until = async (check: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !check(); i += 1) {
      void panel?.settled()
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.ok(check())
  }
  void panel.press({ text: '全部补记' })
  await until(() => sent.length === 1)
  void panel.press({ text: '‹ 返回' })
  await until(() => panel?.findAll({ label: '验收设置' }).length === 1)
  void panel.press({ label: '验收设置' })
  await until(() => panel?.findAll({ text: '验收同步' }).length === 1)
  const buttons = panel.findAll({ type: 'Button' }).filter((b) => /^(全部)?补记/.test(b.text))
  assert.equal(buttons.length, 3)
  assert.ok(buttons.every((button) => button.disabled))
  assert.equal(sent.length, 1)

  status = { state: 'ok', pending: [item(2)], backfilled: [item(1)] }
  answer({ succeeded: ['ctx_1'], failed: [{ dispatchId: 'ctx_2', reason: '接口暂时不可用' }] })
  await panel.settled()
  assert.ok(panel.find({ text: '成功 1 条' }))
  assert.ok(panel.find({ text: '失败 1 条' }))
  assert.ok(panel.find({ text: '接口暂时不可用' }))
  assert.ok(panel.find({ text: '待补记（1）' }))
  assert.ok(panel.find({ text: '已补记（1）' }))

  // 刷新取不到时保留上一次的内容。
  status = { state: 'ok', pending: [], backfilled: [], error: '暂时取不到验收同步信息' }
  await panel.press({ text: '‹ 返回' })
  await panel.press({ label: '验收设置' })
  await panel.settled()
  assert.ok(panel.find({ text: '待补记（1）' }))
  assert.ok(panel.find({ text: '暂时取不到验收同步信息' }))
  assert.equal(panel.findAll({ text: '接口暂时不可用' }).length, 0)
})

test('补记请求超时但后台已写了一部分：按读到的列表显示，不报全部失败', async () => {
  let status: SyncStatus = { state: 'ok', pending: [item(1), item(2)], backfilled: [] }
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [] }),
      'tasks.bots': () => ({ bots: [] }),
      'acceptance.projects': () => ({ projects: [], suggestions: [] }),
      'sync.status': () => status,
      'sync.backfill': () => {
        status = { state: 'ok', pending: [item(2)], backfilled: [item(1)] }
        throw new Error('请求超时')
      }
    }
  })
  panel = await mount(panelModule, {
    host,
    persisted: { plugin: { acceptanceSettings: { form: null } } }
  })
  await panel.settled()
  await panel.press({ text: '全部补记' })
  await panel.settled()
  assert.ok(panel.find({ text: '已补记（1）' }))
  assert.ok(panel.find({ text: /^没有等到补记结果/ }))
  assert.equal(panel.findAll({ text: /失败 \d+ 条/ }).length, 0)

  // 后台写完后推送刷新，提示随之消失。
  status = { state: 'ok', pending: [], backfilled: [item(1), item(2)] }
  await panel.press({ text: '‹ 返回' })
  await panel.press({ label: '验收设置' })
  await panel.settled()
  assert.equal(panel.findAll({ text: /^没有等到补记结果/ }).length, 0)
})
