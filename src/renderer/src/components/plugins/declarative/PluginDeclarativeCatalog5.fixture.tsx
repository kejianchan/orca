import { defineFixture } from '../../../component-fixtures/component-fixture'
import { parsePluginDeclarativeTree } from '../../../../../shared/plugins/declarative/plugin-declarative-tree'
import { PluginDeclarativeView } from './PluginDeclarativeView'

const node = (type: string, props: object, children: unknown[] = [], key?: string) => ({
  type,
  props,
  children,
  ...(key ? { key } : {})
})

const TONES = ['neutral', 'accent', 'info', 'success', 'warning', 'danger']
const DOTS = TONES.filter((tone) => tone !== 'accent')
const onEvent = (): void => {}

const badges = (key: string, soft: boolean) =>
  node(
    'Row',
    { gap: 'sm', wrap: true },
    TONES.map((tone) =>
      node('Badge', soft ? { tone, appearance: 'soft' } : { tone }, [tone], tone)
    ),
    key
  )

const options = DOTS.map((tone) => ({ value: tone, label: `Status ${tone}`, tone }))

const controls = node('Row', { gap: 'sm' }, [
  ...['info', 'warning'].map((tone) =>
    node(
      'Select',
      { label: tone, labelHidden: true, size: 'xs', defaultValue: tone, options },
      [],
      tone
    )
  ),
  node(
    'Menu',
    {
      label: 'More actions',
      items: [
        { key: 'edit', label: 'Edit', icon: 'edit' },
        { key: 'archive', label: 'Archive', disabled: true },
        { key: 'delete', label: 'Delete', icon: 'delete', tone: 'danger' }
      ]
    },
    [],
    'menu'
  )
])

const parsed = parsePluginDeclarativeTree(
  node('Stack', {}, [
    badges('plain', false),
    badges('soft', true),
    node('Box', { padding: 'sm', background: 'muted', radius: 'md' }, [badges('muted', true)]),
    node('Card', {}, [badges('card', true)]),
    controls,
    node('Menu', { label: 'In a stack', items: [] })
  ])
)
const tree = parsed.ok ? parsed.tree : null

const render = () => <PluginDeclarativeView tree={tree} onEvent={onEvent} />

const press = (element: Element | null | undefined, key: string): void => {
  element?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
}

export const overview = defineFixture({ width: 360, render })

export const selectOpen = defineFixture({
  width: 360,
  render,
  interact: (frame) => press(frame.querySelector('[data-slot="select-trigger"]'), 'Enter')
})

export const menuOpen = defineFixture({
  width: 360,
  render,
  interact: (frame) => press(frame.querySelector('[aria-label="More actions"]'), 'Enter')
})

const steps = (statuses: string[], labels = ['方案', '开发', '测试', '审查']) =>
  node('Steps', {
    label: '阶段',
    steps: labels.map((label, index) => ({ key: `${index}`, label, status: statuses[index] }))
  })

const STAGE = ['done', 'current', 'pending', 'pending']

const stepsParsed = parsePluginDeclarativeTree(
  node('Stack', {}, [
    node('Box', { padding: 'sm', background: 'muted', radius: 'md' }, [steps(STAGE)], 'muted'),
    node('Card', {}, [steps(STAGE)], 'card'),
    node(
      'List',
      {},
      [node('ListItem', { title: 'T-1.4', onPress: { $callback: 'open' } }, [steps(STAGE)])],
      'list'
    ),
    steps(
      ['done', 'done', 'current', 'pending'],
      ['Planning', 'Implementation', 'Verification', 'Review']
    )
  ])
)

export const steps360 = defineFixture({
  width: 360,
  render: () => (
    <PluginDeclarativeView tree={stepsParsed.ok ? stepsParsed.tree : null} onEvent={onEvent} />
  )
})

// A mostly white screenshot, the case whose edge has to show on a light panel.
const SHOT = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#fff"/><rect x="80" y="80" width="520" height="56" fill="#bbb"/><rect x="80" y="200" width="1280" height="620" fill="#eee"/></svg>'
)}`
const loadShot = (path: string) => ({
  url: Promise.resolve(path === 'missing.png' ? null : SHOT),
  release: () => {}
})

const shotsParsed = parsePluginDeclarativeTree(
  node('Stack', { gap: 'sm' }, [
    node('Image', { src: 'a.png', alt: 'C-1 login page', source: 'data', zoom: true }, [], 'a'),
    node('Text', {}, ['C-1-login.png'], 'name'),
    node('Image', { src: 'missing.png', alt: 'C-2', source: 'data', zoom: true }, [], 'missing'),
    node('Image', { src: 'b.png', alt: 'Small', size: 'md', zoom: true }, [], 'small')
  ])
)

const renderShots = () => (
  <PluginDeclarativeView
    tree={shotsParsed.ok ? shotsParsed.tree : null}
    onEvent={onEvent}
    onLoadImage={loadShot}
  />
)

export const shots360 = defineFixture({ width: 360, render: renderShots })

export const shotsNarrow = defineFixture({ width: 260, render: renderShots })

export const shotsFocused = defineFixture({
  width: 360,
  render: renderShots,
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    const options: FocusOptions & { focusVisible: boolean } = { focusVisible: true }
    frame.querySelector<HTMLElement>('button')?.focus(options)
  }
})

export const shotsZoomed = defineFixture({
  width: 360,
  render: renderShots,
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    frame.querySelector<HTMLElement>('button')?.click()
  }
})
