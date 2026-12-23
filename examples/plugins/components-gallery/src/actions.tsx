import { atom, Badge, h, read, Row, Select, set, Stack, Text, ui } from 'orca'

const status = atom('gallery.status', 'progress')
const picked = atom('gallery.picked', '')

const STATUSES = [
  { value: 'todo', label: 'To do', tone: 'neutral' },
  { value: 'progress', label: 'In progress', tone: 'info' },
  { value: 'review', label: 'In review', tone: 'warning' },
  { value: 'done', label: 'Done', tone: 'success' },
  { value: 'blocked', label: 'Blocked', tone: 'danger' }
] as const

// Catalog 5, checked once: older Orca gets the fallback and never sees a new prop.
export function ActionsTab() {
  if (ui.catalog < 5) {
    return <Text muted>Update Orca to see menus, soft badges and option dots.</Text>
  }
  return (
    <Stack gap="md">
      <Row gap="sm" wrap>
        {STATUSES.map((item) => (
          <Badge key={item.value} appearance="soft" tone={item.tone}>
            {item.label}
          </Badge>
        ))}
      </Row>
      <Row gap="sm">
        <Select
          label="Status"
          labelHidden
          size="xs"
          value={read(status)}
          options={STATUSES}
          onChange={(value) => set(status, value)}
        />
        {/* By name: a named `Menu` import would fail to load on an older Orca. */}
        {h('Menu', {
          label: 'More actions',
          items: [
            { key: 'edit', label: 'Edit', icon: 'edit' },
            { key: 'archive', label: 'Archive', disabled: true },
            { key: 'delete', label: 'Delete', icon: 'delete', tone: 'danger' }
          ],
          onAction: ({ key }: { key: string }) => set(picked, key)
        })}
      </Row>
      {ui.has('Steps')
        ? h('Steps', {
            label: 'Stage',
            steps: [
              { key: 'plan', label: 'Plan', status: 'done' },
              { key: 'dev', label: 'Build', status: 'current' },
              { key: 'test', label: 'Test', status: 'pending' },
              { key: 'review', label: 'Review', status: 'pending' }
            ]
          })
        : null}
      <Text muted size="xs">
        {read(picked) ? `Picked: ${read(picked)}` : 'Nothing picked yet.'}
      </Text>
    </Stack>
  )
}
