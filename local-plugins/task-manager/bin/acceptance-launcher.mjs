// 独立进程：克隆固定版本的 Runner 到临时目录并执行一次验收。用法：node acceptance-launcher.mjs <执行目录>
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const runDir = process.argv[2]
const request = JSON.parse(readFileSync(join(runDir, 'request.json'), 'utf8'))
const work = mkdtempSync(join(tmpdir(), 'orca-acc-'))
writeFileSync(join(runDir, 'work-dir'), work)

let terminated = false
// 停止时整组收到 SIGTERM：等子进程退出后清理临时目录再结束。
process.on('SIGTERM', () => {
  terminated = true
})

function run(command, args, env = process.env) {
  if (terminated) {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: work, env, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', (error) => {
      console.error(`${command} 启动失败：${error.message}`)
      resolve(null)
    })
    child.on('exit', (code) => resolve(code))
  })
}

let exited = false
// Runner 一退出就记下退出码，不等清理：面板据此判定结果。没跑到 Runner 时为 null。
function recordExit(code) {
  if (!exited) {
    exited = true
    writeFileSync(join(runDir, 'exit.json'), JSON.stringify({ code, at: new Date().toISOString() }))
  }
}

try {
  const runner = join(work, 'runner')
  // Runner 自己的临时目录也放进来，停止时一起清掉。
  const temp = join(work, 't')
  mkdirSync(temp)
  if (
    (await run('git', ['clone', '--quiet', '--no-checkout', '--', request.source, runner])) === 0 &&
    (await run('git', ['-C', runner, 'checkout', '--quiet', '--detach', request.sha])) === 0
  ) {
    const code = await run(
      process.execPath,
      [
        // 没有 --，Node 会把脚本参数里的 --env-file 当成自己的选项。
        '--',
        join(runner, 'qa', 'automation', 'scripts', 'accept.mjs'),
        'run',
        '--acceptance-ref',
        request.ref,
        ...request.products.flatMap((product) => ['--product', product]),
        '--profile',
        request.profile,
        '--env-file',
        request.envFile,
        '--evidence-root',
        join(runDir, 'evidence')
      ],
      { ...process.env, TMPDIR: temp }
    )
    recordExit(code)
  }
} finally {
  recordExit(null)
  rmSync(work, { recursive: true, force: true })
}
