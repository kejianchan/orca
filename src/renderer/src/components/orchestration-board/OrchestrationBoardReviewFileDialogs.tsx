import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  drawerText,
  resolveDrawerConflict,
  type ConflictChoice
} from './orchestration-board-review-file-drawer-actions'
import type { DrawerConflict, DrawerTab } from './orchestration-board-review-file-drawer-store'
import { drawerTabLabel } from './OrchestrationBoardReviewFileTabs'

export type LeavePrompt = { ids: string[]; onProceed: () => void; closing?: boolean }

function parentDir(tab: DrawerTab): string {
  const path = (tab.filePath ?? tab.location.path).replace(/\\/g, '/')
  return path.slice(0, path.lastIndexOf('/') + 1)
}

/** Save / discard / cancel for one dirty file, or a checklist when several are dirty. */
export function UnsavedChangesDialog({
  prompt,
  tabs,
  onSave,
  onDiscard,
  onCancel
}: {
  prompt: LeavePrompt
  tabs: readonly DrawerTab[]
  /** `keep` are saved; the rest of the prompt's files are discarded. */
  onSave: (keep: string[]) => void
  onDiscard: () => void
  onCancel: () => void
}): React.JSX.Element {
  const listed = tabs.filter((tab) => prompt.ids.includes(tab.id))
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(() => new Set())
  const keep = listed.filter((tab) => !unchecked.has(tab.id)).map((tab) => tab.id)
  const multi = listed.length > 1
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent size={multi ? 'list' : 'confirm'}>
        <DialogHeader>
          <DialogTitle>
            {multi
              ? drawerText(
                  `有 ${listed.length} 个文件未保存`,
                  `${listed.length} files have unsaved changes`
                )
              : drawerText(
                  `${listed[0] ? drawerTabLabel(listed[0], tabs) : ''} 有未保存的修改`,
                  `${listed[0] ? drawerTabLabel(listed[0], tabs) : ''} has unsaved changes`
                )}
          </DialogTitle>
          <DialogDescription>
            {drawerText('不保存的修改会丢失。', 'Changes you do not save are lost.')}
          </DialogDescription>
        </DialogHeader>
        {multi ? (
          <ul className="flex max-h-60 flex-col gap-1.5 overflow-y-auto scrollbar-sleek">
            {listed.map((tab) => (
              <li key={tab.id} className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={!unchecked.has(tab.id)}
                  onCheckedChange={(checked) =>
                    setUnchecked((current) => {
                      const next = new Set(current)
                      if (checked) {
                        next.delete(tab.id)
                      } else {
                        next.add(tab.id)
                      }
                      return next
                    })
                  }
                  aria-label={drawerTabLabel(tab, tabs)}
                />
                <span className="shrink-0 font-medium">{drawerTabLabel(tab, tabs)}</span>
                <span className="truncate text-muted-foreground">{parentDir(tab)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <DialogFooter>
          <Button variant="outline" size="sm" data-dialog-cancel onClick={onCancel}>
            {drawerText('取消', 'Cancel')}
          </Button>
          <Button variant="outline" size="sm" onClick={onDiscard}>
            {multi
              ? prompt.closing
                ? drawerText('全部不保存并关闭', 'Discard all and close')
                : drawerText('全部不保存', 'Discard all')
              : drawerText('不保存', 'Discard')}
          </Button>
          <Button size="sm" disabled={multi && keep.length === 0} onClick={() => onSave(keep)}>
            {multi
              ? prompt.closing
                ? drawerText('保存所选并关闭', 'Save selected and close')
                : drawerText('保存所选', 'Save selected')
              : drawerText('保存', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The file moved under the person's edits: overwrite, reload, or recreate a deleted file. */
export function SaveConflictDialog({
  conflict,
  tab
}: {
  conflict: DrawerConflict
  tab: DrawerTab | undefined
}): React.JSX.Element {
  const choose = (choice: ConflictChoice): void =>
    void resolveDrawerConflict(conflict.tabId, choice)
  const changed = conflict.kind === 'changed'
  return (
    <Dialog open onOpenChange={(open) => !open && choose('cancel')}>
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle>
            {changed
              ? drawerText('文件在你打开后已被修改', 'The file changed after you opened it')
              : drawerText('文件已被删除', 'The file was deleted')}
          </DialogTitle>
          <DialogDescription>{tab ? (tab.filePath ?? tab.location.path) : ''}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" data-dialog-cancel onClick={() => choose('cancel')}>
            {drawerText('取消', 'Cancel')}
          </Button>
          {changed ? (
            <>
              <Button variant="outline" size="sm" onClick={() => choose('reload')}>
                {drawerText('放弃我的修改并重新加载', 'Discard mine and reload')}
              </Button>
              <Button size="sm" onClick={() => choose('overwrite')}>
                {drawerText('覆盖磁盘内容', 'Overwrite disk')}
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={() => choose('recreate')}>
              {drawerText('重新创建并保存', 'Recreate and save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
