import type { EditorView } from 'prosemirror-view'
import { fold } from './commands'
import { hasChildren, item } from './schema'

const running = new WeakMap<HTMLElement, Animation>()

// The editor state changes synchronously. Only the branch's clipping boundary
// moves, so the editable text, selection and any folded grandchildren stay intact.
export function toggleBranch(view: EditorView, pos: number) {
  const node = view.state.doc.nodeAt(pos)
  if (!node || node.type !== item || !hasChildren(node)) return
  const dom = view.nodeDOM(pos)
  if (!(dom instanceof HTMLElement) || dom.matches('.zoom, .ancestor')) return

  const from = dom.getBoundingClientRect().height
  running.get(dom)?.cancel()
  running.delete(dom)
  dom.classList.remove('fold-transition')
  if (!dom.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    view.dispatch(fold(view.state, pos))
    return
  }

  // Keep descendants in layout until the closing transition has finished.
  dom.classList.add('fold-transition')
  view.dispatch(fold(view.state, pos))
  const firstChild = dom.querySelector(':scope > .children > .branch')
  if (!firstChild || !dom.isConnected) {
    dom.classList.remove('fold-transition')
    return
  }

  const expanding = node.attrs.folded
  const rect = dom.getBoundingClientRect()
  const to = expanding ? rect.height : firstChild.getBoundingClientRect().top - rect.top
  const motion = dom.animate([{ height: from + 'px' }, { height: to + 'px' }], {
    duration: expanding ? 155 : 115,
    easing: expanding ? 'cubic-bezier(.22,.65,.35,1)' : 'cubic-bezier(.32,.72,.38,1)',
    fill: 'both',
  })
  running.set(dom, motion)
  motion.onfinish = motion.oncancel = () => {
    if (running.get(dom) !== motion) return
    running.delete(dom)
    dom.classList.remove('fold-transition')
    motion.cancel()
  }
}
