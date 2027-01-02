import { useEffect, useRef, useState } from 'react'

import { dmyInputToIso, isoDateToDmyInput, timeInputToHm } from '../../shared/date'
import { CalendarDays, Clock } from 'lucide-react'
import { cx } from '../lib/cx'
import { inputClass, useFieldId } from './ui'
import { DateInput } from './date-field'

export type ScheduleDateTimeInputProps = {
  value: string
  onChange: (isoLocal: string) => void
  disabled?: boolean
  required?: boolean
  name?: string
  id?: string
  className?: string
  wrapperClassName?: string
  'aria-label'?: string
}

export function ScheduleDateTimeInput({
  value,
  onChange,
  disabled,
  required,
  name,
  id,
  className,
  wrapperClassName,
  'aria-label': ariaLabel,
}: ScheduleDateTimeInputProps) {
  const fieldId = useFieldId()
  const hiddenDateRef = useRef<HTMLInputElement>(null)
  const [dateText, setDateText] = useState(() => {
    const [dp] = String(value ?? '').split('T')
    return isoDateToDmyInput(dp)
  })
  const [timeText, setTimeText] = useState(() => {
    const [, tp] = String(value ?? '').split('T')
    return timeInputToHm(tp?.slice(0, 5) ?? '') ?? (tp?.slice(0, 5) ?? '')
  })
  const [timePickerOpen, setTimePickerOpen] = useState(false)
  const [selectedHour, setSelectedHour] = useState(12)
  const [selectedMinute, setSelectedMinute] = useState(0)
  const [selectedAmPm, setSelectedAmPm] = useState('AM')
  const [confirmedTime, setConfirmedTime] = useState(timeText)
  const lastEmitted = useRef(value)
  // Latest values for listeners attached once (the native calendar input).
  // Without these the change listener would call a stale `onChange` from the
  // first render and overwrite the form with old values (for example the old
  // start date).
  const dateTextRef = useRef(dateText)
  const timeTextRef = useRef(timeText)
  const onChangeRef = useRef(onChange)
  dateTextRef.current = dateText
  timeTextRef.current = timeText
  onChangeRef.current = onChange

  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value
      const [dp, tp] = String(value ?? '').split('T')
      setDateText(isoDateToDmyInput(dp))
      setTimeText(timeInputToHm(tp?.slice(0, 5) ?? '') ?? (tp?.slice(0, 5) ?? ''))
    }
  }, [value])

  const emit = (nextDate: string, nextTime: string) => {
    const isoDate = dmyInputToIso(nextDate)
    const hm = timeInputToHm(nextTime)
    const next = isoDate && hm ? isoDate + 'T' + hm : ''
    lastEmitted.current = next
    onChangeRef.current(next)
  }

  // Open the native calendar when the user clicks the calendar icon.
  const openCalendar = () => {
    if (disabled) return
    const hidden = hiddenDateRef.current
    if (hidden) {
      hidden.value = dmyInputToIso(dateText) || ''
      hidden.showPicker?.()
    }
  }

  // Sync a date picked in the native calendar back to the text box and form.
  useEffect(() => {
    const hiddenDate = hiddenDateRef.current
    if (!hiddenDate) return
    const onDateChange = () => {
      if (hiddenDate.value) {
        const dmy = isoDateToDmyInput(hiddenDate.value)
        setDateText(dmy)
        emit(dmy, timeTextRef.current)
      }
    }
    hiddenDate.addEventListener('change', onDateChange)
    return () => hiddenDate.removeEventListener('change', onDateChange)
    // `emit` reads the latest values through refs, so bind the listener once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openPicker = () => {
    if (disabled) return
    // Initialize picker from current time value
    const currentHour = parseInt(timeText?.slice(0, 2) ?? '12', 10) || 12
    const currentMinute = parseInt(timeText?.slice(3, 5) ?? '0', 10) || 0
    const ampm = currentHour >= 12 ? 'PM' : 'AM'
    const hour12 = currentHour % 12 || 12
    setSelectedHour(hour12)
    setSelectedMinute(currentMinute)
    setSelectedAmPm(ampm)
    setTimePickerOpen(true)
  }

  const handleOk = () => {
    // Convert 12-hour to 24-hour format for API
    let h = selectedHour % 12
    if (selectedAmPm === 'PM') h += 12
    if (h === 24) h = 12  // midnight edge case
    const hm = String(h).padStart(2, '0') + ':' + String(selectedMinute).padStart(2, '0')
    setTimeText(hm)
    setConfirmedTime(hm)
    emit(dateText, hm)
    setTimePickerOpen(false)
  }

  const handleCancel = () => {
    setTimeText(confirmedTime)
    setTimePickerOpen(false)
  }

  // Close on Escape
  useEffect(() => {
    if (!timePickerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [timePickerOpen])

  // Close on click outside
  useEffect(() => {
    if (!timePickerOpen) return
    const onClick = (e: MouseEvent) => {
      const modal = document.querySelector('[role="dialog"]')
      if (modal && !modal.contains(e.target as Node)) {
        handleCancel()
      }
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [timePickerOpen])

  const hourOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  const minuteOptions = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]

  return (
    <span className={cx('inline-flex items-center gap-2', wrapperClassName)}>
      <div className="relative flex-1 min-w-0">
        <DateInput
          value={dmyInputToIso(dateText) ?? ''}
          onChange={(nextIso) => {
            const nextDmy = isoDateToDmyInput(nextIso)
            setDateText(nextDmy)
            emit(nextDmy, timeText)
          }}
          disabled={disabled}
          required={required}
          id={id ?? fieldId}
          aria-label={ariaLabel ? `${ariaLabel} — date` : 'Date'}
          className={cx('pr-10', className)}
        />
        <button
          type="button"
          onClick={openCalendar}
          disabled={disabled}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          aria-label="Open calendar"
          tabIndex={-1}
        >
          <CalendarDays className="size-4" />
        </button>
        <input
          ref={hiddenDateRef}
          type="date"
          className="absolute opacity-0 pointer-events-none w-0 h-0"
          tabIndex={-1}
          aria-hidden="true"
        />
      </div>
      <div className="relative w-[6.5rem] shrink-0">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          placeholder="HH:MM"
          title="Time format: HH:MM (24-hour)"
          aria-label={ariaLabel ? `${ariaLabel} — time (HH:MM, 24-hour)` : 'Time (HH:MM, 24-hour)'}
          disabled={disabled}
          required={required}
          value={timeText}
          onChange={(e) => {
            setTimeText(e.target.value)
            setConfirmedTime(e.target.value)
            emit(dateText, e.target.value)
          }}
          onBlur={() => {
            const hm = timeInputToHm(timeText)
            if (hm) setTimeText(hm)
          }}
          className={cx(inputClass, 'w-[6.5rem] shrink-0 text-center pr-8', className)}
        />
        <button
          type="button"
          onClick={openPicker}
          disabled={disabled}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          aria-label="Open time picker"
          tabIndex={-1}
        >
          <Clock className="size-4" />
        </button>
      </div>
      <input type="hidden" name={name ? `${name}-date` : undefined} value={dmyInputToIso(dateText) || ''} />
      <input type="hidden" name={name ? `${name}-time` : undefined} value={timeInputToHm(timeText) || ''} />
      {timePickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-fg/30 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Time picker">
          <div className="w-full max-w-[300px] rounded-dialog bg-surface p-6 shadow-dialog">
            <div className="mb-4 text-center">
              <p className="text-sm font-medium uppercase tracking-[0.1em] text-faint">Select time</p>
              <p className="mt-2 text-3xl font-bold leading-none tabular-nums text-fg">
                {selectedHour}:{String(selectedMinute).padStart(2, '0')} {selectedAmPm}
              </p>
            </div>
            <div className="mb-4">
              <p className="text-xs font-semibold uppercase tracking-[0.05em] text-faint">Hour</p>
              <div className="grid grid-cols-6 gap-1">
                {hourOptions.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setSelectedHour(h)}
                    className={cx('rounded py-2 text-center text-base font-medium transition-colors', selectedHour === h ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-fg hover:bg-raised')}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>
            <div className="mb-4">
              <p className="text-xs font-semibold uppercase tracking-[0.05em] text-faint">Minute</p>
              <div className="grid grid-cols-6 gap-1">
                {minuteOptions.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedMinute(m)}
                    className={cx('rounded py-2 text-center text-base font-medium transition-colors', selectedMinute === m ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-fg hover:bg-raised')}
                  >
                    {String(m).padStart(2, '0')}
                  </button>
                ))}
              </div>
            </div>
            <div className="mb-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedAmPm('AM')}
                className="rounded px-4 py-2 text-base font-medium transition-colors"
                style={{ backgroundColor: selectedAmPm === 'AM' ? 'var(--color-accent)' : 'transparent', color: selectedAmPm === 'AM' ? 'var(--color-accent-ink)' : 'inherit' }}
              >
                AM
              </button>
              <button
                type="button"
                onClick={() => setSelectedAmPm('PM')}
                className="rounded px-4 py-2 text-base font-medium transition-colors"
                style={{ backgroundColor: selectedAmPm === 'PM' ? 'var(--color-accent)' : 'transparent', color: selectedAmPm === 'PM' ? 'var(--color-accent-ink)' : 'inherit' }}
              >
                PM
              </button>
            </div>
            <div className="mb-6 flex justify-between">
              <button
                type="button"
                onClick={handleCancel}
                className="rounded border border-line bg-surface px-6 py-4 text-base font-medium text-fg transition-colors hover:bg-surface-2"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleOk}
                className="rounded bg-accent text-white text-base font-medium px-6 py-4 hover:bg-accent-2 transition-colors"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  )
}