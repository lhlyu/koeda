import type { EditorView } from 'prosemirror-view'
import { move, range } from './commands'

export function startDrag(
  e: PointerEvent,
  view: EditorView,
  pos: number,
  scroller: HTMLElement,
  activate: () => void
) {
  const original = view.state.doc
  const source = view.nodeDOM(pos) as HTMLElement
  const block = range(view.state, pos)!
  let active = false
  let dest: number | undefined, open: number | undefined
  const line = document.createElement('div')
  line.className = 'drop-line'
  let frame = 0
  let latest = e
  let previousTarget: HTMLElement | undefined
  let start = 0,
    end = 0
  function paint(final = false) {
    frame = 0
    if (view.isDestroyed || view.state.doc !== original) return
    const { clientX: x, clientY: y } = latest
    const bounds = scroller.getBoundingClientRect()
    const speed = final ? 0 : y < bounds.top + 28 ? -16 : y > bounds.bottom - 28 ? 16 : 0
    const scroll =
      speed &&
      (speed < 0
        ? scroller.scrollTop > 0
        : scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1)
    dest = open = undefined
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('.branch')
    if (target && view.dom.contains(target) && !target.matches('.zoom,.ancestor')) {
      const label = target.querySelector<HTMLElement>(':scope > .children > .label')!
      if (target !== previousTarget) {
        const point = original.resolve(view.posAtDOM(label, 0))
        start = point.before(-1)
        end = point.after(-1)
        previousTarget = target
      }
      if (start < block.start || start >= block.end) {
        const rect = label.getBoundingClientRect()
        const child = x > rect.left + 28 && y >= rect.top + rect.height * 0.25
        const below = y > rect.top + rect.height / 2
        const next = child ? end - 1 : below ? end : start
        if (next < block.start || next > block.end) {
          dest = next
          if (child) open = start
          const top =
            (child && !target.classList.contains('folded')) || (!child && below)
              ? target.getBoundingClientRect().bottom
              : child
                ? rect.bottom
                : rect.top
          line.style.transform = 'translate(' + (rect.left + (child ? 12 : -17)) + 'px,' + top + 'px)'
          line.style.width = rect.width - 12 + 'px'
        }
      }
    }
    line.hidden = dest === undefined
    if (scroll) {
      scroller.scrollBy(0, speed)
      frame = requestAnimationFrame(() => paint())
    }
  }
  function drag(event: PointerEvent) {
    if (event.pointerId !== e.pointerId) return
    if (!active) {
      if (Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) < 5) return
      active = true
      source.classList.add('moving')
      line.hidden = true
      document.body.appendChild(line)
    }
    latest = event
    if (!frame) frame = requestAnimationFrame(() => paint())
  }
  function finish(event: Event) {
    if (event instanceof PointerEvent && event.pointerId !== e.pointerId) return
    window.removeEventListener('blur', finish)
    window.removeEventListener('pointermove', drag)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    cancelAnimationFrame(frame)
    const cancelled =
      !(event instanceof PointerEvent) ||
      event.type !== 'pointerup' ||
      view.isDestroyed ||
      view.state.doc !== original
    if (!cancelled && active) {
      latest = event
      paint(true)
    }
    line.remove()
    source.classList.remove('moving')
    if (cancelled) return
    if (!active) return activate()
    if (dest !== undefined) {
      const tr = move(view.state, block, dest, open)
      if (tr) view.dispatch(tr)
    }
    view.focus()
  }
  window.addEventListener('blur', finish)
  window.addEventListener('pointermove', drag)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
}
