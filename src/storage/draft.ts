import { uid } from '../id'
import type { Snapshot } from '../editor/files'

export type SaveStatus = 'saving' | 'saved' | 'error' | 'conflict'
type Revision = number | string
interface Draft {
  revision: Revision
  data: Snapshot
}
interface Pending extends Draft {
  base: Revision
  inFlight?: Revision
}
const journal = 'koeda:pending'
const store = 'drafts'

function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('koeda', 1)
    req.onupgradeneeded = () => req.result.createObjectStore(store)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function readJournal(): Pending | null {
  try {
    return JSON.parse(localStorage.getItem(journal) ?? 'null')
  } catch {
    return null
  }
}

// During unload, the previous transaction can commit after the last input.
// Only replay our own successor, never a draft based on a different tab's revision.
export function recover(revision: Revision, pending: Pending | null) {
  if (!pending || pending.revision === revision) return
  if (pending.base === revision || pending.inFlight === revision) return pending.data
}

export async function openDraft(report: (status: SaveStatus) => void) {
  const db = await database()
  const existing = await new Promise<Draft | undefined>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get('active')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  let revision = existing?.revision ?? 0
  const recovered = recover(revision, readJournal())
  let pending: Draft | null = null
  let writing: Revision | undefined
  let conflict = false
  let timer: number | undefined
  const initial = recovered ?? existing?.data

  function checkpoint() {
    if (!pending || conflict) return
    try {
      localStorage.setItem(journal, JSON.stringify({ ...pending, base: revision, inFlight: writing }))
    } catch {
      // A full or blocked localStorage must not prevent the IndexedDB write.
    }
  }

  function flush() {
    window.clearTimeout(timer)
    if (writing || conflict || !pending) return
    const next = pending
    writing = next.revision
    let tx: IDBTransaction
    try {
      tx = db.transaction(store, 'readwrite')
    } catch {
      writing = undefined
      report('error')
      return
    }
    const drafts = tx.objectStore(store)
    const req = drafts.get('active')
    req.onsuccess = () => {
      if ((req.result?.revision ?? 0) !== revision) {
        conflict = true
        tx.abort()
        return
      }
      try {
        drafts.put(next, 'active')
      } catch {
        tx.abort()
      }
    }
    tx.onabort = () => {
      writing = undefined
      report(conflict ? 'conflict' : 'error')
    }
    tx.oncomplete = () => {
      revision = next.revision
      writing = undefined
      if (next === pending) {
        pending = null
        report('saved')
        if (readJournal()?.revision === revision) localStorage.removeItem(journal)
      } else flush()
    }
  }

  // View state can be persisted without creating a new content version.
  // A stale tab must neither write its old text nor lock other tabs on scroll.
  function savePosition(position: Omit<Snapshot, 'doc'>) {
    if (conflict || (!initial && !pending && revision === 0)) return
    if (pending) {
      if (writing !== pending.revision) pending.data = { ...pending.data, ...position }
      return
    }
    const expected = revision
    let tx: IDBTransaction
    try {
      tx = db.transaction(store, 'readwrite')
    } catch {
      writing = undefined
      report('error')
      return
    }
    const drafts = tx.objectStore(store)
    const req = drafts.get('active')
    req.onsuccess = () => {
      const current: Draft | undefined = req.result
      if (current?.revision !== expected) return
      drafts.put({ ...current, data: { ...current.data, ...position } }, 'active')
    }
  }

  function save(value: Snapshot) {
    if (conflict) return
    pending = { data: value, revision: uid() }
    report('saving')
    window.clearTimeout(timer)
    timer = window.setTimeout(flush, 120)
  }

  return {
    data: initial,
    savePosition,
    recovered,
    save,
    leaving() {
      checkpoint()
      flush()
    },
  }
}
