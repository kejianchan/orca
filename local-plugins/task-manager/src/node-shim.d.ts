// 插件不引入 npm 依赖（没有 @types/node）：这里只声明插件用到的 Node 接口。
declare module 'node:fs/promises' {
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readFile(path: string): Promise<Uint8Array>
  export function writeFile(
    path: string,
    data: string | Uint8Array,
    options?: 'utf8' | { encoding?: 'utf8'; flag?: string }
  ): Promise<void>
  export function chmod(path: string, mode: number): Promise<void>
  export function copyFile(from: string, to: string): Promise<void>
  export function rename(from: string, to: string): Promise<void>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<unknown>
  export function mkdtemp(prefix: string): Promise<string>
  export function rmdir(path: string): Promise<void>
  export function rm(
    path: string,
    options?: { recursive?: boolean; force?: boolean }
  ): Promise<void>
  export function readdir(path: string): Promise<string[]>
  export function readdir(
    path: string,
    options: { withFileTypes: true }
  ): Promise<{ name: string; isDirectory(): boolean }[]>
  export function stat(
    path: string
  ): Promise<{ mtimeMs: number; mtime: Date; isFile(): boolean; isDirectory(): boolean }>
  export function lstat(
    path: string
  ): Promise<{ size: number; mtimeMs: number; isFile(): boolean; isDirectory(): boolean }>
  export function realpath(path: string): Promise<string>
  export function symlink(target: string, path: string, type?: 'junction'): Promise<void>
  export function open(
    path: string,
    flags: string | number
  ): Promise<{
    stat(): Promise<{ size: number; isFile(): boolean }>
    read(
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number
    ): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }>
}
declare module 'node:module' {
  export function createRequire(from: string): (id: string) => unknown
  export function syncBuiltinESMExports(): void
}
declare module 'node:fs' {
  export const constants: { O_RDONLY: number; O_NOFOLLOW: number; O_NONBLOCK: number }
  export type FSWatcher = {
    close(): void
    on(event: 'error', listener: (error: Error) => void): FSWatcher
  }
  export function openSync(path: string, flags: string): number
  export function closeSync(fd: number): void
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
  export function basename(path: string): string
  export function resolve(...parts: string[]): string
  export function relative(from: string, to: string): string
  export function isAbsolute(path: string): boolean
  export const sep: string
  export const delimiter: string
}
declare module 'node:crypto' {
  export function randomUUID(): string
  export function randomBytes(size: number): { toString(encoding: 'hex'): string }
  export function createHash(algorithm: 'sha256'): {
    update(data: Uint8Array): { digest(encoding: 'hex'): string }
  }
}
declare module 'node:timers/promises' {
  export function setTimeout(ms: number): Promise<void>
}
declare module 'node:util' {
  export function promisify(
    fn: unknown
  ): (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>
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
  export type ChildProcess = {
    pid?: number
    once(event: 'spawn', listener: () => void): ChildProcess
    once(event: 'error', listener: (error: Error) => void): ChildProcess
    once(event: 'exit', listener: (code: number | null) => void): ChildProcess
    unref(): void
    kill(signal?: string): boolean
  }
  export function spawn(
    file: string,
    args: string[],
    options: {
      detached?: boolean
      stdio?: 'ignore' | ('ignore' | number)[]
      env?: Record<string, string | undefined>
      windowsVerbatimArguments?: boolean
    }
  ): ChildProcess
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
