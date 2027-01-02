import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'

import {
  dmyInputToIso,
  isoDateToDmyInput,
  isoMonthToMyInput,
  myInputToIsoMonth,
  timeInputToHm,
} from '../../shared/date'
import { CalendarDays, Clock } from 'lucide-react'
import { cx } from '../lib/cx'
import { inputClass, useFieldId } from './ui'

/**
 * Date boxes that always show and read DD/MM/YYYY (Day/Month/Year), whatever
 * the browser or computer locale is. Each box still gives the app the same
 * stored value as a native date input did: YYYY-MM-DD for DateInput,
 * YYYY-MM-DDTHH:mm for DateTimeInput and YYYY-MM for MonthInput.
 */

const DATE_HINT = 'Date format: DD/MM/YYYY (Day/Month/Year)'
const TIME_HINT = 'Time format: HH:MM (24-hour)'
const invalidClass = 'border-danger focus:border-danger focus:ring-danger/15'

function useMirroredText(value: string, format: (value: string) => string) {
  const [text, setText] = useState(() => format(value))
  const lastEmitted = useRef(value)
  useEffect(() => {
    // Only take an outside change (load, reset) — never overwrite what is being typed.
    if (value !== lastEmitted.current) {
      lastEmitted.current = value
      setText(format(value))
    }
  }, [value, format])
  return { text, setText, lastEmitted }
}

export type DateInputProps = Omit<
  ComponentPropsWithoutRef<'input'>,
  'value' | 'onChange' | 'type' | 'placeholder' | 'defaultValue'
> & {
  value: string
  onChange: (iso: string) => void
}

export function DateInput({ value, onChange, className, id, ...rest }: DateInputProps) {
  const fieldId = useFieldId()
  const ref = useRef<HTMLInputElement>(null)
  const { text, setText, lastEmitted } = useMirroredText(value, isoDateToDmyInput)
  const invalid = text.trim() !== '' && dmyInputToIso(text) === null

  useEffect(() => {
    ref.current?.setCustomValidity(invalid ? 'Use the date format DD/MM/YYYY, for example 31/12/2026.' : '')
  }, [invalid])

  return (
    <input
      {...rest}
      ref={ref}
      id={id ?? fieldId}
      type="text"
      inputMode="text"
      autoComplete="off"
      spellCheck={false}
      placeholder="DD/MM/YYYY"
      title={DATE_HINT}
      aria-label={rest['aria-label'] ?? undefined}
      value={text}
      onChange={(event) => {
        const raw = event.target.value
        setText(raw)
        const iso = dmyInputToIso(raw)
        const next = raw.trim() === '' ? '' : iso ?? ''
        lastEmitted.current = next
        onChange(next)
      }}
      onBlur={(event) => {
        const iso = dmyInputToIso(text)
        if (iso) setText(isoDateToDmyInput(iso))
        rest.onBlur?.(event)
      }}
      aria-invalid={invalid || undefined}
      className={cx(inputClass, invalid && invalidClass, className)}
    />
  )
}

export type DateTimeInputProps = {
  value: string
  onChange: (isoLocal: string) => void
  disabled?: boolean
  required?: boolean
  name?: string
  id?: string
  /** Applied to both boxes. */
  className?: string
  /** Applied to the row that holds the date and time boxes. */
  wrapperClassName?: string
  'aria-label'?: string
}

function splitDateTime(value: string): { date: string; time: string } {
  const [datePart = '', timePart = ''] = String(value ?? '').split('T')
  return { date: isoDateToDmyInput(datePart), time: timeInputToHm(timePart.slice(0, 5)) ?? timePart.slice(0, 5) }
}

export function DateTimeInput({
  value,
  onChange,
  disabled,
  required,
  name,
  id,
  className,
  wrapperClassName,
  'aria-label': ariaLabel,
}: DateTimeInputProps) {
  const fieldId = useFieldId()
  const dateRef = useRef<HTMLInputElement>(null)
  const timeRef = useRef<HTMLInputElement>(null)
  const hiddenDateRef = useRef<HTMLInputElement>(null)
  const hiddenTimeRef = useRef<HTMLInputElement>(null)
  const shown = splitDateTime(value)
  const [dateText, setDateText] = useState(shown.date)
  const [timeText, setTimeText] = useState(shown.time)
  const lastEmitted = useRef(value)

  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value
      const next = splitDateTime(value)
      setDateText(next.date)
      setTimeText(next.time)
    }
  }, [value])

  const emit = (nextDate: string, nextTime: string) => {
    const isoDate = dmyInputToIso(nextDate)
    const hm = timeInputToHm(nextTime)
    const next = isoDate && hm ? `${isoDate}T${hm}` : ''
    lastEmitted.current = next
    onChange(next)
  }

  // Open the native calendar or time picker when the user clicks the icon
  const openCalendar = () => {
    const hidden = hiddenDateRef.current
    if (hidden) {
      hidden.value = dmyInputToIso(dateText) || ''
      hidden.showPicker?.()
    }
  }
  const openTimePicker = () => {
    const hidden = hiddenTimeRef.current
    if (hidden) {
      hidden.value = timeInputToHm(timeText) || ''
      hidden.showPicker?.()
    }
  }

  // Sync native picker changes back to the text inputs
  useEffect(() => {
    const hiddenDate = hiddenDateRef.current
    const hiddenTime = hiddenTimeRef.current
    if (!hiddenDate || !hiddenTime) return
    const onDateChange = () => {
      if (hiddenDate.value) {
        const dmy = isoDateToDmyInput(hiddenDate.value)
        setDateText(dmy)
        emit(dmy, timeText)
      }
    }
    const onTimeChange = () => {
      if (hiddenTime.value) {
        const hm = timeInputToHm(hiddenTime.value)
        if (hm) {
          setTimeText(hm)
          emit(dateText, hm)
        }
      }
    }
    hiddenDate.addEventListener('change', onDateChange)
    hiddenTime.addEventListener('change', onTimeChange)
    return () => {
      hiddenDate.removeEventListener('change', onDateChange)
      hiddenTime.removeEventListener('change', onTimeChange)
    }
  }, [dateText, timeText])

  const dateInvalid = dateText.trim() !== '' && dmyInputToIso(dateText) === null
  const timeInvalid = timeText.trim() !== '' && timeInputToHm(timeText) === null
  const timeMissing = dateText.trim() !== '' && timeText.trim() === ''

  useEffect(() => {
    dateRef.current?.setCustomValidity(dateInvalid ? 'Use the date format DD/MM/YYYY, for example 31/12/2026.' : '')
  }, [dateInvalid])
  useEffect(() => {
    timeRef.current?.setCustomValidity(
      timeInvalid ? 'Use the time format HH:MM, for example 06:30.' : timeMissing ? 'Enter the time as HH:MM.' : '',
    )
  }, [timeInvalid, timeMissing])

  return (
    <span className={cx('flex min-w-0 items-center gap-2', wrapperClassName)}>
      <div className="relative flex-1 min-w-0">
        <input
          ref={dateRef}
          id={id ?? fieldId}
          name={name}
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="DD/MM/YYYY"
          title={DATE_HINT}
          aria-label={ariaLabel ? `${ariaLabel} — date (DD/MM/YYYY)` : 'Date (DD/MM/YYYY)'}
          disabled={disabled}
          required={required}
          value={dateText}
          onChange={(event) => {
            setDateText(event.target.value)
            emit(event.target.value, timeText)
          }}
          onBlur={() => {
            const iso = dmyInputToIso(dateText)
            if (iso) setDateText(isoDateToDmyInput(iso))
          }}
          aria-invalid={dateInvalid || undefined}
          className={cx(inputClass, 'min-w-[8.5rem] flex-1 pr-10', dateInvalid && invalidClass, className)}
        />
        <button
          type="button"
          onClick={openCalendar}
          disabled={disabled}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition-colors"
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
      <div className="relative w-[5.5rem] shrink-0">
        <input
          ref={timeRef}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          placeholder="HH:MM"
          title={TIME_HINT}
          aria-label={ariaLabel ? `${ariaLabel} — time (HH:MM, 24-hour)` : 'Time (HH:MM, 24-hour)'}
          disabled={disabled}
          required={required}
          value={timeText}
          onChange={(event) => {
            setTimeText(event.target.value)
            emit(dateText, event.target.value)
          }}
          onBlur={() => {
            const hm = timeInputToHm(timeText)
            if (hm) setTimeText(hm)
          }}
          aria-invalid={timeInvalid || undefined}
          className={cx(inputClass, 'w-[5.5rem] shrink-0 text-center pr-8', timeInvalid && invalidClass, className)}
        />
        <button
          type="button"
          onClick={openTimePicker}
          disabled={disabled}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition-colors"
          aria-label="Open time picker"
          tabIndex={-1}
        >
          <Clock className="size-4" />
        </button>
        <input
          ref={hiddenTimeRef}
          type="time"
          className="absolute opacity-0 pointer-events-none w-0 h-0"
          tabIndex={-1}
          aria-hidden="true"
        />
      </div>
    </span>
  )
}

export type MonthInputProps = Omit<
  ComponentPropsWithoutRef<'input'>,
  'value' | 'onChange' | 'type' | 'placeholder' | 'defaultValue'
> & {
  value: string
  onChange: (isoMonth: string) => void
}

export function MonthInput({ value, onChange, className, id, ...rest }: MonthInputProps) {
  const fieldId = useFieldId()
  const ref = useRef<HTMLInputElement>(null)
  const { text, setText, lastEmitted } = useMirroredText(value, isoMonthToMyInput)
  const invalid = text.trim() !== '' && myInputToIsoMonth(text) === null

  useEffect(() => {
    ref.current?.setCustomValidity(invalid ? 'Use the month format MM/YYYY, for example 12/2026.' : '')
  }, [invalid])

  return (
    <input
      {...rest}
      ref={ref}
      id={id ?? fieldId}
      type="text"
      inputMode="text"
      autoComplete="off"
      spellCheck={false}
      placeholder="MM/YYYY"
      title="Month format: MM/YYYY (Month/Year)"
      value={text}
      onChange={(event) => {
        const raw = event.target.value
        setText(raw)
        const iso = myInputToIsoMonth(raw)
        const next = raw.trim() === '' ? '' : iso ?? ''
        lastEmitted.current = next
        onChange(next)
      }}
      onBlur={(event) => {
        const iso = myInputToIsoMonth(text)
        if (iso) setText(isoMonthToMyInput(iso))
        rest.onBlur?.(event)
      }}
      aria-invalid={invalid || undefined}
      className={cx(inputClass, invalid && invalidClass, className)}
    />
  )
}
