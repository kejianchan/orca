// 子任务详情「方案」「原型」「用例」页的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import { set } from 'orca'
import { passArmAtom } from './panel-pass-state'
import { openErrorAtom } from './panel-progress-state'
import { detailTabAtom } from './panel-state'
import {
  casesScenario,
  iso,
  progress,
  registered,
  run,
  subtaskScenario,
  withSubtasks
} from './panel-subtasks-fixtures'

const failedResult = {
  ref: registered.ref,
  products: registered.products,
  status: 'FAIL' as const,
  passed: 1,
  failed: 1,
  expected: 3,
  reasons: ['1 条用例失败'],
  source: 'panel' as const,
  runId: 'run-3',
  finishedAt: iso(0),
  evidenceDir: ''
}
const failed = { ...progress, acceptance: { 'sub-2': failedResult, 'id-T-3': failedResult } }

const detailOf = (subId: string) => ({ detail: { taskId: 'id-T-3', subId } })

/** 标签页不持久化，场景没法预置：读任务列表时顺手切过去。 */
const listOn = (tab: string, tasks: typeof withSubtasks) => () => {
  set(detailTabAtom, tab)
  return { tasks }
}

const planDoc = [
  '# T-3.2 开发进度展示',
  '',
  '## 目标',
  '',
  '在子任务详情里看到派发状态、阶段与**验收结果**，不用切到终端。',
  '',
  '| 部分 | 内容 |',
  '| --- | --- |',
  '| 进度 | 每条派发一行 |',
  '| 用例 | 直接列出，带结论 |',
  '',
  '- 面板可见时每 15 秒刷新',
  '- 路径一律用 `~` 显示'
].join('\n')

const planScenario = () => {
  const root = '/Users/demo/Documents/workspace/demo/feat-task-subtasks/.plan/t-3'
  const at = iso(-0.01)
  const file = (id: string, kind: 'text' | 'image', name: string) => ({
    id,
    kind,
    path: name ? `${root}/${name}` : '',
    by: 'Chen',
    at
  })
  const files = [
    file('f1', 'text', 'spec.md'),
    file(
      'f2',
      'text',
      'a-very-long-contract-file-name-that-has-to-truncate-at-the-narrowest-width.json'
    ),
    file('f4', 'text', '')
  ]
  const plan = { path: files[0].path, by: 'Chen', at, files }
  const tasks = withSubtasks.map((item) => ({
    ...item,
    ...(item.subtasks && {
      subtasks: item.subtasks.map((sub) => (sub.id === 'sub-2' ? { ...sub, plan } : sub))
    })
  }))
  const base = subtaskScenario(detailOf('sub-2'))
  return {
    ...base,
    requests: {
      ...base.requests,
      'tasks.list': listOn('plan', tasks),
      'subtasks.plan': () => ({
        plan: {
          ...plan,
          version: 'v',
          files: files.map((item) => ({ ...item, openable: item.path !== '' }))
        }
      }),
      'subtasks.planFile': () => ({ kind: 'text' as const, content: planDoc, hasMore: false })
    }
  }
}

/** 原型页：多张图、长文件名，最后一张是显示不了的 gif。 */
const prototypeScenario = () => {
  const at = iso(-0.01)
  const names = [
    '列表-浅色.png',
    '列表-深色.png',
    '新建弹窗.png',
    '详情页-很长的文件名会在格子里被截断-窄面板.png',
    '空状态.png',
    '加载动画.gif'
  ]
  const files = names.map((name, index) => ({
    id: `p${index}`,
    kind: 'image' as const,
    path: `/Users/demo/Documents/workspace/demo/.plan/t-3/${name}`,
    by: 'Chen',
    at
  }))
  const plan = { path: files[0].path, by: 'Chen', at, files }
  const tasks = withSubtasks.map((item) => ({
    ...item,
    ...(item.subtasks && {
      subtasks: item.subtasks.map((sub) => (sub.id === 'sub-2' ? { ...sub, plan } : sub))
    })
  }))
  const base = subtaskScenario(detailOf('sub-2'))
  return {
    ...base,
    requests: {
      ...base.requests,
      'tasks.list': listOn('prototype', tasks),
      'subtasks.plan': () => ({
        plan: { ...plan, version: 'v', files: files.map((item) => ({ ...item, openable: true })) }
      }),
      // 示例数据没有真实图片文件，缩略图位置只占位。
      'subtasks.planFile': ({ fileId }: { fileId: string }) =>
        fileId === 'p5'
          ? { kind: 'image' as const, reason: '不是静态的 png / jpg / webp，请点「打开」查看' }
          : { kind: 'image' as const, src: `plans/sub-2/${fileId}.png` }
    }
  }
}

/** 子任务详情停在「用例」页；sub-1 没有自己的登记，看的是父任务的。 */
const casesTabScenario = (subId: string) => {
  const tasks = withSubtasks.map((item) =>
    item.id === 'id-T-3' ? { ...item, acceptance: registered } : item
  )
  const base = casesScenario(run('failed', ['passed', 'failed', 'not_run'], ['1 条用例失败']))
  return {
    ...base,
    persisted: { plugin: detailOf(subId) },
    requests: {
      ...base.requests,
      'tasks.list': listOn('acceptance', tasks),
      'tasks.progress': () => failed
    }
  }
}

/** 就地验收执行中：分组、人工标记、展开着的截图清单。 */
const inPlaceScenario = () => {
  const base = casesTabScenario('sub-2')
  const current = run('running', ['passed', 'pending', 'pending'])
  return {
    ...base,
    persisted: {
      plugin: { ...detailOf('sub-2'), acceptanceOpenCases: { 'sub-2:T01': true } }
    },
    requests: {
      ...base.requests,
      'acceptance.cases': () => ({
        ref: registered.ref,
        products: registered.products,
        projectId: 'proj-1',
        projectRoot: '/Users/demo/work',
        cases: [
          { id: 'T01', title: '操作类用例带截图', scenario: null, manual: false },
          { id: 'M01', title: '面板最窄时没有横向滚动条', scenario: null, manual: true }
        ]
      }),
      'acceptance.status': () => ({
        run: { ...current, shots: { T01: ['T01.png', 'T01-1-打开菜单后的很长截图名称.png'] } },
        manualIds: ['M01'],
        manual: {},
        marksCorrupt: false
      })
    }
  }
}

/** 两边都没登记：直接通过。confirming = 确认打开着。 */
const directPassScenario = (confirming: boolean) => {
  const tasks = withSubtasks.map((item) => ({ ...item, acceptance: null }))
  const base = subtaskScenario(detailOf('sub-1'))
  const open = tasks.map((item) => ({
    ...item,
    ...(item.subtasks && {
      subtasks: item.subtasks.map((sub) =>
        sub.id === 'sub-1' ? { ...sub, status: 'doing' as const } : sub
      )
    })
  }))
  const list = listOn('acceptance', open)
  return {
    ...base,
    requests: {
      ...base.requests,
      'tasks.list': () => {
        if (confirming) {
          set(passArmAtom, { subId: 'sub-1', busy: false })
        }
        return list()
      }
    }
  }
}

/** 派发行打开失败：红字在被点的那一行下面。 */
const openFailedScenario = () => {
  const base = subtaskScenario(detailOf('sub-2'))
  return {
    ...base,
    requests: {
      ...base.requests,
      'tasks.list': () => {
        set(openErrorAtom, {
          ctx_b: '没能打开会话：会话可能已被清理，或所在工作区已删除'
        })
        return { tasks: withSubtasks }
      }
    }
  }
}

export const subtaskTabScenarios = {
  子任务派发打开失败: openFailedScenario(),
  子任务就地验收: inPlaceScenario(),
  子任务可直接通过: directPassScenario(false),
  子任务直接通过确认: directPassScenario(true),
  子任务方案页: planScenario(),
  子任务原型页: prototypeScenario(),
  子任务用例页: casesTabScenario('sub-2'),
  子任务用例页看父任务: casesTabScenario('sub-1')
}
