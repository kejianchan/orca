// 卡片的「⋯」菜单与卡片内删除确认；旧版 Orca 没有 Menu，退回展开一行按钮。
import { Box, Button, IconButton, Text, atom, h, read, set } from 'orca'
import type { Task } from './domain/task-model'
import { armDelete, deleteArmAtom, openEdit, pressDelete } from './panel-state'
import { RICH } from './panel-ui'

/** 旧版退回时，哪张卡片的按钮行开着。 */
const menuRowAtom = atom('cardMenuRow', '')

const menuLabel = (task: Task): string => `更多操作 ${task.key}`

export function CardMenuButton({ task }: { task: Task }) {
  const open = read(menuRowAtom) === task.id
  if (RICH) {
    // 按名字创建：具名 import Menu 会让旧版整个面板加载失败。
    return h('Menu', {
      label: menuLabel(task),
      size: 'xs',
      items: [
        { key: 'edit', label: '编辑', icon: 'edit' },
        { key: 'delete', label: '删除', icon: 'delete', tone: 'danger' }
      ],
      onAction: ({ key }: { key: string }) => {
        if (key === 'edit') {
          openEdit(task)
        } else {
          armDelete(task.id)
        }
      }
    })
  }
  return (
    <IconButton
      icon="more"
      label={menuLabel(task)}
      variant="ghost"
      size="xs"
      onPress={() => set(menuRowAtom, open ? '' : task.id)}
    />
  )
}

export function CardMenuRows({ task }: { task: Task }) {
  const armed = read(deleteArmAtom)?.id === task.id
  const open = !RICH && read(menuRowAtom) === task.id
  if (armed) {
    return (
      <Box direction="row" gap="xs" wrap justify="end">
        <Text size="xs" muted>
          删除后无法恢复
        </Text>
        <Button size="xs" variant="outline" tone="danger" onPress={() => void pressDelete(task.id)}>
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
          openEdit(task)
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
          armDelete(task.id)
        }}
      >
        删除
      </Button>
    </Box>
  ) : null
}
