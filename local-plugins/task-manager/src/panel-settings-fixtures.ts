// 验收设置相关的 `orca plugin check` 场景，数据都是虚构的。
import type { AcceptanceProject, AcceptanceProjectDraft } from './domain/task-model'
import { bots, iso, sha, subtaskScenario, withSubtasks } from './panel-subtasks-fixtures'

const projectDraft = {
  root: '/Users/demo/Documents/workspace/demo',
  qaName: 'demo-qa',
  qaPath: '/Users/demo/Documents/workspace/demo/.qa',
  profile: 'orca',
  envFile: '/Users/demo/.qa/demo.env',
  runnerSource: '/Users/demo/Documents/workspace/ai_standard',
  runnerSha: sha
}

const settingsScenario = (
  state: { form: unknown },
  answer: { projects?: AcceptanceProject[]; suggestions?: AcceptanceProjectDraft[] } = {}
) => ({
  requests: {
    'tasks.list': () => ({ tasks: withSubtasks }),
    'tasks.bots': () => ({ bots }),
    'acceptance.projects': () => ({ projects: [], suggestions: [], ...answer })
  },
  persisted: { plugin: { acceptanceSettings: state } }
})

const projectForm = (over: Record<string, unknown> = {}) => ({
  form: { token: 1, id: 'proj-1', values: projectDraft, fromSetup: false, error: null, ...over }
})

export const settingsScenarios = {
  验收设置列表: settingsScenario(
    { form: null },
    { projects: [{ id: 'proj-1', ...projectDraft, updatedAt: iso(-1) }] }
  ),
  验收设置有旧配置: settingsScenario(
    { form: null },
    { suggestions: [{ ...projectDraft, root: '' }] }
  ),
  验收设置为空: settingsScenario({ form: null }),
  验收设置编辑: settingsScenario(projectForm()),
  验收设置保存出错: settingsScenario(
    projectForm({ error: { field: 'qaPath', message: '不是 git 仓库' } })
  ),
  用例页项目未设置: {
    ...subtaskScenario({ acceptanceView: { taskId: 'id-T-3', subId: 'sub-2' } }),
    requests: {
      'tasks.list': () => ({ tasks: withSubtasks }),
      'tasks.bots': () => ({ bots }),
      'acceptance.cases': () => {
        throw Object.assign(
          new Error('还没有设置这个项目的验收，请先到「验收设置」填写。没有使用用例仓库 qa 的项目'),
          { code: 'project_unset' }
        )
      },
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false })
    }
  }
}
