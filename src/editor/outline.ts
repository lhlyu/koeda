import type { LayoutCache } from './layout'
import { metrics, layoutBucket, wideList } from './metrics'
import type { Node } from 'prosemirror-model'
import { Plugin, TextSelection, type Transaction, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import { uid } from '../id'
import { item, hasChildren, findItem } from './schema'
import { cursor } from './commands'
import { startDrag } from './drag'
import { toggleBranch } from './folding'

export function outlineDecorations(state: EditorState, focus: string | null) {
  const root = findItem(state.doc, focus)
  const decos: Decoration[] = []
  const { $head, empty } = state.selection
  if (empty && $head.depth >= 2) {
    decos.push(Decoration.node($head.before(-1), $head.after(-1), { class: 'current' }))
  }
  if (root) {
    const point = state.doc.resolve(root.pos + 1)
    for (let depth = 1; depth <= point.depth; depth++) {
      decos.push(
        Decoration.node(point.before(depth), point.after(depth), {
          class: depth === point.depth ? 'zoom' : 'ancestor',
        })
      )
    }
  }
  return DecorationSet.create(state.doc, decos)
}

// A replacement wholly within a textblock cannot introduce duplicate IDs
// or remove the last child of a folded item.
function changesStructure(tr: Transaction) {
  if (tr.getMeta('koeda:fold')) return false
  return tr.steps.some((step, i) => {
    const before = tr.docs[i]
    const after = tr.docs[i + 1] ?? tr.doc
    let inline = true,
      mapped = false
    step.getMap().forEach((from, to, start, end) => {
      const a = before.resolve(from),
        b = after.resolve(start)
      mapped = true
      inline &&=
        a.parent.isTextblock &&
        b.parent.isTextblock &&
        a.sameParent(before.resolve(to)) &&
        b.sameParent(after.resolve(end))
    })
    return !mapped || !inline
  })
}

export const repair = new Plugin({
  appendTransaction(trs, _, state) {
    if (!trs.some(changesStructure)) return null
    const tr = state.tr
    const ids = new Set<string>()
    state.doc.descendants((n, pos) => {
      if (n.type !== item) return false
      if (!n.attrs.id || ids.has(n.attrs.id)) tr.setNodeAttribute(pos, 'id', uid())
      ids.add(n.attrs.id)
      if (n.attrs.folded && !hasChildren(n)) tr.setNodeAttribute(pos, 'folded', false)
      return true
    })
    return tr.docChanged ? tr : null
  },
})

let touchQuery: MediaQueryList | undefined
function touchMode() {
  touchQuery ??= matchMedia('(max-width: 720px), (hover: none), (pointer: coarse)')
  return touchQuery.matches
}

export function branchView(
  node: Node,
  view: EditorView,
  getPos: () => number | undefined,
  zoom: (id: string) => void,
  menu: (x: number, y: number) => void,
  scroller: HTMLElement,
  layout: LayoutCache
): NodeView {
  const dom = document.createElement('section')
  dom.className = 'branch'
  const controls = document.createElement('div')
  controls.className = 'controls'
  controls.contentEditable = 'false'
  const contentDOM = document.createElement('div')
  contentDOM.className = 'children'
  const button = (name: string, hint: string) => {
    const btn = document.createElement('button')
    btn.className = name
    btn.type = 'button'
    btn.title = hint
    btn.tabIndex = -1
    btn.setAttribute('aria-label', hint)
    controls.appendChild(btn)
    return btn
  }
  let arrow: HTMLButtonElement | undefined
  const dot = button('dot', '点击聚焦 · 拖动排序')
  const svgNS = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(svgNS, 'svg')
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('width', '16')
  icon.setAttribute('height', '16')
  const use = document.createElementNS(svgNS, 'use')
  icon.appendChild(use)
  dot.appendChild(icon)
  let box: HTMLButtonElement | undefined
  dom.append(controls, contentDOM)
  let initialized = false
  function update(next: Node) {
    if (next.type !== item) return false
    const old = node
    node = next
    const children = hasChildren(next)
    const folded = next.attrs.folded
    const summary = metrics(next)
    if (children && !arrow) {
      arrow = button('arrow', '展开或折叠')
      controls.prepend(arrow)
      arrow.onclick = () => {
        toggleBranch(view, getPos()!)
        view.focus()
      }
    } else if (!children && arrow) {
      arrow.remove()
      arrow = undefined
    }
    if (
      !initialized ||
      children !== hasChildren(old) ||
      folded !== old.attrs.folded ||
      (folded && summary.count !== metrics(old).count)
    ) {
      const marker = !children ? 'file' : folded ? 'closed' : 'open'
      use.setAttribute('href', '#marker-' + marker)
      dom.classList.toggle('has-children', children)
      dom.classList.toggle('folded', folded)
      if (folded) dom.style.setProperty('--hidden-count', '"' + summary.count + '"')
      else dom.style.removeProperty('--hidden-count')
      if (arrow) {
        arrow.setAttribute('aria-expanded', String(!folded))
        arrow.title = folded ? '展开 ' + summary.count + ' 个子节点' : '折叠子节点'
      }
      dot.title = arrow && touchMode() ? arrow.title : '点击聚焦 · 拖动排序'
      dot.setAttribute('aria-label', dot.title)
    }
    if (!initialized || old.attrs.done !== next.attrs.done) {
      if (next.attrs.done !== null) {
        if (!box) {
          box = button('task', '切换完成状态')
          dot.after(box)
          box.onclick = () => {
            view.dispatch(view.state.tr.setNodeAttribute(getPos()!, 'done', !node.attrs.done))
            view.focus()
          }
        }
        box.setAttribute('aria-pressed', String(!!next.attrs.done))
      } else if (box) {
        box.remove()
        box = undefined
      }
      dom.classList.toggle('completed', !!next.attrs.done)
      dom.classList.toggle('todo', next.attrs.done !== null)
    }
    if (!initialized || old.childCount !== next.childCount)
      dom.classList.toggle('wide', next.childCount > wideList)
    const size = layoutBucket(next)
    const prior = initialized ? layoutBucket(old) : 0
    if (prior !== size) {
      if (size) dom.dataset.fit = String(size)
      else delete dom.dataset.fit
    }
    if (size && children && (!prior || summary.lines !== metrics(old).lines)) {
      dom.style.setProperty('--row-count', String(summary.lines))
    } else if ((!size || !children) && prior && hasChildren(old)) dom.style.removeProperty('--row-count')
    if (initialized && old !== next) layout.update(dom, next)
    initialized = true
    return true
  }
  update(node)
  dot.onpointerdown = (e) => {
    if (e.button !== 0 || e.ctrlKey) return
    e.preventDefault()
    const pos = getPos()!
    if (e.shiftKey) {
      const anchor = view.state.selection.$anchor
      const target = pos + (anchor.pos > pos ? 2 : node.firstChild!.nodeSize)
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor.pos, target)))
    } else
      startDrag(e, view, pos, scroller, () => {
        const touch = e.pointerType === 'touch' || touchMode()
        if (touch && hasChildren(node)) toggleBranch(view, pos)
        else zoom(node.attrs.id)
      })
  }
  dot.oncontextmenu = (e) => {
    e.preventDefault()
    view.dispatch(cursor(view.state.tr, getPos()! + 2))
    menu(e.clientX, e.clientY)
  }
  return {
    dom,
    contentDOM,
    update,
    stopEvent: (e) => controls.contains(e.target as HTMLElement),
    ignoreMutation: (m) => m.type !== 'selection' && !contentDOM.contains(m.target),
  }
}
