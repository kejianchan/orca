// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePluginDeclarativeHostValue } from './plugin-declarative-host-value'

describe('usePluginDeclarativeHostValue after a remount', () => {
  it('ignores lagging echoes and adopts the guest once it has seen every edit', () => {
    const edits: number[] = []
    const { result, rerender } = renderHook(
      (guest: { value: string; acked: number }) =>
        usePluginDeclarativeHostValue({
          ...guest,
          defaultValue: undefined,
          fallback: '',
          callback: 'change',
          send: (_callback, _value, edit) => edits.push(edit)
        }),
      { initialProps: { value: '', acked: 20 } }
    )

    act(() => result.current.change('w'))
    act(() => result.current.change('wa'))
    // The guest reports the highest edit it has ever seen for this control.
    rerender({ value: 'w', acked: Math.max(20, edits[0]) })
    expect(result.current.value).toBe('wa')

    rerender({ value: '', acked: Math.max(20, edits[1]) })
    expect(result.current.value).toBe('')
  })
})
