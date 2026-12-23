import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { PluginDeclarativeProps } from '../../../../../shared/plugins/declarative/plugin-declarative-catalog'
import type { PluginDeclarativeEmit } from './PluginDeclarativeControls'
import { PluginDeclarativeIconGlyph } from './plugin-declarative-icons'

const TRIGGER_SIZE = { xs: 'icon-xs', sm: 'icon-sm', md: 'icon' } as const

/** An icon button over a list of actions. Picking one never grants the panel a user gesture. */
export function PluginDeclarativeMenu({
  props,
  emit
}: {
  props: PluginDeclarativeProps<'Menu'>
  emit: PluginDeclarativeEmit
}): React.JSX.Element {
  const callback = props.onAction?.$callback
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size={TRIGGER_SIZE[props.size ?? 'sm']}
              disabled={props.disabled}
              aria-label={props.label}
            >
              <PluginDeclarativeIconGlyph name={props.icon ?? 'more'} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {props.label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="max-w-72">
        {props.items.map((item) => (
          <DropdownMenuItem
            key={item.key}
            variant={item.tone === 'danger' ? 'destructive' : 'default'}
            disabled={item.disabled}
            onSelect={() => {
              if (callback) {
                emit(callback, [{ key: item.key }])
              }
            }}
          >
            {item.icon ? <PluginDeclarativeIconGlyph name={item.icon} /> : null}
            <span className="min-w-0 break-words">{item.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
