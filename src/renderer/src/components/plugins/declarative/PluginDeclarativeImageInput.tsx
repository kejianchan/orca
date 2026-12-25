import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ImagePlus, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { PluginDeclarativeProps } from '../../../../../shared/plugins/declarative/plugin-declarative-catalog'
import { PLUGIN_DECLARATIVE_LIMITS } from '../../../../../shared/plugins/declarative/plugin-declarative-limits'
import { hasNativeFileDragTypes } from '../../../../../shared/file-import/native-file-drop'
import { OS_FILE_DROP_OWNER_ATTRIBUTE } from '../../../../../shared/file-import/native-file-drop-preparation'
import {
  PluginDeclarativeHostServicesContext,
  type PluginDeclarativeImageAdder
} from './plugin-declarative-assets'
import type { PluginDeclarativeEmit } from './PluginDeclarativeControls'
import { intakePluginDeclarativeImage, pastedPluginImages } from './plugin-declarative-image-intake'

const IS_MAC = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

function isTextField(element: Element | null): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

type Latest = {
  props: PluginDeclarativeProps<'ImageInput'>
  emit: PluginDeclarativeEmit
  addImage: PluginDeclarativeImageAdder | undefined
}

/** Empties the queue one picture at a time; `done` always runs, so the plugin never waits on us. */
async function addQueuedImages(batch: {
  queue: File[]
  latest: () => Latest
  isLive: () => boolean
  reportBusy: (busy: boolean) => void
  done: () => void
}): Promise<void> {
  const room = batch.latest().props.maxFiles ?? PLUGIN_DECLARATIVE_LIMITS.maxImageInputFiles
  let added = 0
  try {
    batch.reportBusy(true)
    for (let file = batch.queue.shift(); file; file = batch.queue.shift()) {
      const result = await intakePluginDeclarativeImage(file, {
        full: added >= room,
        add: batch.latest().addImage,
        isLive: batch.isLive
      })
      if (!result || !batch.isLive()) {
        return
      }
      const { props, emit } = batch.latest()
      if (result.ok) {
        added += 1
        if (props.onAdd) {
          emit(props.onAdd.$callback, [result.image])
        }
      } else if (props.onReject) {
        emit(props.onReject.$callback, [{ name: result.name, reason: result.reason }])
      }
    }
  } finally {
    batch.queue.length = 0
    batch.done()
  }
}

/** Takes pictures by picking, dropping or pasting; the host saves each and tells the plugin. */
export function PluginDeclarativeImageInput({
  props,
  emit
}: {
  props: PluginDeclarativeProps<'ImageInput'>
  emit: PluginDeclarativeEmit
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { addImage } = useContext(PluginDeclarativeHostServicesContext)
  const zoneRef = useRef<HTMLDivElement | null>(null)
  const pickerRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const busyRef = useRef(false)
  const queueRef = useRef<File[]>([])
  const liveRef = useRef(true)
  // Why: saves outlive renders, and only the newest tree's callback ids reach the guest.
  const latestRef = useRef({ props, emit, addImage })
  useLayoutEffect(() => {
    latestRef.current = { props, emit, addImage }
  })
  const reportBusy = useCallback((next: boolean): void => {
    const { props: current, emit: send } = latestRef.current
    if (current.onBusyChange) {
      send(current.onBusyChange.$callback, [next])
    }
  }, [])
  useEffect(() => {
    liveRef.current = true
    return () => {
      liveRef.current = false
      // Why: a redraw mid-batch must not leave the plugin waiting; a closed form drops this.
      if (busyRef.current) {
        reportBusy(false)
      }
    }
  }, [reportBusy])

  const takeFiles = useCallback(
    async (files: File[]): Promise<void> => {
      if (files.length === 0 || latestRef.current.props.disabled) {
        return
      }
      // Pictures that arrive mid-batch join it rather than getting lost.
      queueRef.current.push(...files)
      if (busyRef.current) {
        return
      }
      busyRef.current = true
      setBusy(true)
      await addQueuedImages({
        queue: queueRef.current,
        latest: () => latestRef.current,
        isLive: () => liveRef.current,
        reportBusy,
        done: () => {
          busyRef.current = false
          if (liveRef.current) {
            setBusy(false)
            reportBusy(false)
          }
        }
      })
    },
    [reportBusy]
  )

  useEffect(() => {
    const panel = zoneRef.current?.closest<HTMLElement>('[data-plugin-declarative-view]')
    if (!panel) {
      return undefined
    }
    // Focus falls to <body> when a pressed control unmounts; the last press says whose it is.
    let pressedInside = document.activeElement === document.body
    const onPointerDown = (event: PointerEvent): void => {
      pressedInside = event.target instanceof Node && panel.contains(event.target)
    }
    const onPaste = (event: ClipboardEvent): void => {
      if (event.defaultPrevented || latestRef.current.props.disabled) {
        return
      }
      const focused = document.activeElement
      const ours = focused && focused !== document.body ? panel.contains(focused) : pressedInside
      if (!ours || panel.getClientRects().length === 0) {
        return
      }
      const images = pastedPluginImages(event.clipboardData, isTextField(focused))
      if (images.length === 0) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      void takeFiles(images)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('paste', onPaste, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('paste', onPaste, true)
    }
  }, [takeFiles])

  const onDragOver = (event: React.DragEvent<HTMLDivElement>): void => {
    if (!hasNativeFileDragTypes(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const accepts = !props.disabled
    event.dataTransfer.dropEffect = accepts ? 'copy' : 'none'
    setDragActive(accepts)
  }
  const onDragLeave = (event: React.DragEvent<HTMLDivElement>): void => {
    const entered = event.relatedTarget
    if (!(entered instanceof Node && event.currentTarget.contains(entered))) {
      setDragActive(false)
    }
  }
  const onDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    if (!hasNativeFileDragTypes(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    setDragActive(false)
    void takeFiles(Array.from(event.dataTransfer.files))
  }

  return (
    <div ref={zoneRef} className="flex min-w-0 flex-col gap-1.5">
      {props.labelHidden ? null : <Label htmlFor={id}>{props.label}</Label>}
      <div
        {...{ [OS_FILE_DROP_OWNER_ATTRIBUTE]: '' }}
        className="min-w-0"
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <Button
          id={id}
          type="button"
          variant="dropzone"
          size="dropzone"
          disabled={props.disabled}
          aria-busy={busy}
          aria-label={props.label}
          aria-describedby={`${id}-hint`}
          data-drag-active={dragActive}
          className="w-full min-w-0"
          onClick={() => pickerRef.current?.click()}
        >
          {busy ? <LoaderCircle aria-hidden className="animate-spin" /> : <ImagePlus aria-hidden />}
          <span id={`${id}-hint`} className="flex min-w-0 flex-col gap-0.5">
            <span role="status" className="text-xs">
              {busy
                ? t(
                    'auto.components.plugins.declarative.PluginDeclarativeImageInput.adding',
                    'Adding pictures…'
                  )
                : t(
                    'auto.components.plugins.declarative.PluginDeclarativeImageInput.hint',
                    'Click to choose, drop, or press {{shortcut}} to paste pictures',
                    { shortcut: IS_MAC ? '⌘V' : 'Ctrl+V' }
                  )}
            </span>
            <span className="text-xs font-normal text-muted-foreground">
              {t(
                'auto.components.plugins.declarative.PluginDeclarativeImageInput.formats',
                'png / jpg / webp / gif, up to 10 MB each'
              )}
            </span>
          </span>
        </Button>
      </div>
      <input
        ref={pickerRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          // Cleared so picking the same file again still fires.
          event.target.value = ''
          void takeFiles(files)
        }}
      />
    </div>
  )
}
