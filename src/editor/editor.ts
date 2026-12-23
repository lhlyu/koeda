import { createLayoutCache } from './layout'
import { EditorState, TextSelection, type Command, type Selection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { history, redo, redoDepth, undo, undoDepth } from 'prosemirror-history'
import { baseKeymap, toggleMark } from 'prosemirror-commands'
import { keymap } from 'prosemirror-keymap'
import {
  entry,
  blank,
  findItem,
  isBlank,
  item,
  label,
  note,
  path,
  rows,
  schema,
  stats,
  title,
} from './schema'
import {
  adjacentText,
  backspace,
  current,
  cursor,
  describe,
  deleteForward,
  replaceView,
  visibleLevel,
  duplicate,
  enter,
  levels,
  range,
  remove,
  reposition,
  toggleTask,
  type Direction,
} from './commands'
import { largeOutline, wideList, metrics } from './metrics'
import { toggleBranch } from './folding'
import { importMarkdown, parseLines, serialize } from './files'
import type { Position, Snapshot } from '../storage/snapshot'
import { branchView, outlineDecorations, repair } from './outline'

const titlePreference = 'koeda:show-title'

function readTitlePreference() {
  try {
    return localStorage.getItem(titlePreference) !== 'false'
  } catch {
    return true
  }
}

interface Callbacks {
  change: (changed: boolean, contentChanged?: boolean) => void
  menu: (x: number, y: number) => void
  help: () => void
  error: (message: string) => void
}

export function createEditor(
  container: HTMLElement,
  scroller: HTMLElement,
  initial: Snapshot | undefined,
  callbacks: Callbacks
) {
  const layout = createLayoutCache()
  let focus: string | null = null
  let showTitle = readTitlePreference()
  function toggleTitle() {
    showTitle = !showTitle
    try {
      localStorage.setItem(titlePreference, String(showTitle))
    } catch {
      // Keep the setting for this page even if persistent storage is blocked.
    }
    const { state } = view
    const first = state.doc.firstChild!.nodeSize + 2
    if (!showTitle && state.selection.from < first) view.dispatch(cursor(state.tr, first))
    else callbacks.change(false)
    wholeSelection = undefined
  }
  const run = (command: Command) => {
    view.focus()
    return command(view.state, view.dispatch, view)
  }
  function zoom(id: string | null) {
    layout.clear(container)
    const prev = path(view.state.doc, focus)
    const pos = findItem(view.state.doc, id)?.pos
    focus = pos === undefined ? null : id
    const ancestor = prev.findIndex((n) => n.attrs.id === focus)
    const returnTo = focus && ancestor < 0 ? undefined : prev[ancestor + 1]
    const target =
      findItem(view.state.doc, returnTo?.attrs.id)?.pos ?? pos ?? view.state.doc.firstChild!.nodeSize
    view.dispatch(cursor(view.state.tr, target + 2))
    view.focus()
    if (!returnTo) scroller.scrollTop = 0
    else
      requestAnimationFrame(() => {
        if (view.isDestroyed) return
        const anchor = view.dom.querySelector('.current > .children > .label')
        anchor?.scrollIntoView({ block: 'nearest' })
      })
  }
  const zoomOut = () => {
    if (!focus) return false
    zoom(path(view.state.doc, focus).at(-2)?.attrs.id ?? null)
    return true
  }
  const toggle: Command = (state) => {
    const row = current(state)
    if (row && row.node.attrs.id !== focus && row.node.lastChild?.type === item) toggleBranch(view, row.pos)
    return true
  }
  const selectLevels = (level: number) => {
    const tr = levels(view.state, focus, level)
    if (tr.docChanged) {
      // A large expansion above the caret can move it thousands of rows.
      // Preserve its screen position only when it was visible before the change.
      const bounds = scroller.getBoundingClientRect()
      const before = view.coordsAtPos(view.state.selection.head)
      const visible = before.bottom > bounds.top && before.top < bounds.bottom
      if (level && !focus) layout.capture(view)
      view.dispatch(tr)
      if (visible) scroller.scrollTop += view.coordsAtPos(view.state.selection.head).top - before.top
    }
    view.focus()
    return true
  }
  const move =
    (dir: Direction): Command =>
    (s, d) =>
      reposition(dir, focus)(s, d)
  const navigate =
    (direction: 'up' | 'down'): Command =>
    (state, dispatch, view) => {
      if (!view || !state.selection.empty || !view.endOfTextblock(direction)) return false
      const next = adjacentText(state.selection.$from, direction, focus, showTitle)
      if (next !== null) dispatch?.(cursor(state.tr, next))
      return true
    }
  // Keep the exact boundaries for copying the entire focused subtree,
  // including the hidden descendants of a folded final row.
  let wholeSelection: Selection | undefined
  const replaceAll: Command = (state, dispatch) => {
    if (state.selection !== wholeSelection || state.selection.empty) return false
    dispatch?.(replaceView(state, focus, [], showTitle))
    return true
  }

  const shortcuts = keymap({
    Enter: (s, d) => replaceAll(s, d) || enter(focus)(s, d),
    'Shift-Enter': describe,
    Backspace: (s, d) => replaceAll(s, d) || backspace(focus, showTitle)(s, d),
    Delete: (s, d) => {
      if (replaceAll(s, d)) return true
      const { $from, empty } = s.selection
      if (empty && $from.parentOffset === $from.parent.content.size && current(s)?.node.attrs.id === focus)
        return true
      return deleteForward(s, d)
    },
    Tab: move('indent'),
    'Shift-Tab': move('outdent'),
    ArrowUp: navigate('up'),
    ArrowDown: navigate('down'),
    'Mod-Shift-ArrowUp': move('up'),
    'Mod-Shift-ArrowDown': move('down'),
    'Mod-d': (s, d) => duplicate(focus)(s, d),
    'Mod-Shift-Backspace': (s, d) => remove(focus)(s, d),
    'Mod-Shift-l': toggleTask,
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
    'Mod-b': toggleMark(schema.marks.bold),
    'Mod-i': toggleMark(schema.marks.italic),
    'Mod-u': toggleMark(schema.marks.underline),
    'Mod-.': toggle,
    'Mod-]': (state) => {
      zoom(current(state)?.node.attrs.id ?? null)
      return true
    },
    'Mod-[': () => {
      zoomOut()
      return true
    },
    Escape: zoomOut,
    'Mod-Alt-1': () => selectLevels(1),
    'Mod-Alt-2': () => selectLevels(2),
    'Mod-Alt-3': () => selectLevels(3),
    'Mod-Alt-0': () => selectLevels(0),
    'Mod-/': () => {
      callbacks.help()
      return true
    },
    'Mod-a': (state) => {
      const root = findItem(state.doc, focus)
      const start = root ? root.pos + 2 : showTitle ? 1 : state.doc.firstChild!.nodeSize + 2
      const last = rows(state.doc, focus).at(-1)!
      const desc = last.node.children[1]
      const end = last.pos + last.node.firstChild!.nodeSize + (desc?.type === note ? desc.nodeSize : 0)
      wholeSelection = TextSelection.create(state.doc, start, end)
      view.dispatch(state.tr.setSelection(wholeSelection))
      return true
    },
  })
  function makeState(data?: Snapshot) {
    const doc = data?.doc ?? blank()
    const root = findItem(doc, data?.focus ?? null)
    focus = root?.node.attrs.id ?? null
    const pos = data?.caret ?? -1
    const valid =
      Number.isInteger(pos) &&
      pos >= (showTitle ? 0 : doc.firstChild!.nodeSize + 2) &&
      pos <= doc.content.size &&
      doc.resolve(pos).parent.inlineContent &&
      (!root || (pos > root.pos && pos < root.pos + root.node.nodeSize))
    return EditorState.create({
      doc,
      selection: TextSelection.create(doc, valid ? pos : (root?.pos ?? doc.firstChild!.nodeSize) + 2),
      plugins: [history(), shortcuts, keymap(baseKeymap), repair],
    })
  }
  function clipboard(view: EditorView, event: ClipboardEvent) {
    const { selection, doc } = view.state
    if (selection.empty || !event.clipboardData) return false
    const block = range(view.state)
    let text = doc.textBetween(selection.from, selection.to, '\n')
    if (selection === wholeSelection) {
      const root = findItem(doc, focus)
      text = serialize(root ? [root.node] : showTitle ? doc.children : doc.children.slice(1))
    } else if (
      block &&
      selection.from === block.start + 2 &&
      !selection.$from.sameParent(selection.$to) &&
      selection.$to.parentOffset === selection.$to.parent.content.size &&
      selection.$to.after(-1) === block.end
    ) {
      text = serialize(block.content.content)
    }
    event.clipboardData.setData('text/plain', text)
    event.preventDefault()
    if (event.type === 'cut' && !replaceAll(view.state, view.dispatch)) {
      view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
    }
    return true
  }

  const view: EditorView = new EditorView(container, {
    state: makeState(initial),
    attributes: (state) => ({
      'data-large': String(metrics(state.doc).count >= largeOutline),
      'data-wide': String(state.doc.childCount > wideList),
      'aria-label': '大纲编辑器',
      role: 'textbox',
      'aria-multiline': 'true',
      spellcheck: 'false',
    }),
    scrollThreshold: { top: 8, bottom: 8, left: 0, right: 0 },
    scrollMargin: { top: 18, bottom: 18, left: 0, right: 0 },
    nodeViews: {
      item: (node, view, pos) => branchView(node, view, pos, zoom, callbacks.menu, scroller, layout),
    },
    decorations: (state) => outlineDecorations(state, focus),
    dispatchTransaction(tr) {
      let state = view.state.apply(tr)
      // Undo and native selection commands can still target the hidden heading.
      const first = state.doc.firstChild!.nodeSize + 2
      if (!showTitle && state.selection.from < first) {
        const { anchor, head } = state.selection
        state = state.apply(
          state.tr.setSelection(
            TextSelection.create(state.doc, Math.max(first, anchor), Math.max(first, head))
          )
        )
      }
      if (state.selection !== wholeSelection) wholeSelection = undefined
      if (focus) {
        const root = findItem(state.doc, focus)
        if (!root || state.selection.from <= root.pos || state.selection.to >= root.pos + root.node.nodeSize)
          focus = null
      }
      const changed = tr.docChanged || tr.selectionSet
      view.updateState(state)
      callbacks.change(changed, tr.docChanged)
    },
    handleClick(_, __, e) {
      const a = (e.target as HTMLElement).closest('a')
      if (a?.getAttribute('href') && (e.metaKey || e.ctrlKey)) {
        window.open(a.href, '_blank', 'noopener,noreferrer')
        return true
      }
      return false
    },
    handleTextInput(view, _from, _to, text) {
      if (view.state.selection !== wholeSelection) return false
      view.dispatch(replaceView(view.state, focus, [entry(text)], showTitle))
      return true
    },
    handleDOMEvents: {
      copy: clipboard,
      cut: clipboard,
      paste(view, event) {
        const text = event.clipboardData?.getData('text/plain')
        if (!text) return false
        event.preventDefault()
        const { state } = view
        const whole = state.selection === wholeSelection && !state.selection.empty
        const withTitle = showTitle && !focus && (whole || isBlank(state.doc)) && /^#\s/.test(text)
        try {
          if (withTitle) {
            const doc = importMarkdown(text)
            const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content)
            view.dispatch(cursor(tr, doc.firstChild!.nodeSize + 2))
            return true
          }
          if (whole) {
            const nodes = parseLines(text)
            if (nodes.length) view.dispatch(replaceView(state, focus, nodes, showTitle))
            return true
          }
          const tr = state.tr.deleteSelection()
          const { $from } = tr.selection
          if (
            $from.parent.type === note ||
            ($from.parent.type === title && !text.includes('\n')) ||
            (!text.includes('\n') && !/^([-*+] |#{1,6} |\d+\. )/.test(text))
          ) {
            view.dispatch(tr.insertText(text).scrollIntoView())
            return true
          }
          const nodes = parseLines(text)
          if (!nodes.length) return true
          let pos = $from.depth < 2 ? tr.doc.firstChild!.nodeSize : $from.after(-1)
          if (
            $from.parent.type === label &&
            $from.node(-1).attrs.id !== focus &&
            !$from.parent.textContent &&
            $from.node(-1).childCount === 1
          ) {
            pos = $from.before(-1)
            tr.replaceWith(pos, $from.after(-1), nodes)
          } else {
            if ($from.depth >= 2 && $from.node(-1).attrs.id === focus) pos--
            tr.insert(pos, nodes)
          }
          view.dispatch(cursor(tr, pos + nodes[0].firstChild!.nodeSize))
        } catch {
          callbacks.error('无法解析粘贴内容，请检查缩进层级')
        }
        return true
      },
    },
  })

  function position(): Position {
    return {
      caret: view.state.selection.head,
      focus,
      scroll: scroller.scrollTop,
    }
  }
  function snapshot(): Snapshot {
    return { ...position(), doc: view.state.doc }
  }
  function info() {
    const { doc, selection } = view.state
    const row = selection.empty ? current(view.state) : null
    const active = row && row.node.attrs.id !== focus ? (view.nodeDOM(row.pos) as HTMLElement | null) : null
    const markNames = Object.keys(schema.marks).filter((name) =>
      doc.rangeHasMark(selection.from, selection.to, schema.marks[name])
    )
    return {
      ...stats(doc),
      branchId: row?.node.lastChild?.type === item ? row.node.attrs.id : null,
      controls: active?.querySelector(':scope > .controls'),
      empty: isBlank(doc),
      level: visibleLevel(doc, focus),
      focus,
      chain: path(doc, focus),
      undo: undoDepth(view.state) > 0,
      redo: redoDepth(view.state) > 0,
      showTitle,
      title: doc.firstChild!.textContent,
      markNames,
      selected: !selection.empty && selection.$from.parent.type !== title,
    }
  }
  return {
    view,
    resetLayout: () => layout.clear(container),
    scroller,
    zoom,
    snapshot,
    position,
    info,
    selectLevels,
    toggleTitle,
    run,
    move: (dir: Direction) => run(move(dir)),
    remove: () => run(remove(focus)),
    duplicate: () => run(duplicate(focus)),
    replace(data?: Snapshot, edited = true) {
      layout.clear(container)
      const state = makeState(data)
      wholeSelection = undefined
      view.updateState(state)
      view.focus()
      scroller.scrollTop = data?.scroll ?? 0
      callbacks.change(edited, edited)
    },
  }
}
export type Editor = ReturnType<typeof createEditor>
