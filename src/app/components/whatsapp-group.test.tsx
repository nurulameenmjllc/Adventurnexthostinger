// The WhatsApp group dialog must report the change that was sent: saving a
// link shows "saved", and removing it shows "removed".
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  api: vi.fn(async (_url: string, _init?: unknown) => ({ ok: true })),
  clicks: new Map<string, () => void>(),
  pending: [] as Promise<unknown>[],
}))

vi.mock('../lib/api', () => ({
  api: mocks.api,
  useApiMutation: (
    run: (input: unknown) => Promise<unknown>,
    _invalidates: string[],
    options?: { onSuccess?: (result: unknown, input: unknown) => void; onError?: (error: Error, input: unknown) => void },
  ) => ({
    mutate: (input: unknown) => {
      const promise = Promise.resolve(run(input)).then(
        (result) => options?.onSuccess?.(result, input),
        (error: Error) => options?.onError?.(error, input),
      )
      mocks.pending.push(promise)
    },
    isPending: false,
    error: null,
  }),
}))

vi.mock('./ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ui')>()
  const React = await import('react')
  return {
    ...actual,
    useToast: () => mocks.toast,
    Button: (props: { children?: unknown; onClick?: () => void }) => {
      if (typeof props.children === 'string' && props.onClick) mocks.clicks.set(props.children, props.onClick)
      return React.createElement(actual.Button, props as never)
    },
  }
})

import { WhatsAppGroupDialog } from './whatsapp-group'

const LINK = 'https://chat.whatsapp.com/AbCdEf123456'

const trip = {
  id: 'trip-1',
  title: 'Wadi Shawka loop',
  meetAt: Date.UTC(2026, 11, 26, 4, 0),
  timezone: 'Asia/Dubai',
  meetingPoint: 'Wadi Shawka parking',
  details: 'Easy loop.',
  pace: 'steady' as const,
  trail: { id: 'trail-1', name: 'Wadi Shawka', difficulty: 'easy' as const, distanceKm: 5, elevationM: 100, durationMin: 120 },
}

function renderDialog(currentUrl: string | null) {
  mocks.clicks.clear()
  const onClose = vi.fn()
  renderToString(<WhatsAppGroupDialog trip={trip} currentUrl={currentUrl} onClose={onClose} />)
  return { onClose }
}

async function click(label: string) {
  mocks.clicks.get(label)?.()
  await Promise.all(mocks.pending)
}

beforeEach(() => {
  mocks.toast.mockClear()
  mocks.api.mockClear()
  mocks.pending.length = 0
})

describe('WhatsAppGroupDialog', () => {
  it('shows "saved" after saving a link', async () => {
    const { onClose } = renderDialog(LINK)
    await click('Save link')

    expect(mocks.api).toHaveBeenCalledWith('/trips/trip-1', { method: 'PATCH', json: { whatsappUrl: LINK } })
    expect(mocks.toast).toHaveBeenCalledWith('WhatsApp group link saved')
    expect(onClose).toHaveBeenCalled()
  })

  it('shows "removed" after removing a link', async () => {
    const { onClose } = renderDialog(LINK)
    await click('Remove invitation link')

    expect(mocks.api).toHaveBeenCalledWith('/trips/trip-1', { method: 'PATCH', json: { whatsappUrl: null } })
    expect(mocks.toast).toHaveBeenCalledWith('WhatsApp group link removed')
    expect(onClose).toHaveBeenCalled()
  })
})
