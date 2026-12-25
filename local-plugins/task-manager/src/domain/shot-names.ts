// 截图的编号与文件名规则：数据文件和面板给的值要拼进路径前先过这里。纯 TS。
import type { TaskShot } from './task-model'

const OWNER_KEY = /^T-\d+(\.\d+)?$/
const SEGMENT = /^[A-Za-z0-9_-]{1,100}$/
const SHOT_FILE = /^[A-Za-z0-9_-]{1,100}\.(png|jpg|webp|gif)$/

export const isOwnerKey = (key: string): boolean => OWNER_KEY.test(key)
export const isSegment = (value: string): boolean => SEGMENT.test(value)
export const isShotFile = (file: string): boolean => SHOT_FILE.test(file)

/** 编号和文件名都能安全拼进路径的项。 */
export function safeShots(key: string, shots: readonly TaskShot[] | undefined): TaskShot[] {
  return isOwnerKey(key)
    ? (shots ?? []).filter((shot) => isSegment(shot.id) && isShotFile(shot.file))
    : []
}
