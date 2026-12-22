// 监听数据文件：外部进程（如 bin/task.mjs）改了文件时通知 worker 推送 tasks.changed。
// 自己写入也会触发文件事件：按内容比对跳过（store.lastWrittenText / 上次已推送内容），不会形成循环。
import { watch, type FSWatcher } from 'node:fs'
import { DATA_FILE } from './task-file-store'
import type { TaskFileStore } from './task-file-store'

export type TaskFileWatcher = {
  /** 开始监听（幂等）；数据目录还不存在时静默跳过，下次再调用时重试。 */
  ensure(): void
  close(): void
}

export function createTaskFileWatcher(options: {
  store: TaskFileStore
  /** 文件内容确有外部变化时回调，count 为任务数（文件损坏时为 0）。 */
  onChange: (count: number) => void
  debounceMs?: number
}): TaskFileWatcher {
  const { store, onChange } = options
  const debounceMs = options.debounceMs ?? 120
  let watcher: FSWatcher | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastSeen: string | null | undefined
  let closed = false

  async function check(): Promise<void> {
    let text: string | null
    try {
      text = await store.readRaw()
    } catch {
      return
    }
    if (text === lastSeen || (text !== null && text === store.lastWrittenText)) {
      lastSeen = text
      return
    }
    lastSeen = text
    let count = 0
    try {
      count = (await store.read()).tasks.length
    } catch {
      // 损坏等：count 记 0，面板刷新时会从 tasks.list 拿到错误提示。
    }
    onChange(count)
  }

  function schedule(): void {
    if (closed) {
      return
    }
    if (timer) {
      clearTimeout(timer)
    }
    timer = setTimeout(() => {
      timer = null
      void check()
    }, debounceMs)
  }

  function ensure(): void {
    if (watcher || closed) {
      return
    }
    try {
      // 监听目录而不是文件：写入用 rename 替换文件，文件级监听会丢失目标。
      watcher = watch(store.dataDir, (_event, filename) => {
        if (filename === null || filename === DATA_FILE) {
          schedule()
        }
      })
      watcher.on('error', () => {
        watcher?.close()
        watcher = null
      })
      // 记下当前内容作为基线，避免第一次事件把已有内容当成变化。
      void store.readRaw().then(
        (text) => {
          if (lastSeen === undefined) {
            lastSeen = text
          }
        },
        () => undefined
      )
    } catch {
      watcher = null
    }
  }

  function close(): void {
    closed = true
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    watcher?.close()
    watcher = null
  }

  return { ensure, close }
}
