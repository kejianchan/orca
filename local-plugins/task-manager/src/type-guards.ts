// 类型守卫：替代 `as` 断言，处理 JSON.parse / catch 里拿到的 unknown。

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 错误对象上的字符串 code（如 ENOENT）；没有则 undefined。 */
export function errorCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === 'string' ? error.code : undefined
}
