// 真实执行路径的超时：用 PATH 里的假 orca 脚本，绝不执行真的命令。
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { createRunOrca, locateOrcaCli } from './orca-cli'

test('命令超时后子进程被结束', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'task-manager-orca-cli-'))
  const saved = process.env.PATH
  try {
    const script = join(dir, 'orca')
    await writeFile(script, `#!/bin/sh\necho $$ > "${join(dir, 'pid')}"\nexec /bin/sleep 30\n`)
    await chmod(script, 0o755)
    process.env.PATH = dir
    assert.equal(await locateOrcaCli(), script)
    await assert.rejects(createRunOrca({ timeoutMs: 8000 })(['bot', 'list']), /已中止/)
    const pid = Number(await readFile(join(dir, 'pid'), 'utf8'))
    assert.ok(pid > 0)
    assert.throws(() => process.kill(pid, 0), /ESRCH/)
  } finally {
    process.env.PATH = saved
    await rm(dir, { recursive: true, force: true })
  }
})
