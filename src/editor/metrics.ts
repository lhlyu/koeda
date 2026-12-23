import type { Node } from 'prosemirror-model'

// Below these sizes the overhead of creating layout containers dominates.
export const wideList = 800
export const largeOutline = 500
export const minGroup = 6
export const maxGroup = 300

interface Metrics {
  count: number
  chars: number
  // Depths relative to this node, excluding this node's own folded flag.
  expanded: number
  limit: number // 0: no folds, -1: mixed depths
  // Row count is used as a placeholder only if the entire subtree fits without wrapping.
  lines: number
  width: number
}

// ProseMirror replaces only edited nodes and their ancestors. Reuse the
// summaries of unchanged subtrees, including when a branch moves or is undone.
const cache = new WeakMap<Node, Metrics>()

export function metrics(node: Node): Metrics {
  const known = cache.get(node)
  if (known) return known
  const result: Metrics = { count: 0, chars: 0, expanded: 0, limit: 0, lines: 0, width: 0 }
  for (const child of node.children) {
    if (child.isTextblock) {
      const text = child.textContent
      result.chars += Array.from(text.replace(/\s/g, '')).length
      // Conservative width in em. Descriptions and hard breaks always use
      // native layout, so a skipped subtree never guesses their height.
      result.lines++
      result.width =
        child !== node.firstChild || /[\t\n]/.test(text)
          ? Infinity
          : Math.ceil(text.length * 1.1) + (node.attrs.done == null ? 0 : 2) + 2
      continue
    }
    const sub = metrics(child)
    result.count += 1 + sub.count
    result.chars += sub.chars
    const closed = child.attrs.folded
    result.lines += closed ? 1 : sub.lines
    result.width = Math.max(result.width, 2 + sub.width)
    if (!sub.count) continue
    if (!closed) result.expanded = Math.max(result.expanded, 1 + sub.expanded)
    const limit = closed ? 1 : sub.limit > 0 ? sub.limit + 1 : sub.limit
    if (limit) result.limit = result.limit && result.limit !== limit ? -1 : limit
  }
  cache.set(node, result)
  return result
}

// Width buckets correspond to the CSS container queries. Group by subtree
// where possible. Leaf placeholders are only enabled for very wide lists.
export function layoutBucket(node: Node) {
  const { count, width } = metrics(node)
  if (count && (count < minGroup || count > maxGroup)) return 0
  return width <= 12 ? 12 : width <= 24 ? 24 : width <= 36 ? 36 : 0
}
