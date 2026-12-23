import type { Node, Mark } from 'prosemirror-model'
import { entry, inline, item, label, note, schema, title, uid } from './schema'

export interface Snapshot {
  version: 1
  doc: ReturnType<Node['toJSON']>
  focus: string | null
  caret: number
  scroll: number
}

export function readBackup(value: Snapshot) {
  if (value?.version !== 1) throw Error('不支持的备份版本')
  const doc = schema.nodeFromJSON(value.doc)
  if (
    !Number.isFinite(value.scroll) ||
    !Number.isInteger(value.caret) ||
    (value.focus !== null && typeof value.focus !== 'string')
  )
    throw Error('备份位置有误')
  if (doc.type !== schema.topNodeType) throw Error('文档格式有误')
  doc.check()
  const ids = new Set<string>()
  doc.descendants((n) => {
    if (n.type !== item) return
    if (!n.attrs.id || ids.has(n.attrs.id)) throw Error('节点标识有误')
    ids.add(n.attrs.id)
  })
  return doc
}

function escapeText(text: string) {
  // A literal [x], link or emphasis marker must not turn into formatting after export.
  return text.replace(/[\\*\[\]]|[~=](?=[~=])/g, '\\$&')
}

const wraps: Record<string, string> = { bold: '**', italic: '*', strike: '~~', highlight: '==' }
function formatted(node: Node) {
  return node.children
    .map((child) =>
      child.marks.reduce((str, mark) => {
        const tag = wraps[mark.type.name]
        if (tag) return tag + str + tag
        if (mark.type.name === 'link')
          return (
            '[' +
            str +
            '](' +
            mark.attrs.href.replace(/[()]/g, (c: string) => (c === '(' ? '%28' : '%29')) +
            ')'
          )
        return str
      }, escapeText(child.text!))
    )
    .join('')
}

export function serialize(nodes: readonly Node[], indent = ''): string {
  const lines: string[] = []
  for (const node of nodes) {
    if (node.type === title) {
      if (node.textContent) lines.push('# ' + node.textContent, '')
      continue
    }
    if (node.type !== item) continue
    const prefix = node.attrs.done === null ? '' : node.attrs.done ? '[x] ' : '[ ] '
    lines.push(indent + '- ' + prefix + formatted(node.firstChild!))
    const desc = node.children[1]
    if (desc?.type === note) {
      for (const line of formatted(desc).split('\n')) lines.push(indent + '  > ' + line)
    }
    if (node.lastChild?.type === item) lines.push(serialize(node.children.slice(1), indent + '  '))
  }
  return lines.join('\n')
}

function parseInline(s: string, marks: Mark[] = []): Node[] {
  const nodes: Node[] = []
  const pattern =
    /\\([\\*\[\]~=])|(\*\*\*|\*\*|~~|==|\*)((?:\\.|[^\\\n])+?)\2|\[((?:\\.|[^\\\]\n])+)\]\((https?:\/\/[^\s)]+)\)/g
  let offset = 0
  for (const match of s.matchAll(pattern)) {
    if (match.index > offset) nodes.push(schema.text(s.slice(offset, match.index), marks))
    if (match[1]) nodes.push(schema.text(match[1], marks))
    else {
      const token = match[2]
      const additions =
        token === '***'
          ? [schema.mark('bold'), schema.mark('italic')]
          : token
            ? [schema.mark(Object.keys(wraps).find((key) => wraps[key] === token)!)]
            : [schema.mark('link', { href: match[5] })]
      const body = match[3] ?? match[4]
      const combined = additions.reduce((set, mark) => mark.addToSet(set), marks as readonly Mark[])
      if (marks.length >= 5) nodes.push(schema.text(body, combined))
      else nodes.push(...parseInline(body, [...combined]))
    }
    offset = match.index + match[0].length
  }
  if (offset < s.length) nodes.push(schema.text(s.slice(offset), marks))
  return nodes
}

interface Branch {
  text: string
  done: boolean | null
  notes: string[]
  children: Branch[]
}
export function parseLines(value: string) {
  const roots: Branch[] = []
  const stack: { weight: number; branch: Branch }[] = []

  for (const line of value.replace(/\r\n?/g, '\n').split('\n')) {
    const content = line.trimStart()
    if (!content) continue
    const last = stack.at(-1)
    if (last && /^>\s/.test(content)) {
      last.branch.notes.push(content.slice(2))
      continue
    }
    let text = content
    let weight = line.slice(0, line.length - content.length).replaceAll('\t', '  ').length
    const heading = /^(#{1,6})\s+/.exec(text)
    if (heading) {
      weight = heading[1].length - 10
      text = text.slice(heading[0].length)
    } else text = text.replace(/^([-+*]|\d+[.)])\s/, '')
    const task = /^\[([ xX])\]\s+/.exec(text)
    if (task) text = text.slice(task[0].length)
    while (stack.length && stack.at(-1)!.weight >= weight) stack.pop()
    if (stack.length >= 256) throw Error('大纲层级过深')
    const branch: Branch = { text, done: task ? task[1] !== ' ' : null, notes: [], children: [] }
    ;(stack.at(-1)?.branch.children ?? roots).push(branch)
    stack.push({ weight, branch })
  }
  function build(b: Branch): Node {
    const parts = [label.create(null, parseInline(b.text))]
    if (b.notes.length) parts.push(note.create(null, parseInline(b.notes.join('\n'))))
    return item.create({ id: uid(), done: b.done }, [...parts, ...b.children.map(build)])
  }
  return roots.map(build)
}

export function importMarkdown(text: string) {
  if (!text.trim()) throw Error('文件为空')
  const header = /^\uFEFF?#[ \t]+([^\r\n]*)(?:\r\n?|\n)?/.exec(text)
  const nodes = parseLines(text.slice(header?.[0].length ?? 0).replace(/^\uFEFF/, ''))
  return schema.node('doc', null, [
    title.create(null, inline(header?.[1]?.trim() ?? '')),
    ...(nodes.length ? nodes : [entry()]),
  ])
}

export function download(doc: Node) {
  const name = doc.firstChild!.textContent.trim() || doc.child(1).firstChild!.textContent.trim() || 'koeda'
  const blob = new Blob([serialize(doc.children)], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 80) + '.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
