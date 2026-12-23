import { useState } from 'react'
import { Check, CircleSmall, FileText, Folder, FolderOpen, FolderTree } from 'lucide-react'

const preference = 'koeda:node-style'
type NodeStyle = 'dots' | 'files'

export function useNodeStyle() {
  const [style, setStyle] = useState<NodeStyle>(() => {
    try {
      return localStorage.getItem(preference) === 'files' ? 'files' : 'dots'
    } catch {
      return 'dots'
    }
  })

  function choose(value: NodeStyle) {
    setStyle(value)
    try {
      localStorage.setItem(preference, value)
    } catch {
      // The current page can still use the selected style.
    }
  }
  return { style, choose }
}

// Share three Lucide drawings across all ProseMirror node views.
export function NodeIcons() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <g id="marker-file">
          <FileText size={16} />
        </g>
        <g id="marker-closed">
          <Folder size={16} fill="currentColor" fillOpacity={0.14} />
        </g>
        <g id="marker-open">
          <FolderOpen size={16} fill="currentColor" fillOpacity={0.09} />
        </g>
      </defs>
    </svg>
  )
}

export function NodeStyleOptions({ style, choose }: ReturnType<typeof useNodeStyle>) {
  return (
    <div role="group" aria-label="节点样式">
      <div className="option-heading">节点样式</div>
      <button aria-pressed={style === 'dots'} onClick={() => choose('dots')}>
        <CircleSmall size={16} fill="currentColor" />
        圆点{style === 'dots' && <Check />}
      </button>
      <button aria-pressed={style === 'files'} onClick={() => choose('files')}>
        <FolderTree size={16} />
        文件夹与文件{style === 'files' && <Check />}
      </button>
    </div>
  )
}
