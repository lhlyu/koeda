import { test, expect, beforeEach, afterEach } from 'bun:test'
import { IDBFactory } from 'fake-indexeddb'
import { documentId, uid } from '../src/id'
import { importMarkdown, serialize } from '../src/editor/files'
import { blank } from '../src/editor/schema'
import { EditorState } from 'prosemirror-state'
import { fold } from '../src/editor/commands'
import { openDraft } from '../src/storage/draft'
import {
  Conflict,
  openLibrary,
  hasBody,
  checkpoint,
  documentDatabaseName,
  documentStoreName,
  type Change,
} from '../src/storage/library'
import { encodeSnapshot } from '../src/storage/snapshot'

const sample = (text: string) => ({
  doc: text ? importMarkdown(text) : blank(),
  focus: null,
  caret: 4,
  scroll: 0,
})
const save = (text: string) => () => sample(text)
const noop = () => {}
const originalDB = globalThis.indexedDB
const originalStorage = globalThis.localStorage
beforeEach(() => {
  Object.assign(globalThis, {
    indexedDB: new IDBFactory(),
    localStorage: {
      getItem(k: string) {
        return this[k] ?? null
      },
      setItem(k: string, v: string) {
        this[k] = v
      },
      removeItem(k: string) {
        delete this[k]
      },
    },
  })
})
afterEach(() => Object.assign(globalThis, { indexedDB: originalDB, localStorage: originalStorage }))

test('independent UUIDv7 IDs include milliseconds, version and variant bits', () => {
  const now = Date.now()
  const ids = new Set(Array.from({ length: 1000 }, () => documentId(now)))
  expect(ids.size).toBe(1000)
  for (const id of [...ids].slice(0, 5)) {
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(parseInt(id.replaceAll('-', '').slice(0, 12), 16)).toBe(now)
  }
})

test('blank, title-only, whitespace and empty tasks do not create records', async () => {
  const session = await openDraft(noop)
  const first = session.id
  for (const text of ['', '# 仅标题', '# title\n\n-   \n- [ ]  ', '-   \n  -   ']) {
    expect(hasBody(sample(text))).toBeFalse()
    session.edit(save(text))
    expect(await session.list()).toHaveLength(0)
  }
  await session.select(null)
  expect(session.id).not.toBe(first)
  session.edit(save('- \n  > 描述也算正文'))
  expect((await session.list())[0].body).toContain('描述也算正文')
  session.edit(save('# 只剩标题'))
  expect(await session.list()).toHaveLength(0)
  session.close()
})

test('switching flushes pending edits, updates in place, and resumes the last opened document', async () => {
  const a = await openDraft(noop)
  const first = a.id
  a.edit(save('# 文档一\n- [x] 已完成\n  > 下午'))
  await a.select(null)
  const second = a.id
  expect(second).not.toBe(first)
  a.edit(save('# 文档二\n- 正文'))
  const older = await a.select(first)
  expect(serialize(older!.doc.children)).toContain('已完成')
  expect((await a.list()).map((e) => e.id)).toEqual([second, first])
  a.edit(save('# 改名\n- 新内容'))
  expect((await a.list()).map((e) => e.id)).toEqual([first, second])
  await a.select(second, { focus: null, caret: 7, scroll: 250 })
  a.close()
  const b = await openDraft(noop)
  expect(b.id).toBe(second)
  expect(b.data?.doc.textContent).toBe('文档二正文')
  expect((await b.select(first))?.scroll).toBe(250)
  expect(b.id).toBe(first)
  expect(b.data?.doc.textContent).toBe('改名新内容')
  b.close()
})

test('101st document prunes the least recently edited, not the earliest created', async () => {
  const a = await openDraft(noop)
  const ids: string[] = []
  for (let i = 0; i < 100; i++) {
    ids.push(a.id)
    a.edit(save('节点 ' + i))
    await a.select(null)
  }
  expect(await a.list()).toHaveLength(100)
  await a.select(ids[0])
  a.edit(save('更新'))
  await a.select(null)
  a.edit(save('第 101 份文档'))
  const history = await a.list()
  expect(history).toHaveLength(100)
  expect(history[1].id).toBe(ids[0])
  expect(history.some((e) => e.id === ids[1])).toBeFalse()
  await expect(a.select(ids[1])).rejects.toThrow()
  const db = await new Promise<IDBDatabase>((resolve) => {
    const r = indexedDB.open(documentDatabaseName)
    r.onsuccess = () => resolve(r.result)
  })
  const documents = db.transaction(documentStoreName).objectStore(documentStoreName)
  expect(documents.keyPath).toBe('id')
  const keys = await new Promise<IDBValidKey[]>((resolve) => {
    const req = documents.getAllKeys()
    req.onsuccess = () => resolve(req.result)
  })
  expect(keys.sort()).toEqual(history.map((e) => e.id).sort())
  db.close()
  a.close()
})

test('deleting one document leaves the other editable, deleting current resets its ID', async () => {
  const a = await openDraft(noop)
  a.edit(save('one'))
  await a.select(null)
  a.edit(save('two'))
  const [second, first] = await a.list()
  expect(await a.remove(first)).toBeFalse()
  expect(a.id).toBe(second.id)
  expect(await a.remove(second)).toBeTrue()
  expect(a.id).not.toBe(second.id)
  expect(await a.list()).toHaveLength(0)
  a.close()
})

test('a deleted document cannot be resurrected by an old tab', async () => {
  const a = await openDraft(noop)
  a.edit(save('one'))
  const [one] = await a.list()
  const b = await openDraft(noop)
  await a.remove(one)
  b.edit(save('stale'))
  await expect(b.list()).rejects.toBeInstanceOf(Conflict)
  expect(await a.list()).toHaveLength(0)
  a.close()
  b.close()
})

test('clear removes all document records and invalidates stale writes, preserving preferences', async () => {
  localStorage.setItem('koeda:theme', 'dracula')
  const a = await openDraft(noop)
  a.edit(save('one'))
  await a.select(null)
  const b = await openDraft(noop)
  a.edit(save('two'))
  await a.remove('all')
  expect(await a.list()).toHaveLength(0)
  b.edit(save('stale'))
  await expect(b.list()).rejects.toBeInstanceOf(Conflict)
  expect(localStorage.getItem('koeda:theme')).toBe('dracula')
  a.edit(save('new'))
  expect(await a.list()).toHaveLength(1)
  a.close()
  b.close()
})

test('an interrupted save replays only against its own document', async () => {
  const db = await openLibrary()
  const doc = await db.open()
  const change: Change = {
    id: doc.id,
    base: 0,
    epoch: doc.epoch,
    revision: uid(),
    data: encodeSnapshot(sample('未提交的正文')),
  }
  checkpoint(change)
  db.close()
  const a = await openDraft(noop)
  expect(a.id).toBe(doc.id)
  expect(a.data?.doc.textContent).toBe('未提交的正文')
  expect(await a.list()).toHaveLength(1)
  a.close()
})

test('rapid switching gives every save its own document and respects an in-flight checkpoint', async () => {
  const a = await openDraft(noop)
  const ids = []
  for (let i = 0; i < 12; i++) {
    ids.push(a.id)
    a.edit(save('初稿 ' + i))
    a.leaving()
    a.edit(save('完成 ' + i))
    await a.select(null)
  }
  expect(new Set(ids).size).toBe(12)
  const entries = await a.list()
  expect(entries.map((e) => e.id)).toEqual([...ids].reverse())
  for (const [i, id] of ids.entries()) {
    const doc = await a.select(id)
    expect(doc?.doc.textContent).toBe('完成 ' + i)
  }
  a.close()
})

test('clear invalidates a late checkpoint even for a previously unsaved document', async () => {
  const db = await openLibrary()
  const draft = await db.open()
  await db.clear()
  checkpoint({
    id: draft.id,
    epoch: draft.epoch,
    revision: uid(),
    base: 0,
    data: encodeSnapshot(sample('过期的标签页')),
  })
  db.close()
  const a = await openDraft(noop)
  expect(await a.list()).toHaveLength(0)
  a.close()
})

test('document history includes hidden branches, descriptions, and untitled notes', async () => {
  const a = await openDraft(noop)
  const draft = sample('- 路线\n  > 周六出发\n  - 杭州')
  draft.doc = fold(EditorState.create({ doc: draft.doc }), 2).doc
  a.edit(() => draft)
  const [entry] = await a.list()
  expect(entry.title).toBe('')
  expect(entry.body).toBe('路线\n周六出发\n杭州')
  a.close()
})
