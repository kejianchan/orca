import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { i18n } from '@/i18n/i18n'
import type { Bot } from '../../../../shared/bot-types'
import type { ReviewDispatchSegment } from './orchestration-board-review-dispatch-plan'

function text(zhText: string, enText: string): string {
  return (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('zh') ? zhText : enText
}

function segmentLabel(segment: ReviewDispatchSegment): string {
  return `${segment.project.name} › ${segment.context.workspaceName}`
}

/** A bot picker; the project's derived default carries a mark. */
function BotSelect({
  bots,
  value,
  defaultId,
  onChange,
  placeholder
}: {
  bots: readonly Bot[]
  value: string | null
  defaultId: string | null
  onChange: (botId: string) => void
  placeholder: string
}): React.JSX.Element {
  return (
    <Select value={value ?? undefined} onValueChange={onChange}>
      <SelectTrigger size="sm" className="w-56">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {bots.map((candidate) => (
          <SelectItem key={candidate.id} value={candidate.id}>
            {candidate.name}
            {candidate.id === defaultId ? text('（默认）', ' (default)') : ''}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Where each workspace's entries go: a bot per segment (with a "same bot for all" shortcut), or a worker per workspace. */
export function ReviewDispatchSegmentRows({
  segments,
  bots,
  kind,
  botIdOf,
  defaultBotIdOf,
  onPickBot,
  onPickAllBots,
  mergeGroups,
  merged,
  onToggleMerge
}: {
  segments: readonly ReviewDispatchSegment[]
  bots: readonly Bot[]
  kind: 'bot' | 'worker'
  botIdOf: (segment: ReviewDispatchSegment) => string | null
  defaultBotIdOf: (segment: ReviewDispatchSegment) => string | null
  onPickBot: (segment: ReviewDispatchSegment, botId: string) => void
  onPickAllBots: (botId: string) => void
  /** Groups of two or more segments sharing a project and bot; empty when merging is off. */
  mergeGroups: ReadonlyMap<string, readonly ReviewDispatchSegment[]>
  merged: ReadonlySet<string>
  onToggleMerge: (groupId: string, on: boolean) => void
}): React.JSX.Element {
  const placeholder = text('选择 Bot', 'Pick a bot')
  return (
    <div className="flex flex-col gap-1.5">
      {kind === 'bot' && segments.length > 1 ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {text('全部改为', 'Same bot for all')}
          <BotSelect
            bots={bots}
            value={null}
            defaultId={null}
            onChange={onPickAllBots}
            placeholder={placeholder}
          />
        </div>
      ) : null}
      <ul className="flex flex-col gap-1 rounded-md border border-border p-1.5">
        {segments.map((segment) => (
          <li key={segment.key} className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate" title={segmentLabel(segment)}>
              {segmentLabel(segment)}
              <span className="ml-1.5 text-2xs text-muted-foreground">
                {text(`${segment.entries.length} 条`, `${segment.entries.length}`)}
              </span>
            </span>
            {kind === 'bot' ? (
              <BotSelect
                bots={bots}
                value={botIdOf(segment)}
                defaultId={defaultBotIdOf(segment)}
                onChange={(botId) => onPickBot(segment, botId)}
                placeholder={placeholder}
              />
            ) : (
              <span className="shrink-0 text-2xs text-muted-foreground">
                {text('单独起一个 worker', 'Own agent')}
              </span>
            )}
          </li>
        ))}
      </ul>
      {[...mergeGroups].map(([groupId, list]) => {
        const first = list[0]!
        const botName = bots.find((bot) => bot.id === botIdOf(first))?.name ?? ''
        return (
          <label key={groupId} className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
            <Checkbox
              size="sm"
              checked={merged.has(groupId)}
              onCheckedChange={(value) => onToggleMerge(groupId, value === true)}
            />
            {text(
              `合并为一条：${first.project.name} 的 ${list.length} 个工作区发给 ${botName}`,
              `Merge into one message: ${list.length} workspaces of ${first.project.name} to ${botName}`
            )}
          </label>
        )
      })}
    </div>
  )
}
