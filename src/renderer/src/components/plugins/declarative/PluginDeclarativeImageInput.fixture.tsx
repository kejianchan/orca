import { defineFixture } from '../../../component-fixtures/component-fixture'
import { parsePluginDeclarativeTree } from '../../../../../shared/plugins/declarative/plugin-declarative-tree'
import { PluginDeclarativeView } from './PluginDeclarativeView'

const node = (type: string, props: object, children: unknown[] = [], key?: string) => ({
  type,
  props,
  children,
  ...(key ? { key } : {})
})

const input = (disabled: boolean) =>
  node(
    'ImageInput',
    { label: 'Screenshots', disabled, onAdd: { $callback: 'add' }, onReject: { $callback: 'no' } },
    [],
    'input'
  )

const row = (name: string, key: string) =>
  node(
    'Box',
    { direction: 'row', gap: 'sm', align: 'center' },
    [
      node('Box', { shrink: false }, [
        node('Image', { src: 'shot.png', alt: name, source: 'data', size: 'xs', fit: 'cover' })
      ]),
      node('Box', { grow: true, minWidth: 0 }, [
        node('Text', { size: 'xs', truncate: true }, [name])
      ]),
      node('Box', { shrink: false }, [node('Button', { size: 'xs', variant: 'ghost' }, ['Remove'])])
    ],
    key
  )

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function view(tree: unknown) {
  const parsed = parsePluginDeclarativeTree(tree)
  if (!parsed.ok) {
    throw new Error(parsed.error)
  }
  return (
    <PluginDeclarativeView
      tree={parsed.tree}
      onEvent={(callback, args) => console.log('event', callback, JSON.stringify(args))}
      onLoadImage={() => ({ url: Promise.resolve(PIXEL), release: () => {} })}
      onAddImage={async ({ name, bytes, preview }) => {
        console.log('add', name, bytes.length, preview?.length ?? 0)
        return {
          ok: true,
          src: 'uploads/a.png',
          preview: 'uploads/a.png',
          name,
          size: bytes.length
        }
      }}
    />
  )
}

export const idle = defineFixture({ width: 320, render: () => view(input(false)) })

export const dragging = defineFixture({
  width: 320,
  render: () => view(input(false)),
  interact: async (frame) => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'a.png', { type: 'image/png' }))
    frame
      .querySelector('button')
      ?.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: data }))
  }
})

export const full = defineFixture({ width: 320, render: () => view(input(true)) })

export const form = defineFixture({
  width: 260,
  render: () =>
    view(
      node('Stack', { gap: 'sm' }, [
        node('Textarea', { label: 'Description', rows: 3 }),
        node('Stack', { gap: 'xs' }, [
          input(false),
          row('login-page.png', 'a'),
          row('a-very-long-screenshot-file-name-that-must-truncate-2026-12-24.png', 'b'),
          node('Text', { size: 'xs', tone: 'danger' }, [
            '"big.png" is larger than 10 MB and was not added'
          ])
        ])
      ])
    )
})
