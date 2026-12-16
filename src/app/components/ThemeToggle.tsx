import { Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cx } from '../lib/cx'
import { applyTheme, rememberTheme, themeChoice } from '../lib/prefs'

/**
 * Light/dark switch. The document already carries the stored theme from the
 * boot script in public/theme-init.js (loaded by index.html), so the first
 * render only has to read it back rather than decide anything.
 */
export function ThemeToggle({ className, compact }: { className?: string; compact?: boolean }) {
  const [theme, setTheme] = useState<'light' | 'dark'>('light')

  useEffect(() => {
    const current = themeChoice()
    setTheme(current)
    applyTheme(current)
  }, [])

  const next = theme === 'dark' ? 'light' : 'dark'
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        setTheme(next)
        rememberTheme(next)
      }}
      className={cx(
        'group inline-flex items-center justify-center rounded-full border border-line text-muted transition-colors hover:border-line-strong hover:text-fg',
        compact ? 'size-8' : 'size-9',
        className,
      )}
    >
      <Sun className={cx('size-4 transition-transform duration-300', theme === 'dark' ? 'hidden' : 'block')} aria-hidden />
      <Moon className={cx('size-4 transition-transform duration-300', theme === 'dark' ? 'block' : 'hidden')} aria-hidden />
    </button>
  )
}
