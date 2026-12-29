/** POSIX shell 单引号转义，路径里有空格（Application Support）也安全。 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}
