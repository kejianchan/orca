import { formatUiRelativeTime } from '@/i18n/relative-time-format'

export function formatBoardTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M`
  }
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)}k` : String(tokens)
}

export function formatBoardDuration(fromMs: number, toMs: number): string {
  const diff = Math.max(0, toMs - fromMs)
  const minutes = Math.max(1, Math.round(diff / 60_000))
  return minutes < 60 ? `${minutes}m` : `${(minutes / 60).toFixed(1)}h`
}

export function formatBoardAgo(timestamp: number, now: number): string {
  return formatUiRelativeTime(timestamp - now)
}

export function parseBoardTime(value: string | null | undefined): number | null {
  const parsed = Date.parse(value ?? '')
  return Number.isNaN(parsed) ? null : parsed
}
