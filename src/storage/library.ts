import { documentId, uid } from '../id'
import { metrics } from '../editor/metrics'
import { decodeSnapshot, type StoredSnapshot, type Snapshot, type Position } from './snapshot'

// These on-disk names identify the existing IndexedDB library. Keep them stable.
export const documentDatabaseName = 'koeda-articles'
export const documentStoreName = 'articles'
export const historyLimit = 100
export class Conflict extends Error {}
type Revision = string | 0
interface LibraryState {
  current: string | null
  epoch: string
  order: string[]
}

export interface Entry {
  id: string
  title: string
  body: string
  updatedAt: number
  revision: string
}

export interface Change {
  id: string
  epoch: string
  revision: string
  base: Revision
  inFlight?: Revision
  data: StoredSnapshot | null
}

export interface OpenDocument {
  id: string
  epoch: string
  revision: Revision
  data?: Snapshot
}

const journalPrefix = 'koeda:pending:'
const positionPrefix = 'koeda:position:'

export function hasBody({ doc }: Snapshot) {
  return doc.children.some((node, i) => i > 0 && metrics(node).chars > 0)
}

function localRead<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return
  }
}

function forget(id: string) {
  try {
    localStorage.removeItem(positionPrefix + id)
    localStorage.removeItem(journalPrefix + id)
  } catch {
    /* IndexedDB remains authoritative. */
  }
}

export function checkpoint(change: Change) {
  try {
    localStorage.setItem(journalPrefix + change.id, JSON.stringify(change))
  } catch {
    /* best effort */
  }
}

export function savePosition({ id, revision }: OpenDocument, position: Position) {
  if (!revision) return
  try {
    localStorage.setItem(positionPrefix + id, JSON.stringify({ revision, ...position }))
  } catch {
    /* optional */
  }
}

function restore(data: StoredSnapshot, revision: Revision, key: string) {
  const snapshot = decodeSnapshot(data)
  const pos = localRead<Position & { revision: Revision }>(key)
  if (
    pos?.revision === revision &&
    Number.isInteger(pos.caret) &&
    Number.isFinite(pos.scroll) &&
    (pos.focus === null || typeof pos.focus === 'string')
  ) {
    snapshot.caret = pos.caret
    snapshot.focus = pos.focus
    snapshot.scroll = pos.scroll
  }
  return snapshot
}

// Accept an unload journal only if the preceding revision is still current.
export function recover<T>(
  revision: Revision,
  pending?: { base: Revision; inFlight?: Revision; revision: Revision; data: T } | null
) {
  if (!pending || pending.revision === revision) return undefined
  return pending.base === revision || pending.inFlight === revision ? pending.data : undefined
}

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(documentDatabaseName, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('meta').put({ current: null, epoch: uid(), order: [] }, 'library')
      db.createObjectStore(documentStoreName, { keyPath: 'id' })
      db.createObjectStore('catalog', { keyPath: 'id' })
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

interface Stores {
  meta: IDBObjectStore
  documents: IDBObjectStore
  catalog: IDBObjectStore
}

function erase(stores: Stores, state: LibraryState, id: string) {
  stores.documents.delete(id)
  stores.catalog.delete(id)
  state.order = state.order.filter((key) => key !== id)
  if (state.current === id) state.current = null
}

function put(
  stores: Stores,
  state: LibraryState,
  id: string,
  revision: string,
  data: StoredSnapshot,
  snapshot: Snapshot
) {
  const { doc } = snapshot
  // Keep searchable text separate so opening history does not deserialize
  // up to 100 full ProseMirror trees.
  const body = doc.textBetween(doc.firstChild!.nodeSize, doc.content.size, '\n').trim()
  const title = doc.firstChild!.textContent.trim()
  const entry: Entry = { id, revision, updatedAt: Date.now(), title, body }
  stores.documents.put({ id, data })
  stores.catalog.put(entry)
  state.current = id
  state.order = [id, ...state.order.filter((key) => key !== id)]
  const oldest = state.order[historyLimit]
  if (oldest) erase(stores, state, oldest)
  return oldest
}

export async function openLibrary() {
  const db = await database()
  // Serialize library changes in a single IndexedDB transaction. The ordered
  // list is bounded to 100 IDs; opening a document never changes edit order.
  async function transact<T>(fn: (stores: Stores, state: LibraryState) => Promise<T>) {
    const tx = db.transaction(['meta', documentStoreName, 'catalog'], 'readwrite')
    const stores = {
      meta: tx.objectStore('meta'),
      documents: tx.objectStore(documentStoreName),
      catalog: tx.objectStore('catalog'),
    }
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('写入失败'))
    })
    try {
      const state: LibraryState = await request(stores.meta.get('library'))
      const value = await fn(stores, state)
      stores.meta.put(state, 'library')
      await done
      return value
    } catch (error) {
      try {
        tx.abort()
      } catch {
        /* transaction has already ended */
      }
      await done.catch(() => {})
      throw error
    }
  }

  async function commit(change: Change, snapshot?: Snapshot, replay = false) {
    const { id, revision, data } = change
    const removed = await transact(async (stores, state) => {
      const previous: Entry | undefined = await request(stores.catalog.get(id))
      const actual = previous?.revision ?? 0
      if (replay && (state.epoch !== change.epoch || recover(actual, change) === undefined)) return undefined
      if (!replay && (state.epoch !== change.epoch || change.base !== actual)) throw new Conflict()
      if (!data) {
        erase(stores, state, id)
        return id
      }
      const current = snapshot ?? decodeSnapshot(data)
      if (!hasBody(current)) return undefined
      return put(stores, state, id, revision, data, current)
    })
    if (removed && removed !== id) forget(removed)
    if (removed === id) {
      try {
        localStorage.removeItem(positionPrefix + id)
      } catch {
        /* optional */
      }
    }
    const key = journalPrefix + id
    if (localRead<Change>(key)?.revision === revision) {
      try {
        localStorage.removeItem(key)
      } catch {
        /* optional */
      }
    }
  }

  let keys: string[] = []
  try {
    keys = Object.keys(localStorage).filter((key) => key.startsWith(journalPrefix))
  } catch {
    /* optional */
  }
  for (const key of keys) {
    const change = localRead<Change>(key)
    if (change && key === journalPrefix + change.id) await commit(change, undefined, true)
  }

  // undefined resumes the last document. null starts a new, unsaved page.
  async function open(id?: string | null): Promise<OpenDocument> {
    return transact(async (stores, state) => {
      const key = id === undefined ? state.current : id
      if (!key) {
        state.current = null
        return { id: documentId(), revision: 0, epoch: state.epoch }
      }
      const record = await request(stores.documents.get(key))
      if (!record) throw new Error('文档已被删除')
      const { revision } = await request(stores.catalog.get(key))
      const data = restore(record.data, revision, positionPrefix + key)
      state.current = key
      return { id: key, revision, epoch: state.epoch, data }
    })
  }

  async function list(): Promise<Entry[]> {
    const tx = db.transaction(['catalog', 'meta'])
    const [state, entries] = await Promise.all([
      request<LibraryState>(tx.objectStore('meta').get('library')),
      request<Entry[]>(tx.objectStore('catalog').getAll()),
    ])
    const lookup = new Map(entries.map((entry) => [entry.id, entry]))
    return state.order.map((id) => lookup.get(id)!)
  }
  async function remove(entry: Entry) {
    await transact(async (stores, state) => {
      const current = await request(stores.catalog.get(entry.id))
      if (current?.revision !== entry.revision) throw new Conflict()
      erase(stores, state, entry.id)
    })
    forget(entry.id)
  }
  async function clear() {
    await transact(async (stores, state) => {
      stores.documents.clear()
      stores.catalog.clear()
      state.current = null
      state.order = []
      state.epoch = uid()
    })
    try {
      for (const key of Object.keys(localStorage))
        if (key.startsWith(positionPrefix) || key.startsWith(journalPrefix)) localStorage.removeItem(key)
    } catch {
      /* optional */
    }
  }
  return { open, list, commit, remove, clear, close: () => db.close() }
}
