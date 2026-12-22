import { useState } from 'react'
import { toast } from 'sonner'
import { i18n, translate } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import {
  parseReviewIdList,
  pickReviewEntriesByIds,
  reviewStateLabel,
  type BoardReviewEntry,
  type ReviewIdPick
} from './orchestration-board-review-checklist'

function language(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function text(zhText: string, enText: string): string {
  return language().toLowerCase().startsWith('zh') ? zhText : enText
}

function pickProblems(pick: ReviewIdPick): string[] {
  const lines: string[] = []
  if (pick.notFound.length > 0) {
    lines.push(
      text(`未找到：${pick.notFound.join('、')}`, `Not found: ${pick.notFound.join(', ')}`)
    )
  }
  if (pick.unselectable.length > 0) {
    const list = pick.unselectable
      .map((item) => `${item.id}（${reviewStateLabel(item.state, language())}）`)
      .join(language().toLowerCase().startsWith('zh') ? '、' : ', ')
    lines.push(text(`不可选：${list}`, `Not selectable: ${list}`))
  }
  return lines
}

/** Paste a list of ids; the found, selectable ones are added to the selection, the rest are listed. */
export function ReviewIdPickDialog({
  entries,
  onPick,
  onClose
}: {
  entries: readonly BoardReviewEntry[]
  /** Called with the keys to add; the dialog closes itself only when nothing was left over. */
  onPick: (keys: string[]) => void
  onClose: () => void
}): React.JSX.Element {
  const [input, setInput] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const submit = (): void => {
    const pick = pickReviewEntriesByIds(entries, parseReviewIdList(input))
    onPick(pick.keys)
    if (pick.keys.length > 0) {
      toast.success(text(`已选中 ${pick.keys.length} 项`, `Selected ${pick.keys.length} entries`))
    }
    const lines = pickProblems(pick)
    setProblems(lines)
    if (lines.length === 0) {
      onClose()
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{text('按编号选中', 'Select by id')}</DialogTitle>
          <DialogDescription>
            {text(
              '粘贴编号，可用逗号、顿号、分号、空格或换行分隔。',
              'Paste ids separated by commas, semicolons, spaces or new lines.'
            )}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={translate(
            'orchestrationBoard.reviewDialogs.idsPlaceholder',
            'R-0093, R-0094'
          )}
          aria-label={text('审查条目编号', 'Review entry ids')}
        />
        {problems.length > 0 ? (
          <ul role="alert" className="space-y-0.5 text-2xs text-destructive">
            {problems.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {text(problems.length > 0 ? '关闭' : '取消', problems.length > 0 ? 'Close' : 'Cancel')}
          </Button>
          <Button disabled={input.trim() === ''} onClick={submit}>
            {text('选中', 'Select')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
