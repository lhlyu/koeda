import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleAlert,
  Clock3,
  LoaderCircle,
  CopyPlus,
  Download,
  Ellipsis,
  Focus,
  IndentDecrease,
  IndentIncrease,
  Keyboard,
  Layers,
  ListTodo,
  MessageSquareText,
  Redo2,
  Search,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import { redo, undo } from 'prosemirror-history'
import { createEditor, type Editor } from './editor/editor'
import { describe, toggleTask } from './editor/commands'
import { download, importMarkdown, readBackup, type Snapshot } from './editor/files'
import { followViewport, keepCaretVisible } from './editor/viewport'
import { openDraft, type SaveStatus } from './storage/draft'
import { Format, Help, mod, Modal } from './components/Tools'
import { NodeIcons, NodeStyleOptions, useNodeStyle } from './components/NodeStyle'
import { ThemeToggle } from './components/ThemeToggle'
import { Sprig } from './components/Sprig'

type Panel = 'levels' | 'clear' | 'help' | 'import' | 'search' | 'node' | null
const statusText = {
  saved: '已保存到本地',
  pending: '待保存',
  saving: '保存中…',
  error: '保存失败，请导出备份',
  conflict: '其他标签页已修改，请先导出备份再刷新',
}
const levels = ['全部层级', '仅第一级', '前两级', '前三层']

export default function App() {
  const markers = useNodeStyle()
  const shell = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLElement>(null)
  const mount = useRef<HTMLDivElement>(null)
  const uploader = useRef<HTMLInputElement>(null)
  const instance = useRef<Editor | null>(null)
  const [info, setInfo] = useState<ReturnType<Editor['info']>>()
  const [status, setStatus] = useState<SaveStatus>('saved')
  const [panel, setPanel] = useState<Panel>(null)
  const level = info?.level ?? 0
  const [point, setPoint] = useState({ left: 0, top: 0 })
  const [incoming, setIncoming] = useState<Snapshot>()
  const [message, setMessage] = useState('')
  const [backup, setBackup] = useState<{ data: Snapshot; message: string }>()
  const [dragging, setDragging] = useState(false)
  const editor = instance.current
  const StatusIcon = {
    pending: Clock3,
    saving: LoaderCircle,
    saved: CircleCheck,
    conflict: CircleAlert,
    error: CircleAlert,
  }[status]

  function showNodeMenu(x: number, y: number) {
    const bounds = shell.current!.getBoundingClientRect()
    setPoint({
      left: Math.max(8, Math.min(x, innerWidth - 194)),
      top: Math.max(bounds.top + 8, Math.min(y, bounds.bottom - 300)),
    })
    setPanel('node')
  }

  useLayoutEffect(() => followViewport(shell.current!), [])

  useEffect(() => {
    const scroller = pane.current!
    let previousHeight = scroller.clientHeight
    const resize = new ResizeObserver(() => {
      const height = scroller.clientHeight
      if (height < previousHeight && instance.current)
        keepCaretVisible(instance.current.view, scroller, previousHeight)
      previousHeight = height
    })
    resize.observe(scroller)
    let closed = false
    let db: Awaited<ReturnType<typeof openDraft>> | undefined
    let moved = false
    const onScroll = () => {
      moved = true
    }
    function leaving() {
      db?.leaving(moved ? instance.current?.position() : undefined)
      moved = false
    }
    const hide = () => {
      if (document.hidden) leaving()
    }
    async function init() {
      try {
        db = await openDraft(setStatus)
        if (db.data) readBackup(db.data)
        if (db.recovered) db.save(db.recovered)
      } catch {
        db = undefined
        setStatus('error')
        setMessage('无法读取本地存储，当前编辑请导出备份')
      }
      if (closed) return
      const app = createEditor(mount.current!, scroller, db?.data, {
        change(changed, contentChanged) {
          setInfo(app.info())
          if (contentChanged) db?.edit(app.snapshot)
          else if (changed) moved = true
        },
        help: () => setPanel('help'),
        search: () => setPanel('search'),
        menu: showNodeMenu,
        error: setMessage,
      })
      instance.current = app
      setInfo(app.info())
      if (!matchMedia('(pointer: coarse)').matches) app.view.focus()
      requestAnimationFrame(() => {
        if (!closed) scroller.scrollTop = db?.data?.scroll ?? 0
      })
      window.addEventListener('pagehide', leaving)
      scroller.addEventListener('scroll', onScroll)
      document.addEventListener('visibilitychange', hide)
    }
    void init()
    return () => {
      leaving()
      closed = true
      window.removeEventListener('pagehide', leaving)
      scroller.removeEventListener('scroll', onScroll)
      resize.disconnect()
      document.removeEventListener('visibilitychange', hide)
      instance.current?.view.destroy()
      instance.current = null
    }
  }, [])

  useEffect(() => {
    document.title = info?.title ? info.title + ' · koeda' : 'koeda · 枝丫大纲'
  }, [info?.title])

  useEffect(() => {
    if (!backup) return
    const timer = window.setTimeout(() => setBackup(undefined), 30000)
    return () => clearTimeout(timer)
  }, [backup])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3500)
    return () => clearTimeout(timer)
  }, [message])

  function close() {
    // Release the native dialog's focus trap before focusing the editor.
    shell.current?.querySelector<HTMLDialogElement>('dialog[open]')?.close()
    if (panel === 'search') editor?.search('')
    setPanel(null)
    setIncoming(undefined)
    editor?.view.focus()
  }
  useEffect(() => {
    if (!panel) return
    function outside(e: PointerEvent) {
      if (!['levels', 'node', 'search'].includes(panel!)) return
      if (
        !(e.target as HTMLElement).closest(
          '.popup,nav [aria-expanded="true"],.level[aria-expanded="true"],.row-action[aria-expanded="true"]'
        )
      ) {
        if (panel === 'search') instance.current?.search('')
        setPanel(null)
      }
    }
    function escape(e: KeyboardEvent) {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside)
    }
  }, [panel])

  async function load(file?: File) {
    if (!file) return
    try {
      if (!/\.(md|markdown)$/i.test(file.name)) throw Error()
      const doc = importMarkdown(await file.text())
      setIncoming({ version: 1, doc: doc.toJSON(), caret: -1, focus: null, scroll: 0 })
      setPanel('import')
    } catch {
      setMessage('请选择有效的 Markdown 文件（.md 或 .markdown）')
    }
  }
  function exportFile() {
    if (editor) download(editor.view.state.doc)
  }
  function replace() {
    if (!editor) return
    setBackup({ data: editor.snapshot(), message: incoming ? '文档已替换' : '文档已清空' })
    editor.replace(incoming)
    close()
  }
  const toggle = (name: Panel) => setPanel(panel === name ? null : name)

  return (
    <div
      ref={shell}
      className="app"
      onDropCapture={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        void load(e.dataTransfer.files[0])
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDragging(false)
      }}
    >
      <NodeIcons />
      <header>
        <div className="identity">
          <div className="wordmark">
            <img src="/koeda.svg" alt="" />
            koeda
          </div>
          <i className="divider" />
          <span className={'status ' + status} title={statusText[status]}>
            <StatusIcon size={15} />
            {statusText[status]}
          </span>
        </div>
        <nav aria-label="文档操作">
          <button
            title={'撤销  ' + mod + ' Z'}
            aria-label="撤销"
            disabled={!info?.undo}
            onClick={() => editor?.run(undo)}
          >
            <Undo2 />
          </button>
          <button
            title={'重做  ' + mod + ' Shift Z'}
            aria-label="重做"
            disabled={!info?.redo}
            onClick={() => editor?.run(redo)}
          >
            <Redo2 />
          </button>
          <button
            title={'搜索  ' + mod + ' F'}
            aria-label="搜索"
            aria-expanded={panel === 'search'}
            onClick={() => {
              if (panel === 'search') close()
              else setPanel('search')
            }}
          >
            <Search />
          </button>
          <i className="divider" />
          <button
            className="doc-action"
            title="清空"
            aria-label="清空"
            disabled={info?.empty}
            onClick={() => setPanel('clear')}
          >
            <Trash2 size={18} />
            <span>清空</span>
          </button>
          <button
            className="doc-action"
            title="导入 Markdown（.md）"
            aria-label="导入 Markdown"
            onClick={() => uploader.current?.click()}
          >
            <Upload size={18} />
            <span>导入</span>
          </button>
          <button
            className="doc-action"
            title="导出 Markdown（.md）"
            aria-label="导出 Markdown"
            onClick={exportFile}
            disabled={!editor}
          >
            <Download size={18} />
            <span>导出</span>
          </button>
          <input
            hidden
            ref={uploader}
            type="file"
            accept=".md,.markdown"
            onChange={(e) => {
              void load(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </nav>
        {panel === 'search' && (
          <div className="popup find">
            <Search size={17} />
            <input
              autoFocus
              placeholder="查找全文"
              onChange={(e) => editor?.search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing)
                  editor?.search(info!.query, e.shiftKey ? -1 : 1)
              }}
            />
            <small>
              {(info?.index ?? -1) + 1} / {info?.total}
            </small>
            <button aria-label="上一处" onClick={() => editor?.search(info!.query, -1)}>
              <ChevronUp />
            </button>
            <button aria-label="下一处" onClick={() => editor?.search(info!.query)}>
              <ChevronDown />
            </button>
            <button aria-label="关闭" onClick={close}>
              <X />
            </button>
          </div>
        )}
      </header>
      <main
        ref={pane}
        data-markers={markers.style}
        onScroll={() => {
          if (panel === 'node') setPanel(null)
        }}
        className={info?.focus ? 'focused' : ''}
        onClick={(e) => {
          if (e.target === e.currentTarget || (e.target as Element).closest('.hints')) editor?.view.focus()
        }}
      >
        {info?.focus && (
          <div className="crumbs">
            <button onClick={() => editor?.zoom(null)}>{info.title || '全文'}</button>
            {info.chain.map((n) => (
              <span key={n.attrs.id}>
                <ChevronRight size={14} />
                <button onClick={() => editor?.zoom(n.attrs.id)}>
                  {n.firstChild!.textContent || '空白节点'}
                </button>
              </span>
            ))}
          </div>
        )}
        {info?.empty && !info.focus && <Sprig />}
        {info?.controls &&
          !info.empty &&
          createPortal(
            <button
              className="row-action"
              title="节点操作"
              aria-label="节点操作"
              aria-expanded={panel === 'node'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                if (panel === 'node') return close()
                const rect = e.currentTarget.getBoundingClientRect()
                showNodeMenu(rect.right - 182, rect.bottom + 4)
              }}
            >
              <Ellipsis size={17} />
            </button>,
            info.controls
          )}
        <div ref={mount} className={info?.empty ? 'paper blank' : 'paper'} />
        {info?.empty && !info.focus && (
          <div className="hints">
            <span>
              <kbd>Enter</kbd>新建节点
            </span>
            <span>
              <kbd>Tab</kbd>缩进
            </span>
            <span>
              <kbd>Shift</kbd> + <kbd>Tab</kbd>提升
            </span>
          </div>
        )}
        {editor && info?.selected && !panel && <Format editor={editor} marks={info.markNames} />}
      </main>
      <footer>
        <div className="stats">
          {info?.count ?? 1} 个节点 <b>·</b> {info?.chars.toLocaleString() ?? 0} 字
        </div>
        <div className="mobile" onMouseDown={(e) => e.preventDefault()}>
          <button aria-label="提升" onClick={() => editor?.move('outdent')}>
            <IndentDecrease />
          </button>
          <button aria-label="缩进" onClick={() => editor?.move('indent')}>
            <IndentIncrease />
          </button>
          <button aria-label="描述" onClick={() => editor?.run(describe)}>
            <MessageSquareText />
          </button>
          <button aria-label="待办" onClick={() => editor?.run(toggleTask)}>
            <ListTodo />
          </button>
        </div>
        <div className="options">
          <div className="anchor">
            <button
              className="level"
              aria-label="显示层级与节点样式"
              title="显示层级与节点样式"
              aria-expanded={panel === 'levels'}
              onClick={() => toggle('levels')}
            >
              <Layers size={17} />
              <span>{levels[level] ?? '自定义层级'}</span>
              <ChevronUp size={14} />
            </button>
            {panel === 'levels' && (
              <div className="popup menu upwards">
                <div className="option-heading">显示层级</div>
                {levels.map((label, i) => (
                  <button
                    key={label}
                    onClick={() => {
                      editor?.selectLevels(i)
                      close()
                    }}
                  >
                    <span className="level-number">{i ? 'L' + i : 'All'}</span>
                    {label}
                    {level === i && <Check />}
                  </button>
                ))}
                <hr />
                <NodeStyleOptions
                  style={markers.style}
                  choose={(value) => {
                    markers.choose(value)
                    close()
                  }}
                />
              </div>
            )}
          </div>
          <i className="divider" />
          <ThemeToggle />
          <button className="keyboard" aria-label="快捷键" title="快捷键" onClick={() => setPanel('help')}>
            <Keyboard size={19} />
            <span>快捷键</span>
          </button>
        </div>
      </footer>
      {panel === 'help' && <Help close={close} />}
      {editor && panel === 'node' && (
        <div className="popup menu context" style={point} onClick={close}>
          {info?.branchId && (
            <button onClick={() => editor.zoom(info.branchId)}>
              <Focus />
              聚焦分支
            </button>
          )}
          <button onClick={() => editor.run(describe)}>
            <MessageSquareText />
            编辑描述
          </button>
          <button onClick={() => editor.run(toggleTask)}>
            <ListTodo />
            切换待办
          </button>
          <button onClick={() => editor.move('up')}>
            <ArrowUp />
            上移
          </button>
          <button onClick={() => editor.move('down')}>
            <ArrowDown />
            下移
          </button>
          <button onClick={() => editor.duplicate()}>
            <CopyPlus />
            复制分支
          </button>
          <hr />
          <button className="danger" onClick={() => editor.remove()}>
            <Trash2 />
            删除分支
          </button>
        </div>
      )}
      {(panel === 'clear' || panel === 'import') && (
        <Modal title={incoming ? '导入 Markdown？' : '清空当前文档？'} close={close}>
          <p>
            {incoming ? '导入将替换' : '即将清空'}整篇文档，包含 {info?.count} 个节点、{info?.chars}{' '}
            字。建议先导出 Markdown 文件。
          </p>
          <div className="buttons">
            <button autoFocus onClick={close}>
              取消
            </button>
            <button onClick={exportFile}>导出 .md</button>
            <button className={incoming ? 'primary' : 'destructive'} onClick={replace}>
              {incoming ? '确认导入' : '确认清空'}
            </button>
          </div>
        </Modal>
      )}
      {message && (
        <div className="toast" role="alert">
          {message}
        </div>
      )}
      {!message && backup && (
        <div className="toast" role="status">
          {backup.message}
          <button
            onClick={() => {
              editor?.replace(backup.data)
              setBackup(undefined)
            }}
          >
            撤销
          </button>
          <button aria-label="关闭提示" onClick={() => setBackup(undefined)}>
            <X size={15} />
          </button>
        </div>
      )}
      {dragging && <div className="drop-overlay">松开以导入 Markdown</div>}
    </div>
  )
}
