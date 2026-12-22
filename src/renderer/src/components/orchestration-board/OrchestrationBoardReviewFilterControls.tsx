import { i18n } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  REVIEW_STATUS_FILTERS,
  reviewStatusFilterLabel,
  type BoardReviewStatusFilter
} from './orchestration-board-review-checklist'

function language(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function text(zhText: string, enText: string): string {
  return language().toLowerCase().startsWith('zh') ? zhText : enText
}

/** Status select, keyword box, "select all filtered" and "select by id" of the review checklist's filter bar. */
export function ReviewFilterControls({
  status,
  onStatus,
  keyword,
  onKeyword,
  allChecked,
  checkedCount,
  selectableCount,
  onToggleAll,
  onPickById
}: {
  status: BoardReviewStatusFilter
  onStatus: (status: BoardReviewStatusFilter) => void
  keyword: string
  onKeyword: (keyword: string) => void
  allChecked: boolean
  checkedCount: number
  selectableCount: number
  onToggleAll: () => void
  onPickById: () => void
}): React.JSX.Element {
  return (
    <>
      <Select
        value={status}
        onValueChange={(value) => {
          const next = REVIEW_STATUS_FILTERS.find((filter) => filter === value)
          if (next) {
            onStatus(next)
          }
        }}
      >
        <SelectTrigger
          size="sm"
          density="compact"
          className="h-6 w-fit"
          aria-label={text('按状态筛选', 'Filter by status')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REVIEW_STATUS_FILTERS.map((filter) => (
            <SelectItem key={filter} value={filter}>
              {reviewStatusFilterLabel(filter, language())}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        value={keyword}
        onChange={(event) => onKeyword(event.target.value)}
        placeholder={text('搜索编号 / 标题 / 说明', 'Search id / title / body')}
        aria-label={text('关键词筛选', 'Keyword filter')}
        className="h-6 w-44"
      />
      <label className="inline-flex cursor-pointer items-center gap-1">
        <Checkbox
          size="sm"
          checked={allChecked ? true : checkedCount > 0 ? 'indeterminate' : false}
          disabled={selectableCount === 0}
          onCheckedChange={onToggleAll}
        />
        {text('全选当前筛选结果', 'Select all filtered')}
      </label>
      <Button size="xs" variant="ghost" onClick={onPickById}>
        {text('按编号选中', 'Select by id')}
      </Button>
    </>
  )
}
