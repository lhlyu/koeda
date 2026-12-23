import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dracula')
  const label = dark ? '切换到亮色模式' : '切换到 Dracula 暗色模式'

  function toggle() {
    const theme = dark ? 'light' : 'dracula'
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#fafbf8' : '#282a36')
    setDark(!dark)
    try {
      localStorage.setItem('koeda:theme', theme)
    } catch {
      // The toggle still works when browser storage is disabled.
    }
  }

  return (
    <button
      className="theme-toggle"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  )
}
