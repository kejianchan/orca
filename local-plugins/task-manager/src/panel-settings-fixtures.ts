// 验收设置相关的 `orca plugin check` 场景，数据都是虚构的。
import type { AcceptanceProject, AcceptanceProjectDraft } from './domain/task-model'
import { bots, iso, sha, subtaskScenario, withSubtasks } from './panel-subtasks-fixtures'

const projectDraft = {
  root: '/Users/demo/Documents/workspace/demo',
  qaName: 'demo-qa',
  qaPath: '/Users/demo/Documents/workspace/demo/.qa',
  casesDir: 'cases',
  profile: 'orca',
  envFile: '/Users/demo/.qa/demo.env',
  runnerSource: '/Users/demo/Documents/workspace/ai_standard',
  runnerSha: sha,
  evidenceDir: ''
}

const settingsScenario = (
  state: { form: unknown },
  answer: { projects?: AcceptanceProject[]; suggestions?: AcceptanceProjectDraft[] } = {}
) => ({
  requests: {
    'tasks.list': () => ({ tasks: withSubtasks }),
    'tasks.bots': () => ({ bots }),
    'acceptance.projects': () => ({ projects: [], suggestions: [], home: '/Users/demo', ...answer })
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
  验收设置非默认目录: settingsScenario(
    { form: null },
    {
      projects: [
        { id: 'proj-1', ...projectDraft, updatedAt: iso(-1) },
        {
          id: 'proj-2',
          ...projectDraft,
          root: '/Users/demo/Documents/workspace/docs',
          qaName: 'erp-docs',
          casesDir: 'qa/automation/cases',
          updatedAt: iso(-1)
        }
      ]
    }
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
  验收设置用例目录出错: settingsScenario(
    projectForm({
      values: { ...projectDraft, casesDir: 'qa/automations/cases' },
      error: {
        field: 'casesDir',
        message: '用例仓库当前提交里没有 qa/automations/cases 这个目录'
      }
    })
  ),
  用例页读不到清单: {
    ...subtaskScenario({ acceptanceView: { taskId: 'id-T-3', subId: 'sub-2' } }),
    requests: {
      'tasks.list': () => ({ tasks: withSubtasks }),
      'tasks.bots': () => ({ bots }),
      'acceptance.cases': () => {
        throw Object.assign(
          new Error(
            '读不到验收用例：用例仓库 /Users/demo/Documents/workspace/docs 里读不到登记提交的 cases/demo/manifest.json。请核对「验收设置」里的用例目录（现在是 cases）'
          ),
          { code: 'cases_unavailable' }
        )
      },
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false })
    }
  },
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
