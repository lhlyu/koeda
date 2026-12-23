import { describe, expect, test } from 'bun:test'
import { caretScroll } from '../src/editor/viewport'

describe('mobile editor viewport', () => {
  test('no scroll for the title or first node when the keyboard appears', () => {
    expect(caretScroll(24, 54, 210, 530)).toBe(0)
    expect(caretScroll(74, 104, 210, 530)).toBe(0)
  })

  test('moves only enough to uncover an active line above the keyboard', () => {
    const delta = caretScroll(474, 498, 222, 530)
    expect(498 - delta).toBe(206)
    expect(caretScroll(474 - delta, 498 - delta, 222, 530)).toBe(0)
  })

  test('a toolbar resize while reading does not jump back to a distant cursor', () => {
    expect(caretScroll(-650, -626, 420, 480)).toBe(0)
    expect(caretScroll(702, 726, 420, 480)).toBe(0)
    expect(caretScroll(12, 36, 420, 480)).toBe(0)
  })

  test('does not change position on expansion or transient zero height', () => {
    expect(caretScroll(420, 444, 600, 320)).toBe(0)
    expect(caretScroll(90, 114, 0, 320)).toBe(0)
  })
})
