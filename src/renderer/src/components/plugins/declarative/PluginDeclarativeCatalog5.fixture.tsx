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
