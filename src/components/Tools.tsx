import { useEffect, useRef, type ReactNode } from 'react'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Highlighter,
  Link2,
  RemoveFormatting,
  Baseline,
} from 'lucide-react'
import { toggleMark } from 'prosemirror-commands'
import { safeLink, schema } from '../editor/schema'
import type { Editor } from '../editor/editor'

export const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}

export function Help({ close }: { close: () => void }) {
  const keys = [
    ['新建同级', 'Enter'],
    ['缩进 / 提升', 'Tab / Shift Tab'],
    ['描述', 'Shift Enter'],
    ['移动分支', mod + ' Shift ↑ / ↓'],
    ['折叠 / 展开', mod + ' .'],
    ['聚焦 / 返回', mod + ' ] / ['],
    ['显示层级', mod + ' Alt 1 / 2 / 3'],
    ['切换待办', mod + ' Shift L'],
    ['复制分支', mod + ' D'],
    ['删除分支', mod + ' Shift Backspace'],
    ['查找', mod + ' F'],
    ['撤销 / 重做', mod + ' Z / ' + mod + ' Shift Z'],
  ]
  return (
    <Modal close={close} title="快捷键">
      <div className="keys">
        {keys.map(([label, key]) => (
          <div key={label}>
            {label}
            <kbd>{key}</kbd>
          </div>
        ))}
      </div>
      <p className="pointer-tip">点击图标聚焦，拖动排序。</p>
      <p className="touch-tip">点图标折叠或展开，点「…」聚焦。</p>
      <div className="buttons">
        <button className="primary" onClick={close}>
          知道了
        </button>
      </div>
    </Modal>
  )
}

const formats = [
  ['bold', '加粗', Bold],
  ['italic', '斜体', Italic],
  ['underline', '下划线', Underline],
  ['strike', '删除线', Strikethrough],
  ['highlight', '高亮', Highlighter],
  ['color', '强调色', Baseline],
  ['link', '链接', Link2],
  ['reset', '清除格式', RemoveFormatting],
] as const

export function Format({ editor, marks }: { editor: Editor; marks: string[] }) {
  const { view, run, scroller } = editor
  const { from, to } = view.state.selection
  const start = view.coordsAtPos(from)
  const end = view.coordsAtPos(to)
  const bounds = scroller.getBoundingClientRect()
  const anchor = start.top - bounds.top < 50 ? end.bottom + 8 : start.top - 50
  const top = scroller.scrollTop + Math.max(0, Math.min(anchor - bounds.top, scroller.clientHeight - 44))
  const left = Math.max(150, Math.min(innerWidth - 150, (start.left + end.right) / 2))
  function apply(name: string) {
    if (name === 'reset') view.dispatch(view.state.tr.removeMark(from, to))
    else if (name === 'link' && !marks.includes(name)) {
      const url = window.prompt('请输入链接地址', 'https://')
      if (url && safeLink(url)) run(toggleMark(schema.marks.link, { href: url }))
    } else run(toggleMark(schema.marks[name]))
    view.focus()
  }
  return (
    <div className="popup format" style={{ top, left }} onMouseDown={(e) => e.preventDefault()}>
      {formats.map(([name, hint, Icon]) => (
        <button
          key={name}
          title={hint}
          aria-label={hint}
          className={marks.includes(name) ? 'active' : ''}
          onClick={() => apply(name)}
        >
          <Icon />
        </button>
      ))}
    </div>
  )
}
