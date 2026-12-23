import { expect, test } from 'bun:test'
import { EditorState, TextSelection } from 'prosemirror-state'
import { history, undo, redo } from 'prosemirror-history'
import { adjacentText, cursor, fold, levels, move, range, visibleLevel } from '../src/editor/commands'
import { importMarkdown, serialize } from '../src/editor/files'
import { stats, entry, rows, note, item } from '../src/editor/schema'
import { repair } from '../src/editor/outline'
import { metrics, layoutBucket } from '../src/editor/metrics'

function start(text: string) {
  const doc = importMarkdown(text)
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, doc.firstChild!.nodeSize + 2),
    plugins: [history(), repair],
  })
}

test('10,000 nodes: editing a leaf reuses untouched branch summaries and counts Unicode correctly', () => {
  const s = start(Array.from({ length: 10000 }, (_, i) => (i % 100 ? '  - 字' : '- 字')).join('\n'))
  expect(stats(s.doc)).toEqual({ count: 10000, chars: 10000 })
  const untouched = metrics(s.doc.child(100))
  const before = metrics(s.doc.child(1))
  const next = s.apply(cursor(s.tr, rows(s.doc, null)[1].pos + 2).insertText(' 字😀 '))
  expect(stats(next.doc)).toEqual({ count: 10000, chars: 10002 })
  expect(metrics(next.doc.child(100))).toBe(untouched)
  expect(metrics(next.doc.child(1))).not.toBe(before)
  expect(metrics(next.doc.child(1)).lines).toBe(100)
  const hidden = next.apply(fold(next, 2))
  expect(metrics(hidden.doc).lines).toBe(9902)
  expect(stats(hidden.doc)).toEqual(stats(next.doc))
})

test('bulk folding has one step, preserves IDs, supports undo/redo and moves a hidden cursor to its parent', () => {
  const s = start(Array.from({ length: 2500 }, (_, i) => '- A' + i + '\n  - B\n    - C\n    - D').join('\n'))
  const at = rows(s.doc, null)[9999]
  const editing = s.apply(cursor(s.tr, at.pos + 2))
  const tr = levels(editing, null, 1)
  expect(tr.steps).toHaveLength(1)
  const folded = editing.apply(tr)
  expect(rows(folded.doc, null)).toHaveLength(2500)
  expect(visibleLevel(folded.doc, null)).toBe(1)
  expect(folded.selection.$from.parent.textContent).toBe('A2499')
  expect(levels(folded, null, 1).steps).toHaveLength(0)
  expect(levels(folded, null, 0).doc.eq(s.doc)).toBeTrue()
  let state = folded
  expect(
    undo(state, (tr) => {
      state = state.apply(tr)
    })
  ).toBeTrue()
  expect(state.doc.eq(s.doc)).toBeTrue()
  expect(state.selection.from).toBe(at.pos + 2)
  expect(
    redo(state, (tr) => {
      state = state.apply(tr)
    })
  ).toBeTrue()
  expect(state.doc.eq(folded.doc)).toBeTrue()
})

test('a moved subtree retains its files, fold state and description', () => {
  const text = Array.from({ length: 1000 }, (_, i) =>
    i === 0 ? '- A\n  > note' : '  - [x] **item ' + i + '**'
  ).join('\n')
  const s = start(text + '\n- B')
  const folded = s.apply(fold(s, 2))
  const tr = move(folded, range(folded, 2)!, folded.doc.content.size)
  const moved = folded.apply(tr!)
  expect(moved.doc.child(2)).toBe(folded.doc.child(1))
  expect(serialize(moved.doc.children)).toBe('- B\n' + text)
  expect(moved.doc.child(2).attrs.folded).toBeTrue()
  expect(metrics(moved.doc.child(2)).count).toBe(999)
  expect(stats(moved.doc)).toEqual(stats(s.doc))
  expect(move(moved, range(moved, rows(moved.doc, null)[1].pos)!, 12)).toBeNull()
})

test('visible-neighbor navigation respects descriptions, folding, zoom, and hidden titles', () => {
  const initial = start('# T\n- a\n  > an\n  - b\n    > bn\n    - c\n  - d\n- e\n  - f\n    > fn')
  for (const mask of [0, 1, 2, 3, 4, 7]) {
    let s = initial
    const all = rows(s.doc, null)
    for (const [i, index] of [0, 1, 4].entries()) {
      if ((1 << i) & mask) s = s.apply(fold(s, all[index].pos))
    }
    for (const focus of [null, all[0].node.attrs.id, all[1].node.attrs.id, all[4].node.attrs.id]) {
      for (const show of [false, true]) {
        const positions: number[] = !focus && show ? [1] : []
        for (const { pos, node } of rows(s.doc, focus)) {
          positions.push(pos + 2)
          if (node.children[1]?.type === note) positions.push(pos + node.firstChild!.nodeSize + 2)
        }
        positions.forEach((pos, i) => {
          const point = s.doc.resolve(pos)
          expect(adjacentText(point, 'up', focus, show)).toBe(positions[i - 1] ?? null)
          expect(adjacentText(point, 'down', focus, show)).toBe(positions[i + 1] ?? null)
        })
      }
    }
  }
})

test('repair still handles duplicate IDs, missing IDs and invalid folds on structural edits', () => {
  const s = start('a\nb')
  const tr = s.tr.insert(2, [s.doc.child(1), item.create({ folded: true }, entry().firstChild)])
  const next = s.apply(tr)
  const ids = rows(next.doc, null).map((r) => r.node.attrs.id)
  expect(ids.every(Boolean)).toBeTrue()
  expect(new Set(ids).size).toBe(ids.length)
  expect(next.doc.child(2).attrs.folded).toBeFalse()
  expect(metrics(start('a\n  > detail').doc).width).toBe(Infinity)
})

test('dragging a child uses the grabbed row, even when the caret is on the parent', () => {
  const state = start('group\n  a\n  b\n  c')
  const [, a, , c] = rows(state.doc, null)
  const block = range(state, c.pos)!
  expect(block.start).toBe(c.pos)
  expect(serialize(move(state, block, a.pos)!.doc.children)).toBe('- group\n  - c\n  - a\n  - b')
})

test('only a selected sibling handle moves the full selection', () => {
  const s = start('a\n  child\nb\nc')
  const [a, child, b, c] = rows(s.doc, null)
  const selected = s.apply(cursor(s.tr, a.pos + 2, b.pos + 3))
  expect(range(selected, b.pos)!.content.childCount).toBe(2)
  expect(range(selected, child.pos)!.start).toBe(child.pos)
  expect(range(selected, c.pos)!.content.childCount).toBe(1)
})

test('a quick drag after pasting can be undone without removing the pasted outline', () => {
  const s = start('a')
  const pasted = s.apply(s.tr.insert(s.doc.content.size, [entry('b'), entry('c')]))
  const [, b, c] = rows(pasted.doc, null)
  const moved = pasted.apply(move(pasted, range(pasted, c.pos)!, b.pos)!)
  expect(undo(moved, (tr) => expect(moved.apply(tr).doc.eq(pasted.doc)).toBeTrue())).toBeTrue()
})

test('layout placeholders skip wrapped and annotated content', () => {
  const short = importMarkdown('a' + '\n  - b'.repeat(10)).child(1)
  expect(layoutBucket(short)).toBe(12)
  expect(metrics(short).lines).toBe(11)
  expect(layoutBucket(entry('长文'.repeat(100)))).toBe(0)
  expect(layoutBucket(importMarkdown('标题\n  > 备注').child(1))).toBe(0)
})

test('bulk levels affect only the focused subtree, including a folded focus root', () => {
  const s = start('A\n  B\n    C\nD\n  E')
  const hidden = s.apply(fold(s, 2))
  const focus = hidden.doc.child(1).attrs.id
  const next = hidden.apply(levels(hidden, focus, 1))
  expect(rows(next.doc, focus).map((r) => r.node.firstChild!.textContent)).toEqual(['A', 'B'])
  expect(next.doc.child(1).attrs.folded).toBeTrue()
  expect(next.doc.child(2)).toBe(s.doc.child(2))
  expect(levels(next, focus, 0).doc.eq(hidden.doc)).toBeTrue()
})
