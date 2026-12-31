// 记录合并的边界：合并错了会让人误读谁在什么时候改过状态。
import { assert, test } from 'orca/testing'
import type { ActivityEntry } from './domain/task-model'
import { recordLines } from './panel-records'

const at = (day: number, hour: number, minute: number, second = 0): string =>
  new Date(2026, 11, day, hour, minute, second).toISOString()
const status = (when: string, by = '主人', note = '', to = 'doing'): ActivityEntry => ({
  at: when,
  by,
  action: 'status',
  from: 'todo',
  to,
  note
})
const lines = (...activity: ActivityEntry[]): string[] =>
  recordLines(activity).map((line) => `${line.time} | ${line.text}`)
const single = (time: string, by = '主人'): string => `${time} | ${by} · 状态 待处理 → 进行中`
const merged = (time: string, count = 2): string =>
  `${time} | 主人 · 状态切换 ${count} 次，最后为「进行中」`

test('相邻间隔 30 分钟整合并（不看总时长），多 1 秒不合并', () => {
  assert.deepEqual(lines(status(at(20, 10, 0)), status(at(20, 10, 30)), status(at(20, 11, 0))), [
    merged('12-20 10:00–11:00', 3)
  ])
  assert.deepEqual(lines(status(at(20, 10, 0)), status(at(20, 10, 30, 1))), [
    single('12-20 10:30'),
    single('12-20 10:00')
  ])
})

test('同一分钟只写一个时间，跨午夜结束时间带日期', () => {
  assert.deepEqual(lines(status(at(20, 10, 0, 5)), status(at(20, 10, 0, 40))), [
    merged('12-20 10:00')
  ])
  assert.deepEqual(lines(status(at(20, 23, 50)), status(at(21, 0, 5))), [
    merged('12-20 23:50–12-21 00:05')
  ])
})

test('组内时间乱序时区间按最早到最晚写，「最后为」取最后写入的', () => {
  assert.deepEqual(
    lines(
      status(at(20, 10, 20)),
      status(at(20, 10, 30)),
      status(at(20, 10, 0), '主人', '', 'todo')
    ),
    ['12-20 10:00–10:30 | 主人 · 状态切换 3 次，最后为「待处理」']
  )
})

test('换人、带备注、隔着指派都断开', () => {
  assert.deepEqual(lines(status(at(20, 10, 0)), status(at(20, 10, 1), 'Dev Bot')), [
    single('12-20 10:01', 'Dev Bot'),
    single('12-20 10:00')
  ])
  assert.equal(
    lines(status(at(20, 10, 0)), status(at(20, 10, 1), '主人', '返工'), status(at(20, 10, 2)))
      .length,
    3
  )
  const assign: ActivityEntry = { ...status(at(20, 10, 1)), action: 'assign', from: null, to: 'A' }
  assert.deepEqual(lines(status(at(20, 10, 0)), assign, status(at(20, 10, 2))), [
    single('12-20 10:02'),
    '12-20 10:01 | 主人 · 指派 A',
    single('12-20 10:00')
  ])
})

test('通知：旧记录的 home 照原文显示，发到派出会话的不写', () => {
  const notice = { state: 'sent' as const, round: '', cases: null, bot: 'Dev Bot' }
  const text = (home?: 'gone' | 'none'): string =>
    recordLines([{ ...status(at(20, 10, 0), '主人', '通过'), notice: { ...notice, home } }])[0].text
  assert.ok(text().endsWith('· 已通知 Dev Bot'))
  assert.ok(text('gone').endsWith('· 已通知 Dev Bot，发到主会话：原会话已关闭或删除'))
  assert.ok(text('none').endsWith('· 已通知 Dev Bot，发到主会话：没有当初指派的会话'))
})

test('打回修复：旧记录的 home 照原文显示，发到派出会话的不写', () => {
  const sent = { registered: 'r', runId: null, caseIds: ['T03', 'M01'] }
  const text = (home?: 'gone' | 'none'): string =>
    recordLines([
      { ...status(at(20, 10, 0)), action: 'assign', to: 'Chen', sendBack: { ...sent, home } }
    ])[0].text
  assert.ok(text().endsWith('· 打回修复：T03、M01（发给 Chen）'))
  assert.ok(text('gone').endsWith('（发给 Chen，发到主会话：原会话已关闭或删除）'))
  assert.ok(text('none').endsWith('（发给 Chen，发到主会话：没有当初指派的会话）'))
})

test('没发到派出会话的记录：去向和原因照记下的写', () => {
  const detour = '发到父任务指派的会话：没有关联派发'
  const notice = { state: 'sent' as const, round: '', cases: null, bot: 'Chen', detour }
  const sendBack = { registered: 'r', runId: null, caseIds: ['M01'], detour }
  const [noticeLine] = recordLines([{ ...status(at(20, 10, 0), '主人', '通过'), notice }])
  assert.ok(noticeLine.text.endsWith(`· 已通知 Chen，${detour}`))
  const [sentLine] = recordLines([
    { ...status(at(20, 10, 0)), action: 'assign', to: 'Chen', sendBack }
  ])
  assert.ok(sentLine.text.endsWith(`（发给 Chen，${detour}）`))
})

test('前后相同：进展和指派照附备注，状态记录正文就是备注、不重复', () => {
  type Entry = Parameters<typeof recordLines>[0][number]
  const text = (entry: Entry): string => recordLines([entry])[0].text
  const base = status(at(20, 10, 0), 'Dev Bot')
  const progress = { ...base, action: 'progress' as const, from: 'dev', to: 'dev' }
  assert.equal(text({ ...progress, note: '按钮已接好' }), 'Dev Bot · 更新进展（按钮已接好）')
  assert.equal(text(progress), 'Dev Bot · 更新进展')
  const note = '状态由「待处理」自动转为「进行中」'
  assert.equal(
    text({ ...base, action: 'assign', from: 'A', to: 'A', note }),
    `Dev Bot · 指派 A → A（${note}）`
  )
  assert.equal(
    text({ ...base, from: 'done', to: 'done', note: '重新验收通过' }),
    'Dev Bot · 重新验收通过'
  )
})
