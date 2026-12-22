// worker 只做编排：注册 tasks.* 处理器 -> 调 domain + storage -> 推送 tasks.changed。
import type { OrcaWorkerApi } from 'orca/worker'
import { isTaskStatus, type Task } from './domain/task-model'
import { applyPatch, createTask, validateInput } from './domain/task-rules'
import {
  StoreError,
  createTaskFileStore,
  resolveDataDir,
  type TaskFileStore
} from './storage/task-file-store'

function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function notFound(): Error {
  return fail('not_found', '找不到这条任务，可能已被删除')
}

function newId(now: number): string {
  return `t_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

async function listTasks(store: TaskFileStore): Promise<{ tasks: Task[]; error?: string }> {
  try {
    return { tasks: (await store.read()).tasks }
  } catch (error) {
    if (error instanceof StoreError) {
      return { tasks: [], error: error.message }
    }
    throw error
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  // 懒读取：激活时不碰数据文件。
  const store = createTaskFileStore({ dataDir: resolveDataDir() })

  const changed = (count: number): void => {
    orca.panels.post('tasks.changed', { count })
  }

  orca.panels.handle('tasks.list', () => listTasks(store))

  orca.panels.handle('tasks.create', async (input) => {
    const checked = validateInput(input)
    if (!checked.ok) {
      throw fail('invalid', checked.message)
    }
    const { task, count } = await store.transact((data) => {
      const now = Date.now()
      const created = createTask(checked.value, {
        id: newId(now),
        seq: data.nextSeq,
        now: new Date(now).toISOString()
      })
      const tasks = [...data.tasks, created]
      return {
        data: { ...data, nextSeq: data.nextSeq + 1, tasks },
        result: { task: created, count: tasks.length }
      }
    })
    changed(count)
    return task
  })

  orca.panels.handle('tasks.update', async ({ id, patch }) => {
    const { task, count } = await store.transact((data) => {
      const current = data.tasks.find((t) => t.id === id)
      if (!current) {
        throw notFound()
      }
      const applied = applyPatch(current, patch, new Date().toISOString())
      if (!applied.ok) {
        throw fail('invalid', applied.message)
      }
      return {
        data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? applied.task : t)) },
        result: { task: applied.task, count: data.tasks.length }
      }
    })
    changed(count)
    return task
  })

  orca.panels.handle('tasks.setStatus', async ({ id, status }) => {
    if (!isTaskStatus(status)) {
      throw fail('invalid', '状态不正确')
    }
    const { task, count } = await store.transact((data) => {
      const current = data.tasks.find((t) => t.id === id)
      if (!current) {
        throw notFound()
      }
      const applied = applyPatch(current, { status }, new Date().toISOString())
      if (!applied.ok) {
        throw fail('invalid', applied.message)
      }
      return {
        data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? applied.task : t)) },
        result: { task: applied.task, count: data.tasks.length }
      }
    })
    changed(count)
    return task
  })

  orca.panels.handle('tasks.delete', async ({ id }) => {
    const count = await store.transact((data) => {
      if (!data.tasks.some((t) => t.id === id)) {
        throw notFound()
      }
      const tasks = data.tasks.filter((t) => t.id !== id)
      return { data: { ...data, tasks }, result: tasks.length }
    })
    changed(count)
    return { ok: true as const }
  })
}
