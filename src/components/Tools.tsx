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
    ['新建同级节点', 'Enter'],
    ['缩进 / 提升', 'Tab / Shift Tab'],
    ['编辑描述', 'Shift Enter'],
    ['上下移动分支', mod + ' Shift ↑ / ↓'],
    ['折叠或展开', mod + ' .'],
    ['聚焦 / 返回', mod + ' ] / ['],
    ['显示前 1～3 级', mod + ' Alt 1 / 2 / 3'],
    ['添加或移除待办', mod + ' Shift L'],
    ['复制分支', mod + ' D'],
    ['删除分支', mod + ' Shift Backspace'],
    ['查找全文', mod + ' F'],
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
      <p>
        点击节点图标聚焦，拖动图标调整位置。点击当前行右侧的「…」或右键点击图标打开节点操作。选中文字可设置格式。按住{' '}
        {mod} 点击链接即可打开。
      </p>
      <p>在右下角的层级菜单中，可切换圆点或文件夹与文件样式。</p>
      <p>内容仅保存在当前浏览器，清除站点数据后会丢失。可随时导出 Markdown 文件保存正文。</p>
      {import.meta.env.PROD && (
        <p>
          {navigator.serviceWorker?.controller
            ? '此浏览器已支持离线打开。'
            : '离线资源尚未就绪，重新打开时请保持联网。'}
        </p>
      )}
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
