import type { EditorView } from 'prosemirror-view'

// Mobile browsers can resize only the visual viewport when the keyboard opens.
// Size the shell once, rather than also adding the keyboard height to the paper.
export function followViewport(shell: HTMLElement) {
  const viewport = window.visualViewport
  if (!viewport) return
  const update = () => {
    // Leave pinch zoom to the browser.
    if (viewport.scale !== 1) return
    shell.style.setProperty('--view-height', Math.floor(viewport.height) + 'px')
    shell.style.setProperty('--view-top', viewport.offsetTop + 'px')
  }
  update()
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  window.addEventListener('resize', update)
  return () => {
    viewport.removeEventListener('resize', update)
    viewport.removeEventListener('scroll', update)
    window.removeEventListener('resize', update)
  }
}

export function caretScroll(top: number, bottom: number, height: number, previousHeight: number) {
  // A reader may have already scrolled away from the selection. Resizing
  // browser chrome must not jump back to that old cursor.
  if (height >= previousHeight || height <= 0 || bottom <= 0 || top >= previousHeight) return 0
  const padding = Math.min(16, Math.max(0, (height - (bottom - top)) / 2))
  return bottom > height ? bottom - height + padding : 0
}

export function keepCaretVisible(view: EditorView, pane: HTMLElement, previousHeight: number) {
  if (view.isDestroyed || !view.hasFocus() || !view.state.selection.empty) return
  const caret = view.coordsAtPos(view.state.selection.head)
  const rect = pane.getBoundingClientRect()
  pane.scrollTop += caretScroll(
    caret.top - rect.top,
    caret.bottom - rect.top,
    pane.clientHeight,
    previousHeight
  )
}
