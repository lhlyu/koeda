import { metrics } from './metrics'
import { TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { Fragment, type Node, type ResolvedPos } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'
import { uid } from '../id'
import { entry, findItem, freshCopy, hasChildren, item, label, note, rows, title } from './schema'

export function cursor(tr: Transaction, pos: number, end = pos) {
  return tr.setSelection(TextSelection.create(tr.doc, pos, end)).scrollIntoView()
}

// Follow the cursor path instead of rebuilding a list of every visible line.
export function adjacentText(
  point: ResolvedPos,
  direction: 'up' | 'down',
  focus: string | null,
  showTitle: boolean
) {
  const down = direction === 'down'
  for (let depth = point.depth - 1; depth >= 0; depth--) {
    const parent = point.node(depth)
    const activeRoot = parent.type === item && parent.attrs.id === focus
    let next = parent.maybeChild(point.index(depth) + (down ? 1 : -1))
    if (next && !(next.type === item && parent.attrs.folded && !activeRoot)) {
      if (next.type === title && !showTitle) return null
      let pos = down ? point.after(depth + 1) : point.before(depth + 1) - next.nodeSize
      while (next.type === item) {
        if (down || next.attrs.folded) {
          const useNote = !down && next.children[1]?.type === note
          pos += 1 + (useNote ? next.firstChild!.nodeSize : 0)
          next = next.child(useNote ? 1 : 0)
        } else {
          const last: Node = next.lastChild!
          pos += next.nodeSize - last.nodeSize - 1
          next = last
        }
      }
      return pos + 1 + Math.min(next.content.size, point.parentOffset)
    }
    if (activeRoot) break
  }
  return null
}

export function current(state: EditorState) {
  const { $from } = state.selection
  if ($from.depth < 2) return null
  return { node: $from.node(-1), pos: $from.before(-1) }
}

// Include whole subtrees when the selection covers adjacent siblings.
export function range(state: EditorState, pos?: number) {
  const { $from, $to } = state.selection
  if (pos === undefined && $from.depth < 2) return null
  let start = pos ?? $from.before(-1)
  let end = start + state.doc.nodeAt(start)!.nodeSize
  if (
    !state.selection.empty &&
    $from.depth >= 2 &&
    $from.depth === $to.depth &&
    $from.node(-2) === $to.node(-2) &&
    start >= $from.before(-1) &&
    start < $to.after(-1) &&
    state.doc.resolve(start).parent === $from.node(-2)
  ) {
    start = $from.before(-1)
    end = $to.after(-1)
  }
  return { start, end, content: state.doc.slice(start, end).content }
}

export function move(
  state: EditorState,
  block: NonNullable<ReturnType<typeof range>>,
  target: number,
  open?: number
) {
  const { start, end, content } = block
  if (target >= start && target <= end) return null
  const tr = closeHistory(state.tr)
  if (open !== undefined) tr.setNodeAttribute(open, 'folded', false)
  tr.delete(start, end)
  const dest = tr.mapping.map(target)
  tr.insert(dest, content)
  const { from, to } = state.selection
  if (from > start && to < end) return cursor(tr, dest + from - start, dest + to - start)
  return cursor(tr, dest + 2)
}

export type Direction = 'indent' | 'outdent' | 'up' | 'down'
export const reposition =
  (dir: Direction, focus: string | null): Command =>
  (state, dispatch) => {
    const block = range(state)
    if (!block || block.content.firstChild?.attrs.id === focus) return true
    const { start, end } = block
    const at = state.doc.resolve(start)
    const prev = at.nodeBefore
    const next = state.doc.resolve(end).nodeAfter
    let tr: Transaction | null = null
    if (dir === 'indent' && prev?.type === item) tr = move(state, block, start - 1, start - prev.nodeSize)
    if (dir === 'outdent' && at.depth && at.parent.attrs.id !== focus) tr = move(state, block, at.after())
    if (dir === 'up' && prev?.type === item) tr = move(state, block, start - prev.nodeSize)
    if (dir === 'down' && next?.type === item) tr = move(state, block, end + next.nodeSize)
    if (tr) dispatch?.(tr)
    return true
  }

export const enter =
  (focus: string | null): Command =>
  (state, dispatch) => {
    const tr = state.tr.deleteSelection()
    const { $from } = tr.selection
    if ($from.parent.type === title) {
      dispatch?.(cursor(tr, tr.doc.firstChild!.nodeSize + 2))
      return true
    }
    if ($from.parent.type === note) {
      dispatch?.(tr.insertText('\n'))
      return true
    }
    if ($from.depth < 2) return true
    const parent = $from.node(-1)
    if (
      state.selection.empty &&
      !parent.textContent &&
      parent.childCount === 1 &&
      $from.depth > 2 &&
      $from.node(-2).attrs.id !== focus &&
      parent.attrs.id !== focus
    ) {
      return reposition('outdent', focus)(state, dispatch)
    }
    const rest = $from.parent.content.cut($from.parentOffset)
    const before = $from.parentOffset === 0 && rest.size && parent.attrs.id !== focus
    const child = parent.attrs.id === focus
    let dest = before ? $from.before(-1) : $from.after(-1)
    if (child) dest = $from.after() + (parent.children[1]?.type === note ? parent.child(1).nodeSize : 0)
    if (!before) {
      tr.delete($from.pos, $from.end())
      dest -= rest.size
    }
    tr.insert(
      dest,
      item.create(
        { id: uid(), done: parent.attrs.done === null ? null : false },
        label.create(null, before ? null : rest)
      )
    )
    dispatch?.(cursor(tr, before ? tr.mapping.map($from.pos) : dest + 2))
    return true
  }

export const describe: Command = (state, dispatch) => {
  const row = current(state)
  if (!row) return true
  const { node, pos } = row
  const tr = state.tr
  const at = pos + 1 + node.firstChild!.nodeSize
  const desc = node.children[1]
  if (state.selection.$from.parent.type === note) {
    if (!desc.textContent) tr.delete(at, at + desc.nodeSize)
    dispatch?.(cursor(tr, at - 1))
  } else {
    if (desc?.type !== note) tr.insert(at, note.create())
    dispatch?.(cursor(tr, at + 1 + (desc?.type === note ? desc.content.size : 0)))
  }
  return true
}

export const backspace =
  (focus: string | null, showTitle = true): Command =>
  (state, dispatch) => {
    const { $from, empty } = state.selection
    if (!empty || $from.parentOffset) return false
    if ($from.parent.type === note) return describe(state, dispatch)
    const row = current(state)
    if (!row || row.node.attrs.id === focus) return true
    const { pos, node } = row
    const prev = state.doc.resolve(pos).nodeBefore
    if (prev?.type !== item) {
      if ($from.depth > 2) return reposition('outdent', focus)(state, dispatch)
      if (showTitle && prev?.type === title) dispatch?.(cursor(state.tr, pos - 1))
      return true
    }
    if (node.childCount === 1 && !node.textContent) {
      const tr = state.tr.delete(pos, pos + node.nodeSize)
      dispatch?.(cursor(tr, pos - prev.nodeSize + prev.firstChild!.nodeSize))
      return true
    }
    if (
      prev.attrs.done !== node.attrs.done ||
      prev.attrs.folded ||
      hasChildren(prev) ||
      prev.children[1]?.type === note ||
      node.children[1]?.type === note
    ) {
      dispatch?.(cursor(state.tr, pos - prev.nodeSize + prev.firstChild!.nodeSize))
      return true
    }
    const merged = prev.firstChild!.content.append(node.firstChild!.content)
    const result = item.create({ ...prev.attrs, folded: node.attrs.folded }, [
      label.create(null, merged),
      ...node.children.slice(1),
    ])
    const tr = state.tr.replaceWith(pos - prev.nodeSize, pos + node.nodeSize, result)
    dispatch?.(cursor(tr, pos - 2))
    return true
  }

export const remove =
  (focus: string | null): Command =>
  (state, dispatch) => {
    const block = range(state)
    if (!block || block.content.firstChild?.attrs.id === focus) return true
    const { start, end } = block
    const tr = state.tr
    if (start === state.doc.firstChild!.nodeSize && end === state.doc.content.size)
      tr.replaceWith(start, end, entry())
    else tr.delete(start, end)
    const options = rows(tr.doc, focus)
    const dest = options.find((row) => row.pos >= start) ?? options.at(-1)!
    dispatch?.(cursor(tr, dest.pos + 2))
    return true
  }

export const duplicate =
  (focus: string | null): Command =>
  (state, dispatch) => {
    const block = range(state)
    if (block && block.content.firstChild?.attrs.id !== focus) {
      const content = Fragment.fromArray(block.content.content.map(freshCopy))
      dispatch?.(cursor(state.tr.insert(block.end, content), block.end + 2))
    }
    return true
  }

export const toggleTask: Command = (state, dispatch) => {
  const row = current(state)
  if (row) dispatch?.(state.tr.setNodeAttribute(row.pos, 'done', row.node.attrs.done === null ? false : null))
  return true
}

export function fold(state: EditorState, pos: number) {
  const node = state.doc.nodeAt(pos)!
  const tr = state.tr.setNodeAttribute(pos, 'folded', !node.attrs.folded).setMeta('koeda:fold', true)
  const firstChild =
    pos + 1 + node.firstChild!.nodeSize + (node.children[1]?.type === note ? node.child(1).nodeSize : 0)
  if (!node.attrs.folded && state.selection.to > firstChild && state.selection.from < pos + node.nodeSize)
    cursor(tr, pos + node.firstChild!.nodeSize)
  return tr
}

// Level changes preserve all positions and IDs. Build each affected parent
// once instead of applying a separate tree replacement per folding marker.
export function levels(state: EditorState, focus: string | null, depth: number) {
  const root = findItem(state.doc, focus)
  const tr = state.tr
  function rewrite(parent: Node, level: number): Node {
    let children: Node[] | undefined
    parent.forEach((child, _, i) => {
      if (child.type !== item || !hasChildren(child)) return
      const folded = depth > 0 && level >= depth
      let next = rewrite(child, level + 1)
      if (folded !== child.attrs.folded) {
        next = item.create({ ...child.attrs, folded }, next.content, child.marks)
      }
      if (next === child) return
      children ??= parent.children.slice()
      children[i] = next
    })
    return children ? parent.copy(Fragment.fromArray(children)) : parent
  }
  const parent = root?.node ?? state.doc
  const updated = rewrite(parent, 1)
  if (updated === parent) return tr
  closeHistory(tr)
  const from = root ? root.pos + 1 : 0
  tr.replaceWith(from, from + parent.content.size, updated.content)
  tr.setSelection(state.selection.getBookmark().resolve(tr.doc))
  tr.setMeta('koeda:fold', true)
  const start = root ? tr.doc.resolve(root.pos + 1).depth + 1 : 1
  for (const point of [tr.selection.$from, tr.selection.$to]) {
    for (let i = start; i < point.depth - 1; i++) {
      if (point.node(i).attrs.folded) return cursor(tr, point.before(i) + 2)
    }
  }
  return tr
}

// Whole-view replacement must include descendants hidden by folding, but never
// change the siblings of a focused branch. Preserve the focus ID for undo.
export function replaceView(
  state: EditorState,
  focus: string | null,
  nodes: readonly Node[] = [],
  showTitle = true
) {
  const root = findItem(state.doc, focus)
  const tr = state.tr
  if (!root) {
    const body = nodes.length ? nodes : [entry()]
    if (showTitle) tr.replaceWith(0, state.doc.content.size, [title.create(), ...body])
    else tr.replaceWith(state.doc.firstChild!.nodeSize, state.doc.content.size, body)
    return cursor(tr, tr.doc.firstChild!.nodeSize + tr.doc.child(1).firstChild!.nodeSize)
  }
  const first = nodes[0] ?? entry()
  const branch = item.create({ ...first.attrs, id: focus }, [...first.children, ...nodes.slice(1)])
  tr.replaceWith(root.pos, root.pos + root.node.nodeSize, branch)
  return cursor(tr, root.pos + branch.firstChild!.nodeSize)
}

// ProseMirror's default joinForward may merge a child/description into its parent.
export const deleteForward: Command = (state, dispatch) => {
  const { empty, $from } = state.selection
  if (!empty || $from.parentOffset < $from.parent.content.size) return false
  if ($from.parent.type !== label) return true
  const pos = $from.after(-1)
  const next = state.doc.resolve(pos).nodeAfter
  if (!next || next.type !== item) return true
  const parent = $from.node(-1)
  if (parent.childCount !== 1 || parent.attrs.done !== next.attrs.done) return true
  const first = label.create(null, $from.parent.content.append(next.firstChild!.content))
  const merged = item.create({ ...parent.attrs, folded: next.attrs.folded }, [
    first,
    ...next.children.slice(1),
  ])
  dispatch?.(cursor(state.tr.replaceWith($from.before(-1), pos + next.nodeSize, merged), $from.pos))
  return true
}

export function visibleLevel(doc: Node, focus: string | null) {
  const root = findItem(doc, focus)
  const { limit, expanded } = metrics(root?.node ?? doc)
  return limit && (limit <= expanded || limit > 3) ? -1 : limit
}
