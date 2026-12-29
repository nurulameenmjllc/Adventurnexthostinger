// The site shell must render one notification bell per responsive layout for
// every role, never separate hiker and admin bells at the same time.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  me: null as unknown,
  adminSummaryEnabled: [] as boolean[],
  adminCentreEnabled: [] as boolean[],
}))

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    useMe: () => ({ data: mocks.me }),
    useSiteContent: () => ({ data: undefined }),
    useMemberNotifications: () => ({ data: { items: [] } }),
    useMemberUnreadCount: () => ({ data: { count: 0 } }),
    useAdminRequestSummary: (enabled: boolean) => {
      mocks.adminSummaryEnabled.push(enabled)
      return { data: { pendingCount: 0 } }
    },
    useAdminRequestCentre: (enabled: boolean) => {
      mocks.adminCentreEnabled.push(enabled)
      return { data: { items: [], notifications: [] } }
    },
    markAdminNotificationRead: vi.fn(async () => ({ ok: true })),
    markMemberNotificationRead: vi.fn(async () => ({ ok: true })),
    markAllMemberNotificationsRead: vi.fn(async () => ({ ok: true })),
  }
})

vi.mock('./ThemeToggle', () => ({ ThemeToggle: () => null }))
vi.mock('./undertaking', () => ({ UndertakingPrompt: () => null }))
vi.mock('./NotificationPopup', () => ({ NotificationPopup: () => null }))

import { Shell } from './Shell'

function member(isAdmin: boolean, isMasterAdmin: boolean) {
  return {
    user: { sub: isAdmin ? 'admin-sub' : 'member-sub', isAdmin, isMasterAdmin },
    hiker: {
      sub: isAdmin ? 'admin-sub' : 'member-sub',
      name: isAdmin ? 'Admin User' : 'Hiker User',
      hue: 140,
      registrationComplete: true,
      gender: 'male',
      hikingYears: null,
      picture: null,
    },
    capabilities: { auth: 'local' },
  }
}

function renderShell(me: ReturnType<typeof member>) {
  mocks.me = me
  mocks.adminSummaryEnabled.length = 0
  mocks.adminCentreEnabled.length = 0
  const queryClient = new QueryClient()
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/']}>
        <Shell />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function bellCount(markup: string) {
  return (markup.match(/aria-label="(?:Requests and notifications|Notifications)/g) ?? []).length
}

describe('Shell notification bell', () => {
  it('renders one bell per layout for an ordinary hiker', () => {
    const markup = renderShell(member(false, false))
    expect(bellCount(markup)).toBe(2)
    expect(mocks.adminSummaryEnabled.every((enabled) => !enabled)).toBe(true)
  })

  it('renders one bell per layout for an admin and enables admin data', () => {
    const markup = renderShell(member(true, false))
    expect(bellCount(markup)).toBe(2)
    expect(mocks.adminSummaryEnabled.some((enabled) => enabled)).toBe(true)
  })

  it('renders one bell per layout for a master admin', () => {
    const markup = renderShell(member(true, true))
    expect(bellCount(markup)).toBe(2)
    expect(mocks.adminSummaryEnabled.some((enabled) => enabled)).toBe(true)
  })
})
