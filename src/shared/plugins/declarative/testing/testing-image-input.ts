import {
  inspectPluginImageInput,
  PLUGIN_IMAGE_INPUT_MAX_BYTES,
  type PluginImageInputRejection
} from '../../images/plugin-image-input'
import { PLUGIN_DECLARATIVE_LIMITS } from '../plugin-declarative-limits'
import { expectType } from './testing-data-controls'
import type { MockHost } from './testing-host'
import { writeMockUpload } from './testing-images-dir'
import type { Target } from './testing-panel-actions'
import type { TestElement } from './testing-tree'

/** `panel.addImages`: pictures picked, dropped or pasted into an ImageInput, judged as Orca does. */
export function createImageAdder({
  host,
  resolve,
  elements,
  dispatch,
  settled
}: {
  host: MockHost
  resolve: (target: Target, verb: string) => TestElement
  elements: () => TestElement[]
  dispatch: (callback: unknown, args: unknown[]) => void
  settled: () => Promise<void>
}) {
  return async function addImages(
    target: Target,
    files: readonly { name?: string; bytes: Uint8Array }[]
  ): Promise<void> {
    const input = resolve(target, 'addImages')
    expectType(input, 'ImageInput', 'addImages')
    // The batch's room is what the panel said when the pictures arrived.
    const room =
      typeof input.props.maxFiles === 'number'
        ? input.props.maxFiles
        : PLUGIN_DECLARATIVE_LIMITS.maxImageInputFiles
    let added = 0
    let props = input.props
    // Re-read each time: an earlier callback may have re-rendered the panel with new callback ids.
    const fire = async (name: 'onAdd' | 'onReject' | 'onBusyChange', arg: unknown) => {
      props = elements().find((element) => element.path === input.path)?.props ?? props
      if (props[name] !== undefined) {
        dispatch(props[name], [arg])
        await settled()
      }
    }
    if (files.length === 0) {
      return
    }
    await fire('onBusyChange', true)
    try {
      for (const file of files) {
        const name = file.name?.split(/[\\/]/).pop() ?? ''
        const info = inspectPluginImageInput(file.bytes)
        const reason: PluginImageInputRejection | null =
          added >= room
            ? 'count'
            : file.bytes.length > PLUGIN_IMAGE_INPUT_MAX_BYTES
              ? 'size'
              : !info
                ? 'type'
                : host.capabilities.includes('storage:own')
                  ? null
                  : 'failed'
        if (reason || !info) {
          await fire('onReject', { name: name || 'image', reason: reason ?? 'type' })
        } else {
          const saved = await writeMockUpload(await host.imagesDir(), file.bytes, info)
          added += 1
          await fire('onAdd', {
            ...saved,
            name: name || `image.${info.extension}`,
            size: file.bytes.length
          })
        }
      }
    } finally {
      await fire('onBusyChange', false)
    }
  }
}
