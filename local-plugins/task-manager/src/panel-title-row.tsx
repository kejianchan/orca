// 标题行：左侧编号与标题，右侧操作控件；任务卡片与子任务详情共用。
import { Box, Text, type OrcaNode } from 'orca'

export function TitleRow({
  itemKey,
  title,
  badge,
  children
}: {
  itemKey: string
  title: string
  badge?: OrcaNode
  children: OrcaNode
}) {
  return (
    <Box direction="row" gap="xs" wrap justify="between">
      {/* 160 是标题区的起算宽度：放不下时右侧控件整体换到下一行。 */}
      <Box direction="row" gap="xs" grow width={160}>
        <Box shrink={false}>
          <Text size="xs" muted>
            {itemKey}
          </Text>
        </Box>
        {badge ? <Box shrink={false}>{badge}</Box> : null}
        <Box grow minWidth={0}>
          <Text size="sm" weight="semibold">
            {title}
          </Text>
        </Box>
      </Box>
      <Box direction="row" gap="xs" wrap>
        {children}
      </Box>
    </Box>
  )
}
