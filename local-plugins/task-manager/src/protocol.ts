// 面板 <-> worker 请求契约：src/panel.tsx 与 src/worker.ts 都读它。
import type { Task, TaskInput, TaskStatus } from './domain/task-model'

declare module 'orca' {
  // oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declare module 声明合并只对 interface 生效
  interface PluginRequests {
    /** 全部任务；数据文件损坏时 tasks 为空并带 error。 */
    'tasks.list': { output: { tasks: Task[]; error?: string } }
    'tasks.create': { input: TaskInput; output: Task }
    'tasks.update': { input: { id: string; patch: Partial<TaskInput> }; output: Task }
    'tasks.setStatus': { input: { id: string; status: TaskStatus }; output: Task }
    'tasks.delete': { input: { id: string }; output: { ok: true } }
  }
  // oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declare module 声明合并只对 interface 生效
  interface PluginPanelEvents {
    /** 数据变化后推给所有打开的面板，让它们刷新。 */
    'tasks.changed': { count: number }
  }
}
