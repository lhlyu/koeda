import { uid } from '../id'
import { Fragment, Schema, type Node } from 'prosemirror-model'

export const schema = new Schema({
  nodes: {
    doc: { content: 'title item+' },
    title: { content: 'text*', marks: '', toDOM: () => ['h1', 0] },
    item: {
      content: 'label note? item*',
      attrs: {
        id: { default: '', validate: 'string' },
        folded: { default: false, validate: 'boolean' },
        done: { default: null, validate: 'boolean|null' },
      },
      defining: true,
      toDOM: () => ['section', 0],
    },
    label: { content: 'text*', toDOM: () => ['div', { class: 'label' }, 0] },
    note: { content: 'text*', whitespace: 'pre', toDOM: () => ['div', { class: 'note' }, 0] },
    text: { inline: true },
  },
  marks: {
    bold: { toDOM: () => ['strong', 0] },
    italic: { toDOM: () => ['em', 0] },
    underline: { toDOM: () => ['u', 0] },
    strike: { toDOM: () => ['s', 0] },
    highlight: { toDOM: () => ['mark', 0] },
    color: { toDOM: () => ['span', { class: 'accent' }, 0] },
    link: {
      attrs: { href: { validate: 'string' } },
      inclusive: false,
      toDOM: (mark) => [
        'a',
        { href: safeLink(mark.attrs.href), target: '_blank', rel: 'noopener noreferrer' },
        0,
      ],
    },
  },
})

export function safeLink(value: string) {
  return /^https?:\/\/[^\s]+$/i.test(value) ? value : ''
}

export const { item, title, label, note } = schema.nodes
export { uid }
export const inline = (value: string) => (value ? schema.text(value) : null)
export const entry = (text = '') => item.create({ id: uid() }, label.create(null, inline(text)))
export const blank = () => schema.node('doc', null, [title.create(), entry()])
export const hasChildren = (node: Node) => node.lastChild?.type === item

export function freshCopy(node: Node): Node {
  if (node.type !== item) return node
  return item.create({ ...node.attrs, id: uid() }, node.children.map(freshCopy))
}

export function findItem(doc: Node, id: string | null) {
  if (!id) return null
  let found: { pos: number; node: Node } | null = null
  doc.descendants((node, pos) => {
    if (found || node.type !== item) return false
    if (node.attrs.id === id) found = { pos, node }
  })
  return found as { pos: number; node: Node } | null
}

export function path(doc: Node, id: string | null) {
  const match = findItem(doc, id)
  if (!match) return []
  const point = doc.resolve(match.pos + 1)
  return Array.from({ length: point.depth }, (_, i) => point.node(i + 1))
}

export function rows(doc: Node, focus: string | null) {
  const root = findItem(doc, focus)
  const visible: { pos: number; node: Node }[] = []
  function walk(node: Node, start: number) {
    node.forEach((child, offset) => {
      const pos = start + offset
      if (child.type === item) {
        visible.push({ node: child, pos })
        if (!child.attrs.folded) walk(child, pos + 1)
      }
    })
  }
  if (root) visible.push(root)
  walk(root?.node ?? doc, root ? root.pos + 1 : 0)
  return visible
}

export function stats(doc: Node) {
  let count = 0,
    chars = 0
  doc.descendants((node) => {
    if (node.type === item) count++
    if (node.isText) chars += Array.from(node.text!.replace(/\s/g, '')).length
  })
  return { count, chars }
}

export function isBlank(doc: Node) {
  return (
    doc.childCount === 2 &&
    !doc.textContent &&
    !hasChildren(doc.lastChild!) &&
    doc.lastChild!.childCount === 1 &&
    doc.lastChild!.attrs.done === null
  )
}

export { Fragment }
