import { expect, it } from 'vitest'
import { expandTildeSelector, replaceHomePrefix } from './review-checklist-home-path'

it('writes only the home path prefix as ~', () => {
  const text = [
    '工作区：w（repo::/Users/me/code/w）',
    '见 /Users/me/code/a.ts 与 (/Users/me)',
    '/Users/meow/x 与 /mnt/Users/me/x 不动'
  ].join('\n')
  expect(replaceHomePrefix(text, '/Users/me')).toBe(
    [
      '工作区：w（repo::~/code/w）',
      '见 ~/code/a.ts 与 (~)',
      '/Users/meow/x 与 /mnt/Users/me/x 不动'
    ].join('\n')
  )
})

it('expands ~ in workspace selectors only where a path starts', () => {
  expect(expandTildeSelector('id:repo::~/code/w', '/Users/me')).toBe('id:repo::/Users/me/code/w')
  expect(expandTildeSelector('path:~/code/w', '/Users/me')).toBe('path:/Users/me/code/w')
  expect(expandTildeSelector('id:repo::/w/~x', '/Users/me')).toBe('id:repo::/w/~x')
})
