#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// Why: build:mac:fast:pack skips every build step, so a missing/partial out/ or native artifact
// would otherwise surface as an obscure electron-builder failure minutes later.
const requiredPaths = [
  'out/main/index.js',
  'out/preload/index.js',
  'out/renderer/index.html',
  'out/cli/index.js',
  'out/mobile-web/index.html',
  'out/relay/wsl',
  'native/computer-use-macos/.build/release/Orca Computer Use.app',
  'native/menu-bar-macos/.build/release/Orca Menu Bar.app',
  'native/notification-status-macos/.build/release/orca-notification-status',
  'native/keyboard-layout-macos/.build/release/orca-keyboard-layout',
  'native/process-footprint-macos/.build/release/orca-process-footprint',
  'native/socket-owner-macos/.build/release/orca-socket-owner',
  'native/provider-exec/.build/darwin-arm64/orca-provider-exec'
]

const missing = requiredPaths.filter((path) => !existsSync(resolve(path)))
if (missing.length > 0) {
  console.error('[build:mac:fast:pack] Build outputs are missing or incomplete:')
  for (const path of missing) {
    console.error(`- ${path}`)
  }
  console.error('')
  console.error(
    'Run `pnpm build:mac:fast` once to generate them, then retry `pnpm build:mac:fast:pack`.'
  )
  process.exit(1)
}
