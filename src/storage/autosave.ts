const idleMs = 1_500
const maxWaitMs = 10_000

type Schedule = (action: () => void, delay: number) => () => void

const scheduleTimer: Schedule = (action, delay) => {
  const timer = window.setTimeout(action, delay)
  return () => window.clearTimeout(timer)
}

// Schedule a read of the latest document, not a precomputed copy per keystroke.
export function createAutosave(save: () => void, schedule: Schedule = scheduleTimer) {
  let cancelIdle: (() => void) | undefined
  let cancelDeadline: (() => void) | undefined

  function flush() {
    if (!cancelDeadline) return
    cancelIdle?.()
    cancelDeadline()
    cancelIdle = cancelDeadline = undefined
    save()
  }

  return {
    edit() {
      cancelDeadline ??= schedule(flush, maxWaitMs)
      cancelIdle?.()
      cancelIdle = schedule(flush, idleMs)
    },
    get dirty() {
      return !!cancelDeadline
    },
    flush,
  }
}
