// 用系统默认程序打开文件。参数直接传给进程，不经过 shell。
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

export type OpenFile = (path: string) => Promise<void>

// xdg-open 可能一直等到看图软件关闭：超过这个时间仍在运行就算已打开。
const WAIT_MS = 5000

export async function openWithSystem(path: string): Promise<void> {
  const windows = process.platform === 'win32'
  const command = windows ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  // explorer 把逗号当分隔符，路径须始终加引号（Windows 路径里不会有引号）。
  const child = spawn(command, [windows ? `"${path}"` : path], {
    detached: !windows,
    stdio: 'ignore',
    windowsVerbatimArguments: windows
  })
  const finished = new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      // explorer 成功时也返回 1。
      if (code === 0 || (windows && code === 1)) {
        resolve()
      } else {
        reject(new Error(`${command} 退出码 ${code}`))
      }
    })
  })
  child.unref()
  await Promise.race([finished, delay(WAIT_MS)])
}
