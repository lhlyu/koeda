import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, History, Search, Trash2, X } from 'lucide-react'
import { historyLimit, type Entry } from '../storage/library'

interface Props {
  entries: Entry[]
  current: string
  close: () => void
  open: (id: string) => Promise<void>
  remove: (entry: Entry | 'all') => Promise<void>
}

function name(entry: Entry) {
  return entry.title || entry.body.split('\n', 1)[0].slice(0, 60)
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

export function DocumentHistory({ entries, current, close, open, remove }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [confirm, setConfirm] = useState<Entry | 'all' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const keyword = query.trim().toLowerCase()
  const index = useMemo(
    () =>
      entries.map((entry) => ({
        entry,
        title: entry.title.toLowerCase(),
        body: entry.body.toLowerCase(),
      })),
    [entries]
  )
  const results = useMemo(
    () =>
      index.flatMap(({ entry, title, body }) => {
        const match = keyword ? body.indexOf(keyword) : -1
        if (keyword && match < 0 && !title.includes(keyword)) return []
        const start = match >= 0 ? Math.max(0, match - 18) : entry.title ? 0 : name(entry).length
        const preview = entry.body
          .slice(start, start + 130)
          .replace(/\s+/g, ' ')
          .trim()
        return [{ entry, preview: match > 18 ? '…' + preview : preview }]
      }),
    [keyword, index]
  )
  useEffect(() => {
    ref.current?.showModal()
    if (matchMedia('(pointer: fine)').matches) ref.current?.querySelector('input')?.focus()
  }, [])
  useEffect(() => {
    if (confirm) ref.current?.querySelector<HTMLButtonElement>('.buttons button')?.focus()
  }, [confirm])
  function cancel() {
    if (busy) return
    setError('')
    if (confirm) setConfirm(null)
    else close()
  }
  async function act(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
      setConfirm(null)
    } catch {
      setError('本地记录已变化或无法读取，请重新打开历史文档。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog
      className="history"
      ref={ref}
      aria-labelledby="history-title"
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onClick={(e) => {
        if (e.target === ref.current) cancel()
      }}
    >
      {confirm ? (
        <div className="modal">
          <h2 id="history-title">{confirm === 'all' ? '清空全部历史文档？' : '删除这份文档？'}</h2>
          <p>
            {confirm === 'all'
              ? '将从本机删除全部 ' + entries.length + ' 份历史文档。'
              : '将从本机删除「' + name(confirm) + '」。'}
            此操作无法撤销。
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="buttons">
            <button disabled={busy} onClick={cancel}>
              取消
            </button>
            <button disabled={busy} className="destructive" onClick={() => act(() => remove(confirm))}>
              {confirm === 'all' ? '确认清空全部' : '确认删除'}
            </button>
          </div>
        </div>
      ) : (
        <div className="library">
          <div className="library-heading">
            <h2 id="history-title">历史文档</h2>
            <span>
              {entries.length} / {historyLimit}
            </span>
            <button title="关闭" aria-label="关闭历史文档" onClick={cancel}>
              <X size={18} />
            </button>
          </div>
          <label className="library-search">
            <Search size={17} />
            <input
              type="search"
              placeholder="搜索标题或正文"
              aria-label="搜索历史文档"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!entries.length}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="library-list">
            {!results.length && (
              <div className="library-empty">
                <History size={28} />
                <strong>{entries.length ? '没有匹配的文档' : '暂无历史文档'}</strong>
                <span>{entries.length ? '试试其他关键词' : '写下正文后会自动保存在本机'}</span>
              </div>
            )}
            {results.map(({ entry, preview }) => {
              const active = entry.id === current
              return (
                <div key={entry.id} className={'history-row' + (active ? ' selected' : '')}>
                  <button
                    className="open-entry"
                    onClick={() => act(() => open(entry.id))}
                    disabled={busy}
                    aria-label={'打开 ' + name(entry)}
                    aria-current={active}
                  >
                    <FileText size={17} />
                    <span className="history-copy">
                      <span className="history-title">
                        <strong>{name(entry)}</strong>
                        {active && <em>当前</em>}
                      </span>
                      {preview && <span className="preview">{preview}</span>}
                      <time>{dateFormat.format(entry.updatedAt)}</time>
                    </span>
                  </button>
                  <button
                    className="delete-entry"
                    title="删除"
                    aria-label={'删除 ' + name(entry)}
                    disabled={busy}
                    onClick={() => setConfirm(entry)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )
            })}
          </div>
          <div className="library-bottom">
            <span>
              {entries.length === historyLimit
                ? '已满，保存新文档将移除最久未编辑的一份'
                : '保留最近编辑的 ' + historyLimit + ' 份文档'}
            </span>
            <button disabled={!entries.length || busy} onClick={() => setConfirm('all')}>
              <Trash2 size={15} />
              清空全部
            </button>
          </div>
        </div>
      )}
    </dialog>
  )
}
