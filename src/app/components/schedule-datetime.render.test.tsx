// Render test for the scheduled hike date field.
// The saved hike date must show as DD/MM/YYYY, and the calendar button must exist.
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ScheduleDateTimeInput } from './schedule-datetime'

describe('ScheduleDateTimeInput date field', () => {
  it('shows the saved date as DD/MM/YYYY and keeps its time', () => {
    const html = renderToString(
      <ScheduleDateTimeInput value="2026-12-31T06:30" onChange={() => {}} name="when" />,
    )
    expect(html).toContain('value="31/12/2026"')
    expect(html).toContain('value="06:30"')
    expect(html).toContain('Open calendar')
  })

  it('opens with a calendar date input for the current date', () => {
    const html = renderToString(
      <ScheduleDateTimeInput value="2026-12-31T06:30" onChange={() => {}} />,
    )
    expect(html).toContain('type="date"')
    expect(html).toContain('Open calendar')
  })
})
