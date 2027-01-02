import { ChevronDown, Loader2, X } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react'

import { cx } from '../lib/cx'
import { initials } from '../lib/format'
import type { Badge } from '../../shared/types'

// Buttons, inputs and selects share one height per size so controls that sit
// beside each other line up: md = 36px, sm = 32px.

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'md' | 'sm' | 'icon' | 'icon-sm'

// Pressing snaps (75 ms) and releasing eases back (150 ms), so the button
// acknowledges the click before the request even starts.
const buttonBase =
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-control transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.97] active:duration-75 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0'
const buttonVariants: Record<ButtonVariant, string> = {
  // Safety orange is reserved for the primary action on a screen, so it also
  // carries the heaviest weight. Secondary and ghost stay quieter.
  primary: 'bg-cta font-semibold text-cta-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_8px_18px_-12px_rgb(234_88_12/0.9)] hover:bg-cta-2',
  secondary: 'border border-line-strong bg-secondary font-medium text-fg shadow-[0_1px_1px_rgb(20_20_24/0.04)] hover:bg-secondary-2',
  ghost: 'font-medium text-muted hover:bg-surface-2 hover:text-fg',
  danger: 'bg-danger font-semibold text-danger-ink hover:opacity-90',
}
const buttonSizes: Record<ButtonSize, string> = {
  md: 'h-9 px-3.5 text-[13.5px]',
  sm: 'h-8 px-3 text-[13px] rounded-tile',
  // Square controls carry the larger touch ring: their target is the smallest.
  icon: 'hit-slop size-9',
  'icon-sm': 'hit-slop size-8 rounded-tile',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  loading,
  children,
  ...rest
}: ComponentPropsWithoutRef<'button'> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }) {
  return (
    <button type="button" className={cx(buttonBase, buttonVariants[variant], buttonSizes[size], className)} disabled={loading || rest.disabled} {...rest}>
      {loading ? <Loader2 className="animate-spin" /> : children}
    </button>
  )
}

/** A consent link handed back when email is off: shown once, copyable, never stored. */
export function ConsentLinkBox({ link, onClose }: { link: string; onClose: () => void }) {
  const toast = useToast()
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast('Link copied') }
    catch { toast('Copy failed — select the link and copy it by hand', 'danger') }
  }
  return (
    <div className="mt-3 rounded-tile border border-warning bg-warning-soft/60 p-3">
      <p className="text-[12.5px] leading-relaxed">
        Email is not set up on this host, so no email was sent. Pass this link to the parent or guardian yourself. It works once and stops after 7 days:
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <a href={link} className="min-w-0 flex-1 break-all text-[12.5px] font-medium text-accent hover:underline">{link}</a>
        <Button size="sm" variant="primary" onClick={() => void copy()}>Copy link</Button>
        <Button size="sm" variant="secondary" onClick={onClose}>Done</Button>
      </div>
    </div>
  )
}

export const inputClass =
  'h-9 w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 text-[14px] text-fg placeholder:text-faint transition-[border-color,box-shadow] focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60'

// Inputs inside <Field> pick up the label's generated id, so clicking the label
// focuses the right control.
export function Input({ className, ...rest }: ComponentPropsWithoutRef<'input'>) {
  const fieldId = useFieldId()
  return <input id={rest.id ?? fieldId} className={cx(inputClass, className)} {...rest} />
}

export function Textarea({ className, ...rest }: ComponentPropsWithoutRef<'textarea'>) {
  const fieldId = useFieldId()
  return <textarea id={rest.id ?? fieldId} className={cx(inputClass, 'h-auto min-h-[88px] resize-y py-2 leading-relaxed', className)} {...rest} />
}

export function Select({ className, children, ...rest }: ComponentPropsWithoutRef<'select'>) {
  const fieldId = useFieldId()
  return (
    <span className={cx('relative block', className)}>
      <select id={rest.id ?? fieldId} className={cx(inputClass, 'appearance-none pr-9')} {...rest}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
    </span>
  )
}

export function Checkbox({ className, ...rest }: ComponentPropsWithoutRef<'input'>) {
  return (
    <span className={cx('relative inline-grid size-4.5 shrink-0 place-items-center', className)}>
      <input
        type="checkbox"
        className="peer absolute inset-0 size-full cursor-pointer appearance-none rounded-[6px] border border-line-strong bg-surface transition-colors checked:border-fg checked:bg-fg disabled:cursor-default"
        {...rest}
      />
      <svg viewBox="0 0 16 16" className="pointer-events-none relative size-3 opacity-0 transition-opacity peer-checked:opacity-100" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3.5 8.5l2.8 2.8L12.5 5" />
      </svg>
    </span>
  )
}

export function Field({
  label,
  children,
  hint,
  error,
  className,
}: {
  label: string
  children: ReactNode
  hint?: string
  error?: string
  className?: string
}) {
  const id = useId()
  return (
    <label htmlFor={id} className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <span className="text-[13px] font-medium text-fg">{label}</span>
      <FieldIdContext.Provider value={id}>{children}</FieldIdContext.Provider>
      {error ? <span className="type-meta text-danger">{error}</span> : hint && <span className="type-meta text-muted">{hint}</span>}
    </label>
  )
}
const FieldIdContext = createContext<string | undefined>(undefined)
export const useFieldId = () => useContext(FieldIdContext)

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'
const toneClasses: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-muted',
  accent: 'bg-accent-soft text-accent',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
}
export function Badge({ tone = 'neutral', className, children, dot }: { tone?: Tone; className?: string; children: ReactNode; dot?: boolean }) {
  return (
    <span className={cx('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-semibold tracking-[0.01em]', toneClasses[tone], className)}>
      {dot && <span className="round size-1.5 bg-current" />}
      {children}
    </span>
  )
}

export function Avatar({
  name,
  hue,
  src,
  size = 32,
  className,
}: {
  name: string
  hue: number
  src?: string | null
  size?: number
  className?: string
}) {
  const [broken, setBroken] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => setBroken(false), [src])
  useEffect(() => setLoaded(false), [src])
  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }
  if (!src || broken) {
    return (
      <span
        className={cx('round grid shrink-0 place-items-center rounded-full font-semibold text-white', className)}
        style={{ ...style, background: `linear-gradient(135deg, hsl(${hue} 60% 62%), hsl(${hue + 35} 60% 48%))` }}
        aria-hidden
      >
        {initials(name)}
      </span>
    )
  }
  if (!loaded) {
    // Show initials/gradient placeholder while the image loads.
    return (
      <span
        className={cx('round grid shrink-0 place-items-center rounded-full font-semibold text-white', className)}
        style={{ ...style, background: `linear-gradient(135deg, hsl(${hue} 60% 62%), hsl(${hue + 35} 60% 48%))` }}
        aria-hidden
      >
        {initials(name)}
      </span>
    )
  }
  return (
    <img
      src={src}
      alt={name}
      onError={() => setBroken(true)}
      onLoad={() => setLoaded(true)}
      loading="lazy"
      decoding="async"
      className={cx('round shrink-0 rounded-full object-cover', className)}
      style={{ ...style, opacity: 1, transition: 'opacity 200ms ease-out' }}
    />
  )
}

export function CompanyMark({ name, hue, size = 32, className }: { name: string; hue: number; size?: number; className?: string }) {
  return (
    <span
      className={cx('grid shrink-0 place-items-center rounded-tile font-semibold', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.4)),
        background: `hsl(${hue} 55% 94%)`,
        color: `hsl(${hue} 50% 38%)`,
        borderRadius: Math.round(size * 0.32),
      }}
      aria-hidden
    >
      {name.trim()[0]?.toUpperCase() ?? '?'}
    </span>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-5 animate-spin text-faint', className)} />
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-tile bg-raised/70', className)} />
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      {icon && <div className="mb-4 grid size-12 place-items-center rounded-card bg-surface-2 text-muted [&_svg]:size-5">{icon}</div>}
      <p className="type-card">{title}</p>
      {description && <p className="type-lede mt-1.5 max-w-md text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function Card({ className, children, ...rest }: ComponentPropsWithoutRef<'section'>) {
  return (
    <section className={cx('rounded-card border border-line bg-surface shadow-card', className)} {...rest}>
      {children}
    </section>
  )
}

// Dialog and Drawer share the overlay: Escape or backdrop closes, scroll is
// locked while open, focus moves to the first field.

function useOverlay(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    document.addEventListener('keydown', onKey)
    const previous = document.activeElement as HTMLElement | null
    const timer = window.setTimeout(() => {
      const first = ref.current?.querySelector<HTMLElement>('input:not(.sr-only), textarea, select, button:not([data-close])')
      first?.focus()
    }, 30)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.clearTimeout(timer)
      previous?.focus?.()
    }
  }, [open])
  return ref
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 480,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  const ref = useOverlay(open, onClose)
  if (!open) return null
  return (
    <div
      className="animate-overlay fixed inset-0 z-50 flex items-end justify-center bg-fg/30 p-4 backdrop-blur-[2px] sm:items-center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal
        aria-label={title}
        className="animate-dialog flex max-h-[90vh] w-full flex-col overflow-hidden rounded-dialog bg-surface shadow-dialog"
        style={{ maxWidth: width }}
      >
        <header className="flex items-start justify-between gap-4 px-6 pt-5">
          <div className="min-w-0">
            <h2 className="type-card">{title}</h2>
            {description && <p className="type-meta mt-1 text-muted">{description}</p>}
          </div>
          <Button data-close variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose} className="-mr-2 -mt-1">
            <X />
          </Button>
        </header>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <footer className="flex items-center justify-end gap-2 border-t border-line px-6 py-4">{footer}</footer>}
      </div>
    </div>
  )
}

export function Drawer({
  open,
  onClose,
  title,
  children,
  header,
  width = 520,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  header?: ReactNode
  width?: number
}) {
  const ref = useOverlay(open, onClose)
  if (!open) return null
  return (
    <div
      className="animate-overlay fixed inset-0 z-50 bg-fg/20"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside
        ref={ref}
        role="dialog"
        aria-modal
        aria-label={title}
        className="animate-drawer absolute inset-y-2 right-2 flex w-[calc(100%-16px)] flex-col overflow-hidden rounded-dialog bg-surface shadow-dialog"
        style={{ maxWidth: width }}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0 flex-1">{header ?? <h2 className="type-card truncate">{title}</h2>}</div>
          <Button data-close variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        </header>
        <div className="scrollbar-thin flex-1 overflow-y-auto">{children}</div>
      </aside>
    </div>
  )
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Delete',
  loading,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  description: string
  confirmLabel?: string
  loading?: boolean
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-[13.5px] text-muted">{description}</p>
    </Dialog>
  )
}

// Menus: a small popover anchored to its trigger.
export function Menu({
  trigger,
  items,
  align = 'end',
}: {
  trigger: ReactNode
  items: { label: string; onSelect: () => void; danger?: boolean; icon?: ReactNode }[]
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={ref} className="relative inline-flex">
      <span onClick={(e) => (e.stopPropagation(), setOpen((v) => !v))} className="inline-flex">
        {trigger}
      </span>
      {open && (
        <ul
          role="menu"
          className={cx(
            'animate-menu absolute top-full z-40 mt-1 min-w-[180px] rounded-[14px] bg-surface p-1 shadow-pop',
            align === 'end' ? 'right-0' : 'left-0',
          )}
        >
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation()
                  setOpen(false)
                  item.onSelect()
                }}
                className={cx(
                  'flex h-9 w-full items-center gap-2 rounded-tile px-2.5 text-left text-[13.5px] transition-colors [&_svg]:size-4',
                  item.danger ? 'text-danger hover:bg-danger-soft' : 'text-fg hover:bg-surface-2',
                )}
              >
                {item.icon}
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Toasts
type Toast = { id: number; message: string; tone: 'neutral' | 'danger'; leaving?: boolean }
const ToastContext = createContext<(message: string, tone?: Toast['tone']) => void>(() => {})
export const useToast = () => useContext(ToastContext)

/** How long a toast is readable before it starts to fade. */
const TOAST_LIFE_MS = 2800
const TOAST_FADE_MS = 160

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((message: string, tone: Toast['tone'] = 'neutral') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, message, tone }])
    // Leave first, remove after the CSS fade instead of unmounting mid-animation.
    window.setTimeout(
      () => setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x))),
      TOAST_LIFE_MS,
    )
    window.setTimeout(
      () => setToasts((t) => t.filter((x) => x.id !== id)),
      TOAST_LIFE_MS + TOAST_FADE_MS,
    )
  }, [])
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex flex-col items-center gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cx(
              'pointer-events-auto max-w-[min(92vw,440px)] rounded-card border border-line px-4 py-2.5 text-center text-[13.5px] font-medium leading-snug shadow-pop',
              // `bg-fg` inverts between themes, so its label has to be the page
              // colour rather than white — otherwise dark mode is white on white.
              t.tone === 'danger' ? 'bg-danger text-danger-ink' : 'bg-fg text-bg',
              t.leaving ? 'animate-toast-out' : 'animate-toast',
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

/** Earned badges render as separate chips so each one reads on its own. */
export function BadgeChips({
  badges,
  className,
  size = 'md',
}: {
  badges: Badge[]
  className?: string
  size?: 'sm' | 'md'
}) {
  if (badges.length === 0) return null
  return (
    <ul className={cx('flex flex-wrap items-center gap-1', className)}>
      {badges.map((badge) => (
        <li key={badge.key}>
          <span
            title={badge.detail}
            className={cx(
              'inline-flex items-center rounded-full bg-warning-soft font-semibold leading-none text-warning ring-1 ring-warning/25',
              size === 'sm' ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1 text-[11px]',
            )}
          >
            {badge.label}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: string; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="relative mb-5 overflow-hidden border-b border-line pb-5">
      {/* Editorial contour rule behind every page title. */}
      <div className="topo-lines pointer-events-none absolute inset-x-0 -top-12 h-32 opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent)]" aria-hidden />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0 max-w-[68ch]">
          {eyebrow && <p className="type-eyebrow mb-1.5 text-accent">{eyebrow}</p>}
          <h1 className="type-page">{title}</h1>
          {subtitle && <p className="type-lede mt-2 text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}
