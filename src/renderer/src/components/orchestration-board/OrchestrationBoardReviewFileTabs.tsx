import { useEffect, useRef } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { drawerText } from './orchestration-board-review-file-drawer-actions'
import { isTabDirty, type DrawerTab } from './orchestration-board-review-file-drawer-store'

function fullPath(tab: DrawerTab): string {
  return tab.filePath ?? tab.location.path
}

function baseName(tab: DrawerTab): string {
  return fullPath(tab).split(/[\\/]/).at(-1) ?? fullPath(tab)
}

/** The file name, with its parent folder added when another open tab shares the name. */
export function drawerTabLabel(tab: DrawerTab, tabs: readonly DrawerTab[]): string {
  const name = baseName(tab)
  const clash = tabs.some((other) => other.id !== tab.id && baseName(other) === name)
  if (!clash) {
    return name
  }
  const parent = fullPath(tab).split(/[\\/]/).at(-2)
  return parent ? `${parent}/${name}` : name
}

function DirtyDot(): React.JSX.Element {
  return (
    <span
      aria-label={drawerText('有未保存的修改', 'Unsaved changes')}
      className="size-1.5 rounded-full bg-foreground"
    />
  )
}

export function OrchestrationBoardReviewFileTabs({
  tabs,
  activeId,
  onSelect,
  onClose,
  onCloseMany,
  onCopyPath,
  onOpenInEditor
}: {
  tabs: readonly DrawerTab[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onCloseMany: (ids: string[]) => void
  onCopyPath: (tab: DrawerTab) => void
  onOpenInEditor: (tab: DrawerTab) => void
}): React.JSX.Element {
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = Array.from(strip.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? []).find(
      (node) => node.dataset.tabId === activeId
    )
    el?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [activeId, tabs.length])

  return (
    <div className="flex h-9 shrink-0 items-stretch border-b border-border">
      <div
        ref={strip}
        role="tablist"
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto scrollbar-sleek"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId
          const dirty = isTabDirty(tab)
          return (
            <ContextMenu key={tab.id}>
              <ContextMenuTrigger asChild>
                <div
                  role="tab"
                  aria-selected={active}
                  data-tab-id={tab.id}
                  title={`${fullPath(tab)}\n${tab.workspace.name}`}
                  onClick={() => onSelect(tab.id)}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault()
                      onClose(tab.id)
                    }
                  }}
                  className={cn(
                    'group flex max-w-48 shrink-0 cursor-pointer items-center gap-1.5 border-r border-border pr-1.5 pl-3 text-xs',
                    active
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  )}
                >
                  <span className="truncate">{drawerTabLabel(tab, tabs)}</span>
                  <button
                    type="button"
                    aria-label={drawerText('关闭标签', 'Close tab')}
                    onClick={(event) => {
                      event.stopPropagation()
                      onClose(tab.id)
                    }}
                    className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {dirty ? (
                      <>
                        <span className="group-hover:hidden">
                          <DirtyDot />
                        </span>
                        <X className="hidden size-3 group-hover:block" aria-hidden />
                      </>
                    ) : (
                      <X
                        className={cn('size-3', active ? '' : 'opacity-0 group-hover:opacity-100')}
                        aria-hidden
                      />
                    )}
                  </button>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem onSelect={() => onClose(tab.id)}>
                  {drawerText('关闭', 'Close')}
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={tabs.length < 2}
                  onSelect={() =>
                    onCloseMany(tabs.filter((other) => other.id !== tab.id).map((o) => o.id))
                  }
                >
                  {drawerText('关闭其他', 'Close others')}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => onCloseMany(tabs.map((other) => other.id))}>
                  {drawerText('关闭全部', 'Close all')}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => onCopyPath(tab)}>
                  {drawerText('复制路径', 'Copy path')}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => onOpenInEditor(tab)}>
                  {drawerText('在编辑器中打开', 'Open in editor')}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={drawerText('全部标签', 'All tabs')}
            className="flex w-8 shrink-0 cursor-pointer items-center justify-center border-l border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronDown className="size-3.5" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80">
          {tabs.map((tab) => (
            <DropdownMenuItem key={tab.id} onSelect={() => onSelect(tab.id)}>
              <span className={cn('truncate', tab.id === activeId && 'font-semibold')}>
                {drawerTabLabel(tab, tabs)}
              </span>
              {isTabDirty(tab) ? <DirtyDot /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
