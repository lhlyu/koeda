import { createAutosave } from '../src/storage/autosave'
import { test, expect } from 'bun:test'
import { recover } from '../src/storage/library'
import { blank } from '../src/editor/schema'
import { importMarkdown } from '../src/editor/files'
import { decodeSnapshot, encodeSnapshot } from '../src/storage/snapshot'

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

function setupAutosave() {
  let now = 0
  let version = 0
  const writes: number[] = []
  const queue = new Map<() => void, number>()
  // Each timer has its own cancellation handle, even with the same callback.
  const autosave = createAutosave(
    () => writes.push(version),
    (callback, delay) => {
      const handle = () => callback()
      queue.set(handle, now + delay)
      return () => queue.delete(handle)
    }
  )
  function tick(ms: number) {
    now += ms
    for (const [callback, at] of queue) if (now >= at) callback()
  }
  return {
    writes,
    tick,
    autosave,
    edit: () => {
      version++
      autosave.edit()
    },
  }
}

test('capture the latest snapshot once after 1.5 seconds without changes', () => {
  const { writes, tick, edit, autosave } = setupAutosave()
  edit()
  tick(1200)
  edit()
  tick(1499)
  expect(autosave.dirty).toBeTrue()
  expect(writes).toEqual([])
  tick(1)
  tick(10000)
  expect(writes).toEqual([2])
  expect(autosave.dirty).toBeFalse()
})

test('continuous input saves once per ten seconds and restarts after a checkpoint', () => {
  const { writes, tick, edit } = setupAutosave()
  for (let i = 0; i < 200; i++) {
    edit()
    tick(100)
  }
  expect(writes).toEqual([100, 200])
  edit()
  tick(1500)
  expect(writes).toEqual([100, 200, 201])
})

test('visibility change followed by pagehide flushes pending work just once', () => {
  const { writes, tick, edit, autosave } = setupAutosave()
  autosave.flush()
  edit()
  tick(10)
  autosave.flush()
  autosave.flush()
  tick(10000)
  expect(writes).toEqual([1])
})

test('version 1 drafts retain formatting, folding and position after reload', () => {
  const doc = importMarkdown('# 标题\n- 目录\n  - [x] **完成**\n    > 详情')
  const saved = { version: 1 as const, doc: doc.toJSON(), caret: 6, scroll: 42, focus: doc.child(1).attrs.id }
  saved.doc.content[1].attrs.folded = true
  const restored = decodeSnapshot(saved)
  expect(restored.doc.child(1).attrs.folded).toBeTrue()
  expect(restored.doc.child(1).child(1).attrs.done).toBeTrue()
  expect(encodeSnapshot(restored)).toEqual(saved)
})

test('draft loading rejects invalid positions, document types and duplicate node IDs', () => {
  expect(() => decodeSnapshot({ ...data, scroll: NaN })).toThrow()
  expect(() => decodeSnapshot({ ...data, doc: { type: 'title' } })).toThrow()
  const invalid = importMarkdown('one\ntwo').toJSON()
  invalid.content[2].attrs.id = invalid.content[1].attrs.id
  expect(() => decodeSnapshot({ ...data, doc: invalid })).toThrow()
  invalid.content[2].attrs.id = ''
  expect(() => decodeSnapshot({ ...data, doc: invalid })).toThrow()
})
