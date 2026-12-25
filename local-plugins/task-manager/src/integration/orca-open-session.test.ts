// 打开会话的答复分类：主人中途点了别处的取消不算失败。
import { assert, test } from 'orca/testing'
import { openAnswerFailure } from './orca-open-session'

test('superseded 不算失败；没打开仍是 not_opened', () => {
  assert.equal(openAnswerFailure({ opened: false, superseded: true }), null)
  assert.equal(openAnswerFailure({ opened: false }), 'not_opened')
  assert.equal(openAnswerFailure({ opened: true }), null)
})
