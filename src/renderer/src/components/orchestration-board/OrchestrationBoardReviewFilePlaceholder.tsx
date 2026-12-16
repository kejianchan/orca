import { Button } from '@/components/ui/button'
import {
  drawerText,
  loadDrawerTab,
  openDrawerTabInEditor
} from './orchestration-board-review-file-drawer-actions'
import type { DrawerTab } from './orchestration-board-review-file-drawer-store'

function megabytes(size: number): string {
  return (size / (1024 * 1024)).toFixed(1)
}

export function TabPlaceholder({ tab }: { tab: DrawerTab }): React.JSX.Element | null {
  const content = tab.content
  if (content.status === 'ready') {
    return null
  }
  const editorButton = (
    <Button variant="outline" size="sm" onClick={() => void openDrawerTabInEditor(tab.id)}>
      {drawerText('在编辑器中打开', 'Open in editor')}
    </Button>
  )
  const retry = (
    <Button variant="outline" size="sm" onClick={() => void loadDrawerTab(tab.id)}>
      {drawerText('重试', 'Retry')}
    </Button>
  )
  let message: string
  let action: React.ReactNode = null
  switch (content.status) {
    case 'loading':
      message = drawerText('加载中…', 'Loading…')
      break
    case 'binary':
      message = drawerText(
        '二进制文件，不支持预览或编辑',
        'Binary file: preview and editing are not supported'
      )
      action = editorButton
      break
    case 'too-large':
      message = drawerText(
        `文件过大（${megabytes(content.size)} MB），请在编辑器中打开`,
        `File too large (${megabytes(content.size)} MB). Open it in the editor.`
      )
      action = editorButton
      break
    case 'not-found':
      message =
        content.reason === 'no-workspace'
          ? drawerText(
              '该工作区已不在 Orca 中，或没有对应目录',
              'This workspace is no longer in Orca or has no folder'
            )
          : drawerText(`找不到 ${tab.location.text}`, `Could not find ${tab.location.text}`)
      break
    case 'deleted':
      message = drawerText('文件已被删除', 'The file was deleted')
      action = retry
      break
    case 'error':
      message = drawerText(
        `读取失败：${content.message}`,
        `Could not read the file: ${content.message}`
      )
      action = retry
      break
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted-foreground">
      <p className="[overflow-wrap:anywhere]">{message}</p>
      {action}
    </div>
  )
}
