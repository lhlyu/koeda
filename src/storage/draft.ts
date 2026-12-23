import { uid } from '../id'
import { createAutosave } from './autosave'
import { decodeSnapshot, encodeSnapshot, type Snapshot, type StoredSnapshot, type Position } from './snapshot'

export type SaveStatus = 'pending' | 'saving' | 'saved' | 'error' | 'conflict'
type Revision = number | string
interface Draft {
  revision: Revision
  data: StoredSnapshot
}
interface Pending extends Draft {
  base: Revision
  inFlight?: Revision
}
const journal = 'koeda:pending'
const positionKey = 'koeda:position'
const store = 'drafts'

function restorePosition(draft?: Draft) {
  if (!draft) return
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey) ?? 'null')
    if (
      saved?.revision === draft.revision &&
      Number.isInteger(saved.caret) &&
      Number.isFinite(saved.scroll) &&
      (saved.focus === null || typeof saved.focus === 'string')
    ) {
      const { caret, scroll, focus } = saved
      return { ...draft.data, caret, scroll, focus }
    }
  } catch {
    // The last committed snapshot already includes a fallback position.
  }
  return draft.data
}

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
  return pending.base === revision || pending.inFlight === revision ? pending.data : undefined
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
  const stored = recovered ?? restorePosition(existing)
  const initial = stored && decodeSnapshot(stored)
  let read: (() => Snapshot) | undefined
  const autosave = createAutosave(() => {
    if (!conflict && read) save(encodeSnapshot(read()))
    read = undefined
  })

  function checkpoint() {
    if (!pending || conflict) return
    try {
      localStorage.setItem(journal, JSON.stringify({ ...pending, base: revision, inFlight: writing }))
    } catch {
      // A full or blocked localStorage must not prevent the IndexedDB write.
    }
  }

  function flush() {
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
        if (!autosave.dirty) report('saved')
        if (readJournal()?.revision === revision) localStorage.removeItem(journal)
      } else flush()
    }
  }

  // Selection and scrolling never rewrite the document. Only restore a
  // position if it belongs to the same revision as the stored content.
  function savePosition(position: Position) {
    if (conflict || !revision || pending) return
    try {
      localStorage.setItem(positionKey, JSON.stringify({ revision, ...position }))
    } catch {
      // Storage may be blocked. The IndexedDB draft is still intact.
    }
  }

  function save(value: StoredSnapshot) {
    if (conflict) return
    pending = { data: value, revision: uid() }
    report('saving')
    flush()
  }

  if (recovered) save(recovered)
  return {
    data: initial,
    edit(snapshot: () => Snapshot) {
      if (conflict) return
      read = snapshot
      if (!autosave.dirty) report('pending')
      autosave.edit()
    },
    leaving(position?: Position) {
      autosave.flush()
      if (position) savePosition(position)
      checkpoint()
      flush()
    },
  }
}
