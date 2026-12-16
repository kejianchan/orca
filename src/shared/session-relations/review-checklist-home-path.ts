// Keeps the owner's home directory (and so the user name in it) out of what the board sends: `~` stands for it.

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Replaces the home directory as a path prefix with `~`; a longer name that merely starts with it is left alone. */
export function replaceHomePrefix(text: string, home: string): string {
  const trimmed = home.replace(/[\\/]+$/, '')
  if (!trimmed || trimmed === '/') {
    return text
  }
  const forms = [...new Set([trimmed, trimmed.replaceAll('\\', '/')])].map(escapeRegExp)
  return text.replace(new RegExp(`(?<![\\w./\\\\~-])(?:${forms.join('|')})(?![\\w.-])`, 'g'), '~')
}

/** Expands the `~` of a workspace selector (`id:<repoId>::~/x`, `path:~/x`) to the home directory. */
export function expandTildeSelector(selector: string, home: string): string {
  return selector.replace(/^(path:|id:.*?::)~(?=[\\/]|$)/, (_all, head: string) => `${head}${home}`)
}
