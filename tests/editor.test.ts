import { describe as suite, expect, test } from 'bun:test'
import { EditorState, TextSelection, type Command } from 'prosemirror-state'
import { history, undo, redo } from 'prosemirror-history'
import {
  backspace,
  cursor,
  describe,
  deleteForward,
  replaceView,
  visibleLevel,
  duplicate,
  enter,
  fold,
  levels,
  remove,
  reposition,
  toggleTask,
} from '../src/editor/commands'
import { blank, findItem, isBlank, note, rows, stats } from '../src/editor/schema'
import { importMarkdown, readBackup, serialize } from '../src/editor/files'
import { outlineDecorations, repair } from '../src/editor/outline'

function fixture(text = '') {
  const doc = text ? importMarkdown(text) : blank()
  let state = EditorState.create({
    doc,
    plugins: [history(), repair],
    selection: TextSelection.create(doc, doc.firstChild!.nodeSize + 2),
  })
  const run = (cmd: Command) => {
    cmd(state, (tr) => {
      state = state.apply(tr)
    })
    state.doc.check()
  }
  return {
    get s() {
      return state
    },
    get doc() {
      return state.doc
    },
    get md() {
      return serialize(state.doc.children)
    },
    at(i: number, offset = 0) {
      state = state.apply(cursor(state.tr, rows(state.doc, null)[i].pos + 2 + offset))
    },
    type(str: string) {
      state = state.apply(state.tr.insertText(str))
    },
    run,
  }
}

suite('outline', () => {
  test('split at cursor, merge and keep caret', () => {
    const e = fixture('甲乙')
    e.at(0, 1)
    e.run(enter(null))
    expect(e.md).toBe('- 甲\n- 乙')
    e.run(backspace(null))
    expect(e.md).toBe('- 甲乙')
    e.type('中')
    expect(e.md).toBe('- 甲中乙')
  })
  test('typing at beginning inserts a preceding empty row', () => {
    const e = fixture('abc')
    e.run(enter(null))
    e.type('123')
    expect(e.md).toBe('- \n- 123abc')
  })
  test('indent, outdent and undo with a whole subtree', () => {
    const e = fixture('a\nb\n  c')
    e.at(1)
    e.run(reposition('indent', null))
    expect(e.md).toBe('- a\n  - b\n    - c')
    e.run(undo)
    expect(e.md).toBe('- a\n- b\n  - c')
    e.run(redo)
    e.run(reposition('outdent', null))
    expect(e.md).toBe('- a\n- b\n  - c')
  })
  test('reorder and duplicate a parent with unique ids', () => {
    const e = fixture('a\n  x\nb')
    e.run(reposition('down', null))
    e.run(duplicate(null))
    expect(e.md).toBe('- b\n- a\n  - x\n- a\n  - x')
    expect(new Set(rows(e.doc, null).map((r) => r.node.attrs.id)).size).toBe(5)
  })
  test('cannot indent the first node or move out of focus', () => {
    const e = fixture('a\n  b')
    const id = e.doc.child(1).attrs.id
    e.run(reposition('indent', null))
    e.at(1)
    e.run(reposition('outdent', id))
    expect(e.md).toBe('- a\n  - b')
  })
  test('focus enter creates a child, even on a leaf', () => {
    const e = fixture('a')
    e.at(0, 1)
    e.run(enter(e.doc.child(1).attrs.id))
    e.type('b')
    expect(e.md).toBe('- a\n  - b')
  })
  test('empty child promotes on Enter', () => {
    const e = fixture('a')
    e.at(0, 1)
    e.run(enter(null))
    e.run(reposition('indent', null))
    e.run(enter(null))
    expect(e.md).toBe('- a\n- ')
  })
  test('multiline description and task retain children', () => {
    const e = fixture('a\n  b')
    e.run(describe)
    expect(e.s.selection.$from.parent.type).toBe(note)
    e.type('one')
    e.run(enter(null))
    e.type('two')
    e.run(describe)
    e.run(toggleTask)
    expect(e.md).toBe('- [ ] a\n  > one\n  > two\n  - b')
  })
  test('deleting final branch keeps a writable document', () => {
    const e = fixture('a\n  child')
    e.run(remove(null))
    expect(isBlank(e.doc)).toBeTrue()
    e.type('text')
    expect(e.md).toBe('- text')
  })
  test('fold retains hidden text, resets caret and allows zoom', () => {
    const e = fixture('a\n  b\n    c\nd')
    const id = e.doc.child(1).attrs.id
    e.at(2)
    const s = e.s.apply(fold(e.s, findItem(e.doc, id)!.pos))
    expect(s.selection.$from.parent.textContent).toBe('a')
    expect(rows(s.doc, null)).toHaveLength(2)
    expect(rows(s.doc, id)).toHaveLength(3)
    expect(stats(s.doc)).toEqual({ count: 4, chars: 4 })
    const all = levels(s, null, 0).doc
    expect(all.eq(e.doc)).toBeTrue()
    expect(rows(levels(e.s, null, 2).doc, null)).toHaveLength(3)
  })
})

suite('local files', () => {
  test('headings, nested Markdown, checkbox and description round trip', () => {
    const e = fixture('# Title\n\n## A\n- [x] **one**\n  > why\n  - two\n## B')
    expect(e.md).toBe('# Title\n\n- A\n  - [x] **one**\n    > why\n    - two\n- B')
    expect(fixture(e.md).md).toBe(e.md)
  })
  test('Markdown export includes folded subtrees', () => {
    const e = fixture('# 计划\n\n- 出发\n  - [x] **订票**\n    > 周三')
    expect(serialize(fold(e.s, e.doc.firstChild!.nodeSize).doc.children)).toBe(e.md)
  })
  test('local snapshot keeps folded and rich content', () => {
    const e = fixture('a\n  - *b*')
    const doc = fold(e.s, 2).doc
    const snapshot = { version: 1 as const, doc: doc.toJSON(), caret: 4, scroll: 0, focus: null }
    expect(readBackup(snapshot).eq(doc)).toBeTrue()
    snapshot.doc.content[1].attrs.id = ''
    expect(() => readBackup(snapshot)).toThrow()
  })
  test('invalid or empty file rejected', () => {
    expect(() => importMarkdown(' ')).toThrow()
    expect(() => readBackup(JSON.parse('{"version":1,"doc":{"type":"title"}}'))).toThrow()
  })
  test('long outlines preserve structure and text', () => {
    const lines = Array.from({ length: 2000 }, (_, i) => '- section ' + i + '\n  - example').join('\n')
    const doc = importMarkdown(lines)
    expect(stats(doc).count).toBe(4000)
    expect(serialize(doc.children)).toBe(lines)
  })
})

suite('editing regressions', () => {
  test('forward delete does not promote hidden children or descriptions', () => {
    for (const text of ['a\n  b\nc', 'a\n  > note\nb', 'a\n- [x] b']) {
      const e = fixture(text)
      e.at(0, 1)
      const before = e.md
      e.run(deleteForward)
      expect(e.md).toBe(before)
    }
  })
  test('forward delete joins simple siblings, retaining the next subtree', () => {
    const e = fixture('abc\nxyz\n  child')
    e.at(0, 3)
    e.run(deleteForward)
    e.type('!')
    expect(e.md).toBe('- abc!xyz\n  - child')
  })
  test('replacing the full view includes the last folded branch and supports undo', () => {
    const e = fixture('a\nb\n  c')
    const s = e.s.apply(fold(e.s, rows(e.doc, null)[1].pos))
    const cleared = s.apply(replaceView(s, null))
    expect(isBlank(cleared.doc)).toBeTrue()
    undo(cleared, (tr) => expect(cleared.apply(tr).doc.eq(s.doc)).toBeTrue())
  })
  test('replacing a zoomed branch cannot affect its siblings', () => {
    const e = fixture('a\nb\n  c\nd')
    const id = e.doc.child(2).attrs.id
    const tr = replaceView(e.s, id, importMarkdown('X\nY').children.slice(1))
    expect(serialize(tr.doc.children)).toBe('- a\n- X\n  - Y\n- d')
    expect(findItem(tr.doc, id)?.node.firstChild?.textContent).toBe('X')
  })
  test('level indicator follows manual folding, zoom and keyboard actions', () => {
    const e = fixture('a\n  b\n    c\nd\n  e')
    expect(visibleLevel(e.doc, null)).toBe(0)
    const folded = e.s.apply(fold(e.s, 2))
    expect(visibleLevel(folded.doc, null)).toBe(-1)
    expect(visibleLevel(folded.doc, folded.doc.child(1).attrs.id)).toBe(0)
    expect(visibleLevel(levels(folded, null, 2).doc, null)).toBe(2)
    expect(visibleLevel(levels(folded, null, 1).doc, null)).toBe(1)
  })
  test('empty headings never consume the next line', () => {
    expect(fixture('#  \r\n\r\n- Line 1\r\n- Line 2').md).toBe('- Line 1\n- Line 2')
  })
  test('literal Markdown punctuation survives file round trip', () => {
    const e = fixture()
    const text = '[x] **重点** [链接](https://example.com) ==test== \\file'
    e.type(text)
    const restored = importMarkdown(e.md)
    expect(restored.child(1).attrs.done).toBeNull()
    expect(restored.textContent).toBe(text)
    expect(restored.child(1).firstChild?.firstChild?.marks).toHaveLength(0)
  })
  test('nested marks retain text and links on import', () => {
    const e = fixture('- [**链接**](https://example.com)\n- ***foo***')
    expect(e.doc.textContent).toBe('链接foo')
    expect(e.doc.child(1).child(0).child(0).marks).toHaveLength(2)
    expect(e.doc.child(2).child(0).child(0).marks).toHaveLength(2)
    expect(fixture(e.md).md).toBe(e.md)
  })
})

test('folding preserves a caret in the visible parent label or description', () => {
  const e = fixture('parent\n  > detail\n  - child')
  e.at(0, 2)
  expect(fold(e.s, 2).selection.from).toBe(e.s.selection.from)
  e.run(describe)
  expect(fold(e.s, 2).selection.from).toBe(e.s.selection.from)
})

test('the focus marker follows the caret without marking the parent or the text', () => {
  const e = fixture('parent\n  child\nother')
  for (const index of [1, 2, 0]) {
    e.at(index)
    const { pos, node } = rows(e.doc, null)[index]
    const markers = outlineDecorations(e.s, null).find()
    expect(markers.map(({ from, to }) => [from, to])).toEqual([[pos, pos + node.nodeSize]])
  }
  const selection = e.s.apply(cursor(e.s.tr, 4, 6))
  expect(outlineDecorations(selection, null).find()).toHaveLength(0)
})

test('body-only selection preserves hidden title across replacement, undo and export', () => {
  const e = fixture('# 标题\n\n- 正文\n  - 子项')
  const cleared = e.s.apply(replaceView(e.s, null, [], false))
  expect(cleared.doc.firstChild?.textContent).toBe('标题')
  expect(cleared.selection.from).toBe(cleared.doc.firstChild!.nodeSize + 2)
  const inserted = cleared.apply(
    replaceView(cleared, null, importMarkdown('- 下一条').children.slice(1), false)
  )
  expect(serialize(inserted.doc.children)).toBe('# 标题\n\n- 下一条')
  undo(cleared, (tr) => expect(cleared.apply(tr).doc.eq(e.doc)).toBeTrue())
})

test('backspace at the first visible row never enters a hidden heading', () => {
  const e = fixture('# 标题\n\n- 正文')
  const start = e.s.selection.from
  e.run(backspace(null, false))
  expect(e.s.selection.from).toBe(start)
  e.type('新')
  expect(e.md).toBe('# 标题\n\n- 新正文')
})
