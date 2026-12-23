# 会话中显示 Stitch 画面：契约

Stitch 的 MCP 工具（界面地址以 `ui://stitch.googleapis.com/` 开头）不再显示 MCP App 卡片。
生成或编辑出新画面的调用，在会话里显示画面缩略图、标题与「在 Stitch 打开」。

## Stitch 返回格式（2026-12-23 实测）

`generate_screen_from_text`、`edit_screens`、`generate_variants` 三者相同：

- `structuredContent.projectId`：项目编号（字符串）。
- `structuredContent.outputComponents[]`：混排数组，元素可能是 `designSystem`、`design`、`text`、`suggestion`。
- 新画面在 `outputComponents[].design.screens[]`；`generate_variants` 的多个变体在同一个 `screens[]` 里。
- 画面字段：`id`、`title`、`width` / `height`（字符串，如 `"780"`）、`name`（`projects/<项目>/screens/<画面>`）、`screenshot.name`（`projects/<项目>/files/<文件>`）。
- `get_project`、`list_screens`、`get_screen` 等不含 `outputComponents`，视为没有新画面。

`download_file({ name: <screenshot.name> })` 返回 `structuredContent.image`（base64）与
`structuredContent.imageMetadata.mimeType`；实测 mimeType 是 `png`，不是 `image/png`。

## 会话记录新增字段

工具调用行与工具调用块新增可选字段 `generatedScreens`：

```ts
type NativeChatGeneratedScreen = {
  id: string
  title: string
  width?: number
  height?: number
  /** 本机附件库路径；取图失败时缺省 */
  imagePath?: string
  /** https://stitch.withgoogle.com/projects/<项目编号> */
  projectUrl?: string
}
```

- 取到的图片路径同时写入已有的 `outputImagePaths`，附件引用与清理沿用现有机制；不认识新字段的旧客户端仍能显示小图。
- 只增加可选字段；旧记录不迁移，旧版本忽略它。

## 纯函数

`src/shared/native-chat/tools/generated-screens/stitch-generated-screens.ts`

```ts
isStitchMcpAppResource(uri: unknown): boolean
// result 是整个 CallToolResult；没有新画面或格式不符时返回 []，不抛错；同一 id 只保留第一次出现
readStitchGeneratedScreens(result: unknown): {
  id: string; title: string; width?: number; height?: number
  projectUrl?: string        // 只由纯数字项目编号拼出
  screenshotName?: string    // 只接受 projects/<数字>/files/<字母数字_->
}[]
```

`src/shared/native-chat/tools/generated-screens/native-chat-generated-screens.ts`

```ts
// 该工具调用块要显示的 MCP App；Stitch 的（含旧会话里已存的）返回 undefined，其他服务原样返回
nativeChatShownMcpApp(block: NativeChatToolCallBlock): NativeChatMcpAppRef | undefined
// 一段工具调用里的新画面：按出现顺序，同一 id 只出现一次；重复时优先保留有 imagePath 的
nativeChatRunGeneratedScreens(blocks: readonly NativeChatBlock[]): NativeChatGeneratedScreen[]
```

`nativeChatToolRunViewedImages` 不再返回带 `generatedScreens` 的调用的图片，避免重复显示。

## 行为

- 取图完成后一次性写入该行；取图期间不占位。
- 自动重试后仍失败：保留标题，缺省 `imagePath`，界面显示「预览不可用」。
- 整轮收起后，带 `generatedScreens` 的行仍留在外面；只有 Stitch 旧卡片的行不再因此留在外面。
- 一次结果最多取前 20 张画面（正常一次最多 5 张）；标题最多 200 字符，截断不拆开代理对。
- Claude 取图走会话自身的权限检查；被拒绝（或请求超时）后不重试，同一次调用余下的画面只留标题。
- Codex 取图不经确认：只调用只读取图的 `download_file`，且文件名须符合 `screenshotName` 的格式。
