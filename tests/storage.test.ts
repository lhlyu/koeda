import { test, expect } from 'bun:test'
import { recover } from '../src/storage/draft'
import { blank } from '../src/editor/schema'
const data = { version: 1 as const, doc: blank().toJSON(), scroll: 0, caret: 4, focus: null }
const pending = { revision: 'latest', data, base: 'old', inFlight: 'first-character' }

test('reload before the previous transaction commits', () => {
  expect(recover('old', pending)).toBe(data)
})
test('reload after a partial write commits', () => {
  expect(recover('first-character', pending)).toBe(data)
})
test('do not replay committed data or overwrite another tab', () => {
  expect(recover('latest', pending)).toBeUndefined()
  expect(recover('other-tab', pending)).toBeUndefined()
})
