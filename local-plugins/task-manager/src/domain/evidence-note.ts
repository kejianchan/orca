// 消息里「过程文件放哪」那一段。纯函数。
import { shellQuote } from './shell-quote'

/** list=false：认出了唯一一个项目，只写它的目录。 */
export type EvidencePlaces = {
  list: boolean
  projects: readonly { root: string; evidenceDir: string }[]
}

/** 一个项目设置都没有时返回空，消息不变。 */
export function evidenceLines(places?: EvidencePlaces): string[] {
  if (!places || places.projects.length === 0) {
    return []
  }
  const { list, projects } = places
  const dir = list ? '<证据目录>' : projects[0].evidenceDir
  return [
    '',
    '—— 过程文件与验收证据 ——',
    ...(list
      ? [
          '按你所在的项目选证据目录：',
          ...projects.map((item) => `- ${item.root} → ${shellQuote(item.evidenceDir)}`)
        ]
      : []),
    `过程文件（TASK、brief、审查记录、检查日志、报告）放 ${dir}/<用例名>/work/，不要提交。`,
    `在终端自测（accept.mjs）和合并前检查（preflight.mjs）时加 --evidence-root ${list ? dir : shellQuote(dir)}`
  ]
}
