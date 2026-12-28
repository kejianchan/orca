import { describe, expect, it } from 'vitest'
import { PLUGIN_DECLARATIVE_EDIT_PROP } from '../plugin-declarative-message-names'
import type { TestElement } from './testing-tree'
import { createValueControls } from './testing-value-controls'

function textarea(value: string, acked: number): TestElement {
  return {
    type: 'Textarea',
    key: undefined,
    role: 'textbox',
    label: undefined,
    text: '',
    disabled: false,
    path: 'description',
    props: {
      value,
      onChange: { $callback: 'change' },
      [PLUGIN_DECLARATIVE_EDIT_PROP]: acked
    }
  }
}

describe('createValueControls after a remount', () => {
  it('ignores lagging echoes and adopts the guest once it has seen every edit', () => {
    const controls = createValueControls()
    const opened = textarea('', 20)
    controls.observe([opened])
    const [first, second] = controls.typeInto(opened, 'wa', false)

    // The guest reports the highest edit it has ever seen for this control.
    controls.observe([textarea('w', Math.max(20, first.id))])
    expect(controls.valueOf(opened)).toBe('wa')

    controls.observe([textarea('', Math.max(20, second.id))])
    expect(controls.valueOf(opened)).toBe('')
  })
})
