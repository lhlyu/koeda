import { uid } from '../id'
import { createAutosave } from './autosave'
import { encodeSnapshot, type Position, type Snapshot } from './snapshot'
import { checkpoint, Conflict, hasBody, openLibrary, savePosition, type Change, type Entry } from './library'

export type SaveStatus = 'empty' | 'pending' | 'saving' | 'saved' | 'error' | 'conflict'

export async function openDraft(report: (status: SaveStatus) => void) {
  const library = await openLibrary()
  let current = await library.open().catch((error) => {
    library.close()
    throw error
  })
  let read: (() => Snapshot) | undefined
  let pending: Change | undefined
  let writing: Promise<void> | undefined
  let failure: unknown
  const status = () => report(current.revision ? 'saved' : 'empty')
  status()

  // The idle timer holds a reader, never a serialized copy per keystroke.
  const autosave = createAutosave(() => {
    if (!read || failure instanceof Conflict) return
    const snapshot = read()
    read = undefined
    const data = hasBody(snapshot) ? encodeSnapshot(snapshot) : null
    if (!data && !current.revision && !pending) {
      status()
      return
    }
    const change: Change = {
      id: current.id,
      epoch: current.epoch,
      base: current.revision,
      inFlight: pending && !pending.data ? 0 : pending?.revision,
      revision: uid(),
      data,
    }
    pending = change
    report('saving')
    const commit = async () => {
      if (failure instanceof Conflict) return
      change.base = current.revision
      try {
        await library.commit(change, snapshot)
        current.revision = data ? change.revision : 0
        failure = undefined
        if (pending === change) {
          pending = undefined
          if (!autosave.dirty) status()
        }
      } catch (error) {
        failure = error
        report(error instanceof Conflict ? 'conflict' : 'error')
      }
    }
    writing = writing ? writing.then(commit) : commit()
  })

  async function flush(position?: Position) {
    autosave.flush()
    await writing
    if (failure) throw failure
    if (position) savePosition(current, position)
  }

  async function select(id: string | null, position?: Position) {
    await flush(position)
    current = await library.open(id)
    status()
    return current.data
  }

  return {
    get id() {
      return current.id
    },
    get data() {
      return current.data
    },
    edit(snapshot: () => Snapshot) {
      if (failure instanceof Conflict) return
      if (!current.revision && !pending && !autosave.dirty && !hasBody(snapshot())) return
      read = snapshot
      if (!autosave.dirty) report('pending')
      autosave.edit()
    },
    leaving(position?: Position) {
      autosave.flush()
      if (pending && !(failure instanceof Conflict)) checkpoint(pending)
      else if (position) savePosition(current, position)
    },
    async list(position?: Position) {
      await flush(position)
      return library.list()
    },
    select,
    async remove(target: Entry | 'all') {
      await flush()
      const reset = target === 'all' ? Boolean(current.revision) : target.id === current.id
      if (target === 'all') await library.clear()
      else await library.remove(target)
      if (reset || target === 'all') {
        current = await library.open(null)
        status()
      }
      return reset
    },
    close() {
      autosave.flush()
      if (writing) void writing.finally(library.close)
      else library.close()
    },
  }
}
export type DraftSession = Awaited<ReturnType<typeof openDraft>>
