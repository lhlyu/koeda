import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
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
  FilePlus2,
  History,
  FileText,
  IndentDecrease,
  IndentIncrease,
  Keyboard,
  Layers,
  ListTodo,
  MessageSquareText,
  Redo2,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import { redo, undo } from 'prosemirror-history'
import { createEditor, type Editor } from './editor/editor'
import { describe, toggleTask } from './editor/commands'
import { download, importMarkdown } from './editor/files'
import type { Snapshot } from './storage/snapshot'
import { followViewport, keepCaretVisible } from './editor/viewport'
import { openDraft, type DraftSession, type SaveStatus } from './storage/draft'
import { Format, Help, mod, Modal } from './components/Tools'
import { NodeIcons, NodeStyleOptions, useNodeStyle } from './components/NodeStyle'
import { ThemeToggle } from './components/ThemeToggle'
import type { Entry } from './storage/library'
import { DocumentHistory } from './components/DocumentHistory'
import { Sprig } from './components/Sprig'

type Panel = 'levels' | 'clear' | 'help' | 'import' | 'node' | 'history' | null
const statusText = {
  empty: '输入正文后自动保存',
  saved: '已保存到本地',
  pending: '待保存',
  saving: '保存中…',
  error: '保存失败，请导出 Markdown',
  conflict: '其他标签页已修改，请先导出 Markdown 再刷新',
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
  const session = useRef<DraftSession | undefined>(undefined)
  const [documents, setDocuments] = useState<Entry[]>([])
  const [switching, setSwitching] = useState(false)
  const [status, setStatus] = useState<SaveStatus>('empty')
  const [panel, setPanel] = useState<Panel>(null)
  const level = info?.level ?? 0
  const [point, setPoint] = useState({ left: 0, top: 0 })
  const [incoming, setIncoming] = useState<Snapshot>()
  const [message, setMessage] = useState('')
  const [backup, setBackup] = useState<{ data: Snapshot; message: string }>()
  const [dragging, setDragging] = useState(false)
  const editor = instance.current
  const StatusIcon = {
    empty: FileText,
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
    let previousWidth = scroller.clientWidth
    let previousHeight = scroller.clientHeight
    let atBottom = false
    const resize = new ResizeObserver(() => {
      const height = scroller.clientHeight
      if (scroller.clientWidth !== previousWidth) {
        instance.current?.resetLayout()
        // Rewrapping thousands of lines can otherwise leave the last row far below the cursor.
        if (atBottom) scroller.scrollTop = scroller.scrollHeight
      } else if (height < previousHeight && instance.current) {
        keepCaretVisible(instance.current.view, scroller, previousHeight)
      }
      previousWidth = scroller.clientWidth
      previousHeight = height
    })
    resize.observe(scroller)
    let closed = false
    let db: DraftSession | undefined
    let moved = false
    const onScroll = () => {
      if (scroller.clientWidth === previousWidth) {
        atBottom =
          scroller.scrollTop > 0 && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2
      }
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
      } catch {
        db = undefined
        setStatus('error')
        setMessage('无法读取本地存储，当前编辑请导出 Markdown')
      }
      if (closed) {
        db?.close()
        return
      }
      session.current = db
      const app = createEditor(mount.current!, scroller, db?.data, {
        change(changed, contentChanged) {
          setInfo(app.info())
          if (contentChanged) db?.edit(app.snapshot)
          else if (changed) moved = true
        },
        help: () => setPanel('help'),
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
      db?.close()
      session.current = undefined
      instance.current?.view.destroy()
      instance.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (!switching && !panel && !matchMedia('(pointer: coarse)').matches) instance.current?.view.focus()
  }, [switching])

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
    setPanel(null)
    setDocuments([])
    setIncoming(undefined)
    editor?.view.focus()
  }
  useEffect(() => {
    if (!panel || panel === 'history') return
    function outside(e: PointerEvent) {
      if (panel !== 'levels' && panel !== 'node') return
      if (
        !(e.target as HTMLElement).closest(
          '.popup,.level[aria-expanded="true"],.row-action[aria-expanded="true"]'
        )
      ) {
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
      setIncoming({ doc, caret: -1, focus: null, scroll: 0 })
      setPanel('import')
    } catch {
      setMessage('请选择有效的 Markdown 文件（.md 或 .markdown）')
    }
  }
  function exportFile() {
    if (editor) download(editor.view.state.doc)
  }
  async function changeDocument(action: 'new' | 'history' | 'import') {
    const db = session.current
    if (!db || !editor || switching) return
    setSwitching(true)
    try {
      if (action === 'history') {
        setDocuments(await db.list(editor.position()))
        setPanel('history')
      } else {
        await db.select(null, editor.position())
        setBackup(undefined)
        editor.replace(action === 'import' ? incoming : undefined, action === 'import')
        close()
      }
    } catch {
      setMessage('无法读取或保存文档，请先导出当前内容。')
      close()
    } finally {
      setSwitching(false)
    }
  }

  async function openDocument(id: string) {
    const db = session.current
    if (!editor || !db) return
    if (id !== db.id) {
      const data = await db.select(id, editor.position())
      setBackup(undefined)
      editor.replace(data, false)
    }
    close()
  }

  async function removeDocument(entry: Entry | 'all') {
    const db = session.current
    if (!editor || !db) return
    const reset = await db.remove(entry)
    if (reset || entry === 'all') setBackup(undefined)
    if (reset) {
      editor.replace(undefined, false)
    }
    setDocuments(await db.list())
  }

  function clearDocument() {
    if (!editor) return
    setBackup({ data: editor.snapshot(), message: '文档已清空' })
    editor.replace()
    close()
  }

  return (
    <div
      ref={shell}
      className="app"
      onDropCapture={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        if (session.current && !switching && !panel) void load(e.dataTransfer.files[0])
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
      <header inert={switching}>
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
          <i className="divider" />
          <button
            className="doc-action"
            title="新建文档"
            aria-label="新建文档"
            disabled={!session.current}
            onClick={() => void changeDocument('new')}
          >
            <FilePlus2 size={18} />
            <span>新建</span>
          </button>
          <button
            className="doc-action"
            title="历史文档"
            aria-label="历史文档"
            disabled={!session.current}
            onClick={() => void changeDocument('history')}
          >
            <History size={18} />
            <span>历史</span>
          </button>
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
            disabled={!session.current}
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
      </header>
      <main
        ref={pane}
        inert={switching}
        data-markers={markers.style}
        data-hide-title={info?.showTitle === false || undefined}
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
            <button onClick={() => editor?.zoom(null)}>{(info.showTitle && info.title) || '全文'}</button>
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
        {info?.empty && info.showTitle && !info.focus && <Sprig />}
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
        <div ref={mount} className={info?.empty ? 'blank' : undefined} />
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
      <footer inert={switching}>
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
              aria-label="显示层级、节点样式与标题"
              title="显示层级、节点样式与标题"
              aria-expanded={panel === 'levels'}
              onClick={() => setPanel(panel === 'levels' ? null : 'levels')}
            >
              <Layers size={17} />
              <span>{levels[level] ?? '自定义层级'}</span>
              <ChevronUp size={14} />
            </button>
            {panel === 'levels' && (
              <div className="popup menu upwards">
                <button
                  role="switch"
                  aria-checked={info?.showTitle ?? true}
                  onClick={() => {
                    editor?.toggleTitle()
                    close()
                  }}
                >
                  <Type size={16} />
                  显示标题
                  <span className="switch-track" aria-hidden="true" />
                </button>
                <hr />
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
      {panel === 'history' && session.current && (
        <DocumentHistory
          entries={documents}
          current={session.current.id}
          close={close}
          open={openDocument}
          remove={removeDocument}
        />
      )}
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
          {incoming ? (
            <p>导入后将新建一份文档，当前正文会保留在历史中。</p>
          ) : (
            <p>将清空当前文档的 {info?.count} 个节点，并将其从历史中移除。其他文档不受影响。</p>
          )}
          <div className="buttons">
            <button autoFocus onClick={close}>
              取消
            </button>
            {!incoming && <button onClick={exportFile}>导出 .md</button>}
            <button
              className={incoming ? 'primary' : 'destructive'}
              disabled={switching}
              onClick={incoming ? () => void changeDocument('import') : clearDocument}
            >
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
