import type { Node } from 'prosemirror-model'
import { item, schema } from '../editor/schema'

export interface Position {
  focus: string | null
  caret: number
  scroll: number
}

// ProseMirror nodes are immutable. Keep the original tree for in-memory undo
// and convert to the versioned format only at the storage boundary.
export interface Snapshot extends Position {
  doc: Node
}

export interface StoredSnapshot extends Position {
  version: 1
  doc: ReturnType<Node['toJSON']>
}

export function encodeSnapshot({ doc, ...position }: Snapshot): StoredSnapshot {
  return { version: 1, ...position, doc: doc.toJSON() }
}

export function decodeSnapshot(value: StoredSnapshot): Snapshot {
  if (value?.version !== 1) throw Error('不支持的草稿版本')
  const { caret, scroll, focus } = value
  if (!Number.isFinite(scroll) || !Number.isInteger(caret) || (focus !== null && typeof focus !== 'string'))
    throw Error('草稿位置有误')
  const doc = schema.nodeFromJSON(value.doc)
  if (doc.type !== schema.topNodeType) throw Error('文档格式有误')
  doc.check()
  const ids = new Set<string>()
  doc.descendants((node) => {
    if (node.type !== item) return false
    if (!node.attrs.id || ids.has(node.attrs.id)) throw Error('节点标识有误')
    ids.add(node.attrs.id)
    return true
  })
  return { doc, caret, scroll, focus }
}
