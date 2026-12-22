// 验收登记与终端命令：登记内容进终端，必须挡住注入与路径穿越。
import { assert, test } from 'orca/testing'
import { buildRunnerCommand, checkAcceptance, matchResult } from './acceptance'

const SHA = 'a'.repeat(40)
const good = {
  ref: `chen-qa@${SHA}:cases/orca-x`,
  products: [`orca=${SHA}`],
  by: 'A',
  at: ''
}

test('登记格式：夹带命令字符或路径穿越的一律不认', () => {
  assert.ok(checkAcceptance(good))
  for (const ref of [
    `${good.ref};rm -rf ~`,
    `${good.ref}\``,
    `${good.ref}\n`,
    `chen-qa@${SHA}:cases/..`,
    `chen-qa@${SHA}:cases/a_b`,
    `-x@${SHA}:cases/a`
  ]) {
    assert.equal(checkAcceptance({ ...good, ref }), null, ref)
  }
  assert.equal(checkAcceptance({ ...good, products: [`orca=${SHA}'`] }), null)
  assert.equal(checkAcceptance({ ...good, products: [] }), null)
})

test('终端命令：配置里的引号不能跳出单引号', () => {
  const command = buildRunnerCommand(
    { source: "/r/it's; touch x", sha: SHA, worktree: 'w', qaRepos: {} },
    good,
    { profile: '$(id)', envFile: '~/.qa/a b.env' }
  )
  assert.ok(command.includes(`'/r/it'\\''s; touch x'`), command)
  assert.ok(command.includes(`--profile '$(id)' --env-file '~/.qa/a b.env'`), command)
})

test('结果匹配：提交不一致的不认，权威结果优先于更新的本地自测', () => {
  const file = (finished: string, local: boolean, sha = SHA) => ({
    local,
    dir: '/d',
    json: {
      acceptance_ref: good.ref,
      product_commits: [{ repo: 'orca', sha }],
      final_status: local ? 'LOCAL_ADVISORY' : 'PASS',
      finished_at: finished
    }
  })
  const files = [
    file('2026-01-01T00:00:00Z', false),
    file('2026-01-02T00:00:00Z', true),
    file('2026-01-03T00:00:00Z', false, 'b'.repeat(40))
  ]
  assert.equal(matchResult(good, files)?.status, 'PASS')
  assert.equal(matchResult(good, files.slice(1))?.status, 'LOCAL_ADVISORY')
})
