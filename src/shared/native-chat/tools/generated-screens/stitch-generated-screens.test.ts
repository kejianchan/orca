import { expect, it } from 'vitest'
import { readStitchGeneratedScreens } from './stitch-generated-screens'

it('reads new screens in order, once each, and passes on only well-formed project and file names', () => {
  const screen = (id: string, file: string) => ({
    id,
    title: id,
    width: '780',
    height: '1768',
    screenshot: { name: file }
  })
  const result = {
    structuredContent: {
      projectId: '12/../34',
      outputComponents: [
        { designSystem: {} },
        { design: { screens: [screen('b', 'projects/1/files/ab_-9'), screen('a', '../secrets')] } },
        { design: { screens: [screen('b', 'projects/1/files/other')] } },
        { text: 'done' }
      ]
    }
  }

  expect(readStitchGeneratedScreens(result)).toEqual([
    { id: 'b', title: 'b', width: 780, height: 1768, screenshotName: 'projects/1/files/ab_-9' },
    { id: 'a', title: 'a', width: 780, height: 1768 }
  ])
  expect(
    readStitchGeneratedScreens({ structuredContent: { screens: [screen('a', 'x')] } })
  ).toEqual([])
  expect(readStitchGeneratedScreens('not a result')).toEqual([])
})

it('reads screens from the JSON text of a result that kept no structured content', () => {
  const text = JSON.stringify({
    outputComponents: [{ design: { screens: [{ id: 'a', title: 'A' }] } }]
  })
  const result = (value: string) => ({ content: [{ type: 'text', text: value }] })

  expect(readStitchGeneratedScreens(result(text))).toEqual([{ id: 'a', title: 'A' }])
  expect(readStitchGeneratedScreens(result(text.slice(0, -5)))).toEqual([])
  expect(readStitchGeneratedScreens(result('Generated one screen.'))).toEqual([])
})

it('bounds an abnormal reply to 20 screens and 200-character titles without splitting a pair', () => {
  const screens = Array.from({ length: 25 }, (_, index) => ({
    id: `${index}`,
    title: `${'t'.repeat(199)}\u{1F600}`
  }))

  const read = readStitchGeneratedScreens({
    structuredContent: { outputComponents: [{ design: { screens } }] }
  })

  expect(read.map((screen) => screen.id)).toEqual(screens.slice(0, 20).map((screen) => screen.id))
  expect(read[0]?.title).toBe('t'.repeat(199))
})
