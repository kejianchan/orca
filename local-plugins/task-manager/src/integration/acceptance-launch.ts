// 启动独立的验收进程，以及清理它留下的东西。
import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { killRunGroup } from './acceptance-process'

/** 启动脚本的环境：去掉会改变 node 行为或让脚本以为身处别的会话的变量。 */
function scriptEnv(registry: string): Record<string, string | undefined> {
  // 用例仓库位置只来自本次执行的地址表。
  const env: Record<string, string | undefined> = { ...process.env, QA_REPOS_FILE: registry }
  for (const key of [
    'BUN_BE_BUN',
    'BUN_OPTIONS',
    'CLAUDECODE',
    'ELECTRON_RUN_AS_NODE',
    'NODE_OPTIONS',
    'NODE_TEST_CONTEXT'
  ]) {
    delete env[key]
  }
  return env
}

/** 独立进程组，不随插件后台退出；返回进程号。 */
export async function launch(node: string, launcher: string, runDir: string): Promise<number> {
  const output = openSync(join(runDir, 'output.log'), 'a')
  try {
    const child = spawn(node, [launcher, runDir], {
      detached: true,
      stdio: ['ignore', output, output],
      env: scriptEnv(join(runDir, 'repos.json'))
    })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
    child.unref()
    if (!child.pid) {
      throw new Error('没有拿到进程号')
    }
    return child.pid
  } finally {
    closeSync(output)
  }
}

/** 被强制结束时启动进程来不及清理临时克隆。 */
export async function removeWorkDir(runDir: string): Promise<void> {
  const work = await readFile(join(runDir, 'work-dir'), 'utf8').catch(() => '')
  if (basename(work).startsWith('orca-acc-') && join(work, '..') === join(tmpdir())) {
    await rm(work, { recursive: true, force: true })
  }
}

/** 启动失败时不留进程、临时克隆和执行目录。 */
export async function discardRun(runDir: string, pid: number | null): Promise<void> {
  if (pid !== null) {
    await killRunGroup(pid)
  }
  await removeWorkDir(runDir)
  await rm(runDir, { recursive: true, force: true })
}
