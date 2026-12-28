import { useState } from 'react'
import { ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { i18n } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import type {
  ReviewChecklistFile,
  ReviewUnimportedFile
} from '../../../../shared/session-relations/review-checklist-board'

function language(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function text(zhText: string, enText: string): string {
  return language().toLowerCase().startsWith('zh') ? zhText : enText
}

const IMPORT_COMMAND = 'orca review-checklist import'

function reviewerName(file: ReviewChecklistFile): string {
  return file.reviewer.botName ?? text('终端会话', 'Terminal session')
}

function revisionDate(file: ReviewChecklistFile): string {
  return file.checklist.reviewedAt ?? new Date(file.createdAt).toISOString().slice(0, 10)
}

export function checklistLabel(file: ReviewChecklistFile): string {
  return `${text(`第 ${file.revision} 版`, `Rev ${file.revision}`)} · ${revisionDate(file)} · ${reviewerName(file)}`
}

export function UnimportedHint({
  files
}: {
  files: readonly ReviewUnimportedFile[]
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (files.length === 0) {
    return null
  }
  return (
    <div className="border-b border-border px-2.5 py-1.5 text-2xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex cursor-pointer items-center gap-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          {text(
            `发现 ${files.length} 个未导入的清单文件`,
            `${files.length} checklist file(s) not imported yet`
          )}
        </button>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          onClick={() =>
            void window.api.ui
              .writeClipboardText(IMPORT_COMMAND)
              .then(() => toast.success(text('已复制导入命令', 'Import command copied')))
              .catch(() => toast.error(text('复制失败', 'Could not copy')))
          }
        >
          <Copy aria-hidden />
          {IMPORT_COMMAND}
        </Button>
      </div>
      {open ? (
        <ul className="mt-1 space-y-0.5 font-mono">
          {files.map((file) => (
            <li key={file.path} className="truncate" title={file.displayPath}>
              {file.displayPath}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
