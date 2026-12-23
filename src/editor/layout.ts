import type { Node } from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'
import { metrics, largeOutline, minGroup, maxGroup } from './metrics'
import { item, hasChildren } from './schema'

// Keep actual heights only for previously laid out, expanded, wrapped groups.
// No estimates are used for multiline content. Never keep a detached editor alive.
export function createLayoutCache() {
  let heights = new WeakMap<HTMLElement, { node: Node; height: number }>()
  function clear(container: HTMLElement) {
    heights = new WeakMap()
    for (const element of container.querySelectorAll<HTMLElement>('.measured')) {
      element.classList.remove('measured')
      element.style.removeProperty('--measured-height')
    }
  }
  function capture(view: EditorView) {
    if (
      !CSS.supports('content-visibility', 'auto') ||
      metrics(view.state.doc).count < largeOutline ||
      view.dom.querySelector('.fold-transition')
    )
      return
    view.state.doc.descendants((node, pos) => {
      if (node.type !== item || node.attrs.folded || !hasChildren(node)) return false
      const { count, width, limit } = metrics(node)
      if (count > maxGroup || limit) return true
      if (count < minGroup || width <= 36) return false
      const element = view.nodeDOM(pos)
      if (element instanceof HTMLElement && !element.classList.contains('measured')) {
        const height = element.getBoundingClientRect().height
        if (height) heights.set(element, { node, height })
      }
      return false
    })
  }
  function update(element: HTMLElement, node: Node) {
    const known = heights.get(element)
    if (!known) return
    if (!node.attrs.folded && known.node.eq(node)) {
      element.classList.add('measured')
      element.style.setProperty('--measured-height', known.height + 'px')
      return
    }
    if (!node.attrs.folded) heights.delete(element)
    if (element.classList.contains('measured')) {
      element.classList.remove('measured')
      element.style.removeProperty('--measured-height')
    }
  }
  return { clear, capture, update }
}
export type LayoutCache = ReturnType<typeof createLayoutCache>
