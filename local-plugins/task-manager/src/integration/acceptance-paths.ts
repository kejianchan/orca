// 项目设置用到的路径与 git 查询。
import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

export function expandHome(path: string): string {
  return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

/** 解析软链接；不存在的尾部原样接在最近的已存在目录后面（工作目录可能已删）。 */
export async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await canonical(parent), basename(path))
  }
}

/** child 是否就是 root 或在它之内（两者都须先 canonical）。 */
export function isWithin(root: string, child: string): boolean {
  const rest = relative(root, child)
  return rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
}

export async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() === true
}

export function git(repo: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', repo, ...args], { maxBuffer: 8 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    )
  })
}

const succeeds = (repo: string, args: string[]): Promise<boolean> =>
  git(repo, args).then(
    () => true,
    () => false
  )

/** path 本身是一个 git 仓库（不是仓库里的子目录）。 */
export async function isGitRepo(path: string): Promise<boolean> {
  const prefix = await git(path, ['rev-parse', '--show-prefix']).catch(() => null)
  return prefix !== null && prefix.trim() === ''
}

export const hasObject = (repo: string, object: string): Promise<boolean> =>
  succeeds(repo, ['cat-file', '-e', object])

/** repo 当前提交里 dir 是不是目录（是文件不算）。 */
export const hasDirectory = (repo: string, dir: string): Promise<boolean> =>
  git(repo, ['cat-file', '-t', `HEAD:${dir}`]).then(
    (type) => type.trim() === 'tree',
    () => false
  )
