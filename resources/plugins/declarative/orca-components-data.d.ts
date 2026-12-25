// Orca components panel catalog 2 (since Orca 1.4.247): data and content components. Part of the
// `orca` module with orca.d.ts, orca-components.d.ts and orca-components-layout.d.ts.

declare module 'orca' {
  import type { IconName, Leaf, MaxHeight, OrcaComponent, Tone } from 'orca'

  export type TableColumn = {
    /** Names the cell in each row's `cells`. */
    key: string
    label: string
    align?: 'start' | 'center' | 'end'
    width?: 'auto' | 'xs' | 'sm' | 'md' | 'lg'
    /** An `auto` column's floor (`xs` 4rem, `sm` 6rem, `md` 9rem), so it keeps room when narrow. */
    minWidth?: 'auto' | 'xs' | 'sm' | 'md'
    /** Drop the column while the table is narrower than `sm` (360px) or `md` (480px). */
    hideBelow?: 'sm' | 'md'
    sortable?: boolean
  }
  /** How a relative time reads: `long` "5 minutes ago", `short` "5m ago", `duration` "5m". */
  export type RelativeTimeFormat = 'long' | 'short' | 'duration'
  /** A cell Orca keeps current, e.g. `{ type: 'relative', at: agent.stateStartedAt }`. */
  export type RelativeTimeCell = { type: 'relative'; at: number; format?: RelativeTimeFormat }
  export type TableCell = string | number | boolean | null | RelativeTimeCell
  export type TableRow = { key: string; cells: Record<string, TableCell>; disabled?: boolean }
  export type TableSort = { column: string; direction: 'asc' | 'desc' }
  /**
   * Rows scroll inside the table and only those in view are drawn. Sorting is yours: Orca
   * reports `onSortChange` and draws the rows in the order you give. With `hasMore`, scrolling
   * near the last row calls `onLoadMore` once per length of `rows`.
   */
  export type TableProps = Leaf & {
    label: string
    columns: readonly TableColumn[]
    rows: readonly TableRow[]
    sort?: TableSort
    selectionMode?: 'none' | 'single' | 'multiple'
    selected?: readonly string[]
    defaultSelected?: readonly string[]
    hasMore?: boolean
    loading?: boolean
    emptyText?: string
    maxHeight?: MaxHeight
    onSortChange?: (sort: TableSort) => void
    onSelectionChange?: (selection: { keys: string[] }) => void
    /** Enter or a double click on a row. */
    onRowAction?: (row: { key: string }) => void
    onLoadMore?: () => void
  }
  export type TreeItem = {
    key: string
    label: string
    description?: string
    icon?: IconName
    disabled?: boolean
    /** Children exist but are not loaded: expanding shows a loading row and calls `onToggle`. */
    hasChildren?: boolean
    children?: readonly TreeItem[]
  }
  /** Arrow keys move, expand and collapse; Enter calls `onAction`. Keys are unique across levels. */
  export type TreeProps = Leaf & {
    label: string
    items: readonly TreeItem[]
    selected?: string
    defaultSelected?: string
    /**
     * Open items, when the plugin keeps them (update it from `onToggle`). Orca's own record is lost
     * when the Tree unmounts, for example on a tab switch.
     */
    expanded?: readonly string[]
    defaultExpanded?: readonly string[]
    maxHeight?: MaxHeight
    onSelect?: (item: { key: string }) => void
    onToggle?: (item: { key: string; expanded: boolean }) => void
    onAction?: (item: { key: string }) => void
  }
  /** GitHub-flavoured Markdown, sanitized. Links open like `Link`; images must be plugin files. */
  export type MarkdownProps = Leaf & { content: string }
  /** Read-only code, highlighted when Orca knows `language` (built in or from a syntax plugin). */
  export type CodeViewProps = Leaf & {
    code: string
    language?: string
    label?: string
    lineNumbers?: boolean
    wrap?: boolean
    maxHeight?: MaxHeight
  }
  /**
   * An image file in the plugin (`assets/logo.png`) or, with `source: 'data'`, in the folder
   * `storage.imagesDir` names; never a URL. `alt: ''` for decoration.
   */
  export type ImageProps = Leaf & {
    src: string
    alt: string
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'full'
    fit?: 'contain' | 'cover'
    rounded?: boolean
    /** Catalog 6: check `ui.has('Image', 'source')`. `data`: `src` is relative to that folder. */
    source?: 'plugin' | 'data'
    /** Catalog 6: a click or key press enlarges it inside Orca; no event reaches the plugin. */
    zoom?: boolean
  }
  export type KeyValueItem = {
    label: string
    value: string | number | boolean | null
    tone?: Tone
    code?: boolean
  }
  export type KeyValueProps = Leaf & { label?: string; items: readonly KeyValueItem[] }
  /**
   * Since 1.4.247 (`ui.catalog` 3): a time Orca keeps current ("5m ago") with no polling. Inline:
   * it may sit inside `Text`.
   */
  export type RelativeTimeProps = Leaf & {
    /** Milliseconds since the epoch, e.g. `Date.now()` or an agent's `stateStartedAt`. */
    at: number
    format?: RelativeTimeFormat
    tone?: Tone
    muted?: boolean
  }

  /** Equal-width stages, display only. Catalog 5: check `ui.has('Steps')`. */
  export type StepsProps = Leaf & {
    label: string
    /** At most 12, keys unique. */
    steps: readonly { key: string; label: string; status: 'done' | 'current' | 'pending' }[]
  }

  /** A picture Orca saved in the images folder; `src` and `preview` are relative to it. */
  export type ImageInputFile = { src: string; preview: string; name: string; size: number }
  export type ImageInputRejection = {
    name: string
    reason: 'type' | 'size' | 'count' | 'failed'
  }
  /**
   * Catalog 7: check `ui.has('ImageInput')`. A focusable area that takes png, jpg, webp and gif
   * pictures of at most 10 MB each by picking, dropping or pasting. Needs `storage:own`.
   */
  export type ImageInputProps = Leaf & {
    label: string
    labelHidden?: boolean
    disabled?: boolean
    /** How many more it takes, 1–50; 50 when omitted. */
    maxFiles?: number
    /** Once per saved picture; `preview` suits `<Image source="data">`. */
    onAdd?: (file: ImageInputFile) => void
    /** Once per refused picture. */
    onReject?: (rejection: ImageInputRejection) => void
    /** `true` when a batch starts, `false` once every picture in it has been added or refused. */
    onBusyChange?: (busy: boolean) => void
  }

  export const RelativeTime: OrcaComponent<RelativeTimeProps>
  export const Table: OrcaComponent<TableProps>
  export const Tree: OrcaComponent<TreeProps>
  export const Markdown: OrcaComponent<MarkdownProps>
  export const CodeView: OrcaComponent<CodeViewProps>
  export const Image: OrcaComponent<ImageProps>
  export const KeyValue: OrcaComponent<KeyValueProps>
  export const Steps: OrcaComponent<StepsProps>
  export const ImageInput: OrcaComponent<ImageInputProps>
}
