// 把 bin/task.mjs 复制到数据目录下的固定位置：插件目录带内容哈希，每次重装都会变，
// 而已经发给 Bot 的消息里写的回写命令路径必须长期有效。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const CLI_FILE = 'task.mjs'

/** 固定路径：<数据目录>/bin/task.mjs。 */
export function stableCliPath(dataDir: string): string {
  return join(dataDir, 'bin', CLI_FILE)
}

/** 脚本依赖在前，入口最后替换。 */
const CLI_SOURCES = [
  'task-plan-review.mjs',
  'task-data.mjs',
  'task-gate.mjs',
  'task-plan.mjs',
  'task-accepted.mjs',
  'task-args.mjs',
  'task-cancelled.mjs',
  CLI_FILE
]

async function syncFile(source: string, target: string): Promise<void> {
  const content = await readFile(source, 'utf8')
  try {
    if ((await readFile(target, 'utf8')) === content) {
      return
    }
  } catch {
    // 不存在或读不了：下面重写。
  }
  const tmp = `${target}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, target)
}

/** 确保固定位置的脚本与插件目录里的一致（内容不同才覆盖，原子替换）；返回固定路径，失败抛错。 */
export async function installCli(options: { pluginDir: string; dataDir: string }): Promise<string> {
  await mkdir(join(options.dataDir, 'bin'), { recursive: true })
  for (const name of CLI_SOURCES) {
    await syncFile(join(options.pluginDir, 'bin', name), join(options.dataDir, 'bin', name))
  }
  return stableCliPath(options.dataDir)
}
