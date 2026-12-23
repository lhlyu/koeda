import { type Node } from 'prosemirror-model'
import { Plugin, TextSelection, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import { item, hasChildren, path, uid } from './schema'
import { cursor, move, range } from './commands'
import { toggleBranch } from './folding'

export function outlineDecorations(
  state: EditorState,
  focus: string | null,
  matches: readonly number[],
  query: string
) {
  const chain = path(state.doc, focus)
  const decos: Decoration[] = []
  const { $head, empty } = state.selection
  if (empty && $head.depth >= 2) {
    decos.push(Decoration.node($head.before(-1), $head.after(-1), { class: 'current' }))
  }
  if (chain.length) {
    let i = 0
    state.doc.descendants((node, pos) => {
      if (i >= chain.length) return false
      if (node === chain[i]) {
        i++
        decos.push(
          Decoration.node(pos, pos + node.nodeSize, { class: i === chain.length ? 'zoom' : 'ancestor' })
        )
        return i < chain.length
      }
      return false
    })
  }
  for (const pos of matches) {
    const selected = state.selection.from === pos && state.selection.to === pos + query.length
    decos.push(
      Decoration.inline(pos, pos + query.length, { class: selected ? 'match current-match' : 'match' })
    )
  }
  return DecorationSet.create(state.doc, decos)
}

// Match against the original UTF-16 offsets. Lowercasing the whole string
// changes the length of letters such as capital dotted I.
export function findMatches(doc: Node, query: string) {
  const positions: number[] = []
  if (!query) return positions
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(literal, 'giu')
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return
    for (const match of node.textContent.matchAll(pattern)) positions.push(pos + 1 + match.index)
    return false
  })
  return positions
}

export const repair = new Plugin({
  appendTransaction(trs, _, state) {
    if (!trs.some((tr) => tr.docChanged)) return
    const tr = state.tr
    const ids = new Set<string>()
    state.doc.descendants((n, pos) => {
      if (n.type !== item) return false
      if (!n.attrs.id || ids.has(n.attrs.id)) tr.setNodeAttribute(pos, 'id', uid())
      ids.add(n.attrs.id)
      if (n.attrs.folded && !hasChildren(n)) tr.setNodeAttribute(pos, 'folded', false)
    })
    if (tr.docChanged) return tr
  },
})

function startDrag(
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
  function drag(event: PointerEvent) {
    if (!active && Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) < 5) return
    if (!active) source.classList.add('moving')
    active = true
    dest = open = undefined
    line.remove()
    const y = event.clientY
    const bounds = scroller.getBoundingClientRect()
    if (y < bounds.top + 28) scroller.scrollBy(0, -16)
    else if (y > bounds.bottom - 28) scroller.scrollBy(0, 16)
    const target = document.elementFromPoint(event.clientX, y)?.closest<HTMLElement>('.branch')
    if (!target || target.classList.contains('zoom')) return
    const label = target.querySelector('.label')!
    const rect = label.getBoundingClientRect()
    const point = view.state.doc.resolve(view.posAtDOM(label, 0))
    const start = point.before(-1),
      end = point.after(-1)
    if (start >= block.start && start < block.end) return
    const child = event.clientX > rect.left + 28 && y >= rect.top + rect.height * 0.25
    const below = y > rect.top + rect.height / 2
    if (child) open = start
    dest = child ? end - 1 : below ? end : start
    const top =
      (child && !point.node(-1).attrs.folded) || (!child && below)
        ? target.getBoundingClientRect().bottom
        : child
          ? rect.bottom
          : rect.top
    Object.assign(line.style, {
      left: rect.left + (child ? 12 : -17) + 'px',
      width: rect.width - 12 + 'px',
      top: top + 'px',
    })
    document.body.appendChild(line)
  }
  function finish(event: PointerEvent) {
    window.removeEventListener('pointermove', drag)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    line.remove()
    source.classList.remove('moving')
    if (event.type === 'pointercancel' || view.isDestroyed || view.state.doc !== original) return
    if (!active) return activate()
    if (dest !== undefined) {
      const tr = move(view.state, block, dest, open)
      if (tr) view.dispatch(tr)
    }
    view.focus()
  }
  window.addEventListener('pointermove', drag)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
}

export function branchView(
  node: Node,
  view: EditorView,
  getPos: () => number | undefined,
  zoom: (id: string) => void,
  menu: (x: number, y: number) => void,
  scroller: HTMLElement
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
  const arrow = button('arrow', '展开或折叠')
  const dot = button('dot', '点击聚焦 · 拖动排序')
  const touchMode = () => matchMedia('(max-width: 720px), (hover: none), (pointer: coarse)').matches
  const svgNS = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(svgNS, 'svg')
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('width', '16')
  icon.setAttribute('height', '16')
  const use = document.createElementNS(svgNS, 'use')
  icon.appendChild(use)
  dot.appendChild(icon)
  const box = button('task', '切换完成状态')
  dom.append(controls, contentDOM)
  function update(next: Node) {
    if (next.type !== item) return false
    node = next
    arrow.hidden = !hasChildren(next)
    const marker = arrow.hidden ? 'file' : next.attrs.folded ? 'closed' : 'open'
    use.setAttribute('href', '#marker-' + marker)
    arrow.setAttribute('aria-expanded', String(!next.attrs.folded))
    box.hidden = next.attrs.done === null
    box.setAttribute('aria-pressed', String(!!next.attrs.done))
    dom.classList.toggle('folded', next.attrs.folded)
    if (next.attrs.folded) {
      let hidden = 0
      next.descendants((child) => {
        if (child.type !== item) return false
        hidden++
      })
      dom.style.setProperty('--hidden-count', '"' + hidden + '"')
      arrow.title = '展开 ' + hidden + ' 个子节点'
    } else {
      arrow.title = '折叠子节点'
      dom.style.removeProperty('--hidden-count')
    }
    dot.title = touchMode() && !arrow.hidden ? arrow.title : '点击聚焦 · 拖动排序'
    dot.setAttribute('aria-label', dot.title)
    dom.classList.toggle('completed', !!next.attrs.done)
    dom.classList.toggle('todo', next.attrs.done !== null)
    return true
  }
  update(node)
  arrow.onclick = () => {
    toggleBranch(view, getPos()!)
    view.focus()
  }
  box.onclick = () => {
    view.dispatch(view.state.tr.setNodeAttribute(getPos()!, 'done', !node.attrs.done))
    view.focus()
  }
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
