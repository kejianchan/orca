// 确认并结束一次执行的进程组（POSIX）。进程号可能被复用，只认命令行带本次编号的进程组。
import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

type Member = { pgid: number; command: string }

const TERM_WAIT_MS = 5000
const KILL_WAIT_MS = 2000
const POLL_MS = 50

function listProcesses(): Promise<Member[]> {
  return new Promise((resolve, reject) => {
    execFile(
      'ps',
      ['-A', '-ww', '-o', 'pgid=,stat=,command='],
      { maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error)
          return
        }
        resolve(
          stdout.split('\n').flatMap((line) => {
            const match = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line)
            // 僵尸进程已经结束。
            return match && !match[2].startsWith('Z')
              ? [{ pgid: Number(match[1]), command: match[3] }]
              : []
          })
        )
      }
    )
  })
}

export async function isRunAlive(pid: number, runId: string): Promise<boolean> {
  return (await listProcesses()).some(
    (member) => member.pgid === pid && member.command.includes(runId)
  )
}

function signalGroup(pid: number, signal: 'SIGTERM' | 'SIGKILL'): void {
  try {
    process.kill(-pid, signal)
  } catch {
    // 已经全部退出。
  }
}

async function groupGone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while ((await listProcesses()).some((member) => member.pgid === pid)) {
    if (Date.now() >= deadline) {
      return false
    }
    await delay(POLL_MS)
  }
  return true
}

/** 调用前须已用 isRunAlive 确认归属；组里还有进程时组号不会被复用。 */
export async function killRunGroup(pid: number): Promise<void> {
  // pid <= 1 时 kill(-pid) 会波及整个会话。
  if (!Number.isInteger(pid) || pid <= 1) {
    return
  }
  signalGroup(pid, 'SIGTERM')
  if (!(await groupGone(pid, TERM_WAIT_MS))) {
    signalGroup(pid, 'SIGKILL')
    await groupGone(pid, KILL_WAIT_MS)
  }
}
