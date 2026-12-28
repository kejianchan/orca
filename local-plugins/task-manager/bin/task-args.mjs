// 命令行参数解析。
import { CliError } from './task-data.mjs'

const VALUE_OPTIONS = [
  'note',
  'by',
  'title',
  'desc',
  'stage',
  'ref',
  'product',
  'workdir',
  'dispatch',
  'file',
  'text'
]
const FLAGS = ['remove', 'json']

export function parseArgs(argv) {
  const positional = []
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const eq = arg.indexOf('=')
    const name = arg.startsWith('--') ? arg.slice(2, eq === -1 ? undefined : eq) : ''
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (VALUE_OPTIONS.includes(name)) {
      let value = arg.slice(eq + 1)
      if (eq === -1) {
        value = argv[i + 1]
        i += 1
      }
      if (value === undefined) {
        throw new CliError(`参数 ${arg} 缺少内容。用 --help 查看用法`, 2)
      }
      if (name === 'file') {
        options.file = [...(options.file ?? []), value]
        // --file A B C：命令和编号都已给出时，紧跟的非参数也算文件。
        while (
          positional.length >= 2 &&
          argv[i + 1] !== undefined &&
          !argv[i + 1].startsWith('-')
        ) {
          options.file.push(argv[(i += 1)])
        }
      } else if (name === 'product') {
        options.product = [...(options.product ?? []), value]
      } else {
        options[name] = value
      }
    } else if (eq === -1 && FLAGS.includes(name)) {
      options[name] = true
    } else if (arg.startsWith('-') && arg.length > 1) {
      throw new CliError(`不认识的参数：${arg}。用 --help 查看用法`, 2)
    } else {
      positional.push(arg)
    }
  }
  return { positional, options }
}
