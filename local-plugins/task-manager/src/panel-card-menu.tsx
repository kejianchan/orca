// 任务卡片与子任务详情的「⋯」菜单和就地删除确认；旧版 Orca 没有 Menu，退回展开一行按钮。
import { Box, Button, IconButton, Text, atom, h, read, set } from 'orca'
import { armDelete, deleteArmAtom } from './panel-state'
import { RICH } from './panel-ui'

export type MenuTarget = {
  id: string
  key: string
  edit: () => void
  confirmDelete: () => Promise<void>
}

/** 旧版退回时，哪一项的按钮行开着。 */
const menuRowAtom = atom('cardMenuRow', '')

const menuLabel = (target: MenuTarget): string => `更多操作 ${target.key}`

export function MenuButton({ target }: { target: MenuTarget }) {
  const open = read(menuRowAtom) === target.id
  if (RICH) {
    // 按名字创建：具名 import Menu 会让旧版整个面板加载失败。
    return h('Menu', {
      label: menuLabel(target),
      size: 'xs',
      items: [
        { key: 'edit', label: '编辑', icon: 'edit' },
        { key: 'delete', label: '删除', icon: 'delete', tone: 'danger' }
      ],
      onAction: ({ key }: { key: string }) => {
        if (key === 'edit') {
          target.edit()
        } else {
          armDelete(target.id)
        }
      }
    })
  }
  return (
    <IconButton
      icon="more"
      label={menuLabel(target)}
      variant="ghost"
      size="xs"
      onPress={() => set(menuRowAtom, open ? '' : target.id)}
    />
  )
}

export function MenuRows({ target }: { target: MenuTarget }) {
  const armed = read(deleteArmAtom)?.id === target.id
  const open = !RICH && read(menuRowAtom) === target.id
  if (armed) {
    return (
      <Box direction="row" gap="xs" wrap justify="end">
        <Text size="xs" muted>
          删除后无法恢复
        </Text>
        <Button
          size="xs"
          variant="outline"
          tone="danger"
          onPress={() => void target.confirmDelete()}
        >
          确认删除
        </Button>
        <Button size="xs" variant="ghost" onPress={() => set(deleteArmAtom, null)}>
          取消
        </Button>
      </Box>
    )
  }
  return open ? (
    <Box direction="row" gap="xs" wrap justify="end">
      <Button
        size="xs"
        variant="outline"
        icon="edit"
        onPress={() => {
          set(menuRowAtom, '')
          target.edit()
        }}
      >
        编辑
      </Button>
      <Button
        size="xs"
        variant="outline"
        tone="danger"
        icon="delete"
        onPress={() => {
          set(menuRowAtom, '')
          armDelete(target.id)
        }}
      >
        删除
      </Button>
    </Box>
  ) : null
}
