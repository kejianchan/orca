// 插件不引入 npm 依赖（没有 @types/node）：这里只声明插件用到的 Node 接口。
declare module 'node:fs/promises' {
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(
    path: string,
    data: string,
    options: 'utf8' | { encoding?: 'utf8'; flag?: string }
  ): Promise<void>
  export function copyFile(from: string, to: string): Promise<void>
  export function rename(from: string, to: string): Promise<void>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<unknown>
  export function mkdtemp(prefix: string): Promise<string>
  export function rm(
    path: string,
    options?: { recursive?: boolean; force?: boolean }
  ): Promise<void>
  export function readdir(path: string): Promise<string[]>
  export function stat(path: string): Promise<{ mtimeMs: number; isFile(): boolean }>
}
declare module 'node:fs' {
  export type FSWatcher = {
    close(): void
    on(event: 'error', listener: (error: Error) => void): FSWatcher
  }
  export function watch(
    path: string,
    listener: (event: string, filename: string | null) => void
  ): FSWatcher
}
declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export const delimiter: string
}
declare module 'node:url' {
  export function fileURLToPath(url: string): string
}
declare module 'node:child_process' {
  export type ExecFileError = Error & {
    code?: string | number
    killed?: boolean
    stdout?: string
    stderr?: string
  }
  export function execFile(
    file: string,
    args: string[],
    options: {
      timeout?: number
      maxBuffer?: number
      windowsHide?: boolean
      env?: Record<string, string | undefined>
    },
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): unknown
}
declare const process: {
  env: Record<string, string | undefined>
  platform: string
  pid: number
  execPath: string
  kill(pid: number, signal?: number | string): true
}

// Orca 的 worker 与 `orca plugin test` 都用原生 ESM（Node >= 20.11），import.meta.dirname 可用；没有 @types/node，这里补类型。
// oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- 全局声明合并只对 interface 生效
interface ImportMeta {
  readonly dirname: string
}
