import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { DuplicateGroup } from '../../shared/trip-duplicates'
import type { ManifestPerson, ManifestTrip } from '../../shared/manifest'
import type { SafetyReviewData } from '../../shared/safety-review'
import type {
  EquipmentStatus,
  LeaderDashboard,
  LeaderHikeSummary,
} from '../../shared/leader'
import type { SocialFeed } from '../../shared/social'
import { tripsQueryString, type TripsQuery } from '../../shared/trips-query'
import { DEFAULT_SITE_CONTENT, type SiteContent } from '../../shared/site-content'
import {
  DEFAULT_REGISTRATION_STATE,
  type RegistrationFormConfig,
  type RegistrationFormState,
} from '../../shared/registration-form'
import type {
  ArchiveEntry,
  GalleryData,
  GalleryPhoto,
  HomeData,
  HikerProfile,
  HikerWithStats,
  HistoricalRecord,
  LogEntry,
  Me,
  PassportAdminMember,
  PassportBadge,
  PassportData,
  PassportRuleView,
  PassportShareSettings,
  PassportSharedView,
  ReviewsData,
  ReviewsDiagnostics,
  RideOffer,
  Trail,
  TrailDetail,
  TrailMarking,
  TrailType,
  UaeEmirate,
  Trip,
  TripCategory,
  TripDetail,
  TripScope,
} from '../../shared/types'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...rest,
    headers: {
      accept: 'application/json',
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(rest.headers ?? {}),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  if (!response.ok) {
    let message = response.statusText
    let code: string | undefined
    try {
      const body = (await response.json()) as { error?: string; message?: string }
      message = body.message ?? body.error ?? message
      code = body.error
    } catch {
      /* no body */
    }
    throw new ApiError(response.status, message, code)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

// Queries

// A session check that never answers would leave the gate on its spinner for
// ever, so give up after this long and let the app fall through to sign-in.
export const SESSION_TIMEOUT_MS = 180_000

function sessionSignal(signal: AbortSignal | undefined) {
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new DOMException('The session check timed out.', 'TimeoutError')),
    SESSION_TIMEOUT_MS,
  )
  const forward = () => controller.abort(signal?.reason)
  if (signal) {
    if (signal.aborted) forward()
    else signal.addEventListener('abort', forward, { once: true })
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forward)
    },
  }
}

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: async ({ signal }) => {
      const session = sessionSignal(signal)
      try {
        return await api<Me>('/me', { signal: session.signal })
    } finally {
        session.cleanup()
      }
    },
    retry: false,
    staleTime: 300_000,
  })

// Admin notifications: only fetched for admins/master admins.
export interface AdminNotification {
  id: string
  type: string
  title: string
  body: string | null
  link: string | null
  readAt: number | null
  createdAt: number
}

export interface AdminNotificationsResponse {
  items: AdminNotification[]
}

export const useAdminNotifications = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'notifications'],
    queryFn: () => api<AdminNotificationsResponse>('/notifications'),
    enabled,
    retry: false,
    // The full list loads only when the bell panel is open.
    staleTime: 0,
  })

export const useAdminUnreadCount = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'notifications', 'unread-count'],
    queryFn: () => api<{ count: number }>('/notifications/unread-count'),
    enabled,
    retry: false,
    // One small count check every 3 minutes is enough for the badge.
    refetchInterval: 180_000,
    staleTime: 120_000,
  })
// The home screen holds the next hike, the club totals and the latest news.
// They move slowly, and the server already serves them fresh to a request; a
// minute of client cache stops a member who taps between pages from paying for
// the same answer again.
export const useHome = () =>
  useQuery({ queryKey: ['home'], queryFn: () => api<HomeData>('/community'), staleTime: 60_000 })

export interface TrailsQuery {
  q?: string
  difficulty?: string
  region?: string
  sort?: 'popular' | 'name' | 'distance'
  /** Only trails with a Wikiloc recording, i.e. the ones showing the GPS badge. */
  gps?: boolean
  /** Only trails whose trailhead needs this kind of vehicle access. */
  fourByFour?: 'required' | 'not-required'
  /** Loop, out and back, or point to point. */
  trailType?: TrailType
  /** Trails inside one emirate. */
  emirate?: UaeEmirate
  /** Only trails the club marked as suitable for families. */
  familyFriendly?: boolean
  /** Only waymarked, or only unmarked, routes. */
  marking?: TrailMarking
}

export const useTrails = (query: TrailsQuery = {}) =>
  useQuery({
    queryKey: ['trails', query],
    queryFn: () => {
      const params = new URLSearchParams()
      if (query.q) params.set('q', query.q)
      if (query.difficulty) params.set('difficulty', query.difficulty)
      if (query.region) params.set('region', query.region)
      if (query.sort) params.set('sort', query.sort)
      if (query.gps) params.set('gps', '1')
      if (query.fourByFour) params.set('fourByFour', query.fourByFour)
      if (query.trailType) params.set('trailType', query.trailType)
      if (query.emirate) params.set('emirate', query.emirate)
      if (query.familyFriendly) params.set('familyFriendly', '1')
      if (query.marking) params.set('marking', query.marking)
      return api<{ items: Trail[]; regions: string[] }>(`/trails?${params}`)
    },
    placeholderData: (previous) => previous,
    // The trail library changes only when an admin edits it, and an edit
    // invalidates this query. While a member filters the list, a filter they
    // return to is answered from memory instead of a new request.
    staleTime: 5 * 60_000,
  })

export const useTrail = (id: string | undefined) =>
  useQuery({
    queryKey: ['trail', id],
    queryFn: () => api<TrailDetail>(`/trails/${id}`),
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
  })

export type { TripsQuery }

export interface TripsPage {
  items: Trip[]
  /** Collapsed "Historical record" series on the Past tab, one per trail and weekday. */
  records: HistoricalRecord[]
  /** The page in reading order: real hikes and historical records interleaved. */
  order: ArchiveEntry[]
  counts?: Record<TripScope, number>
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  years: number[]
}

export const useTrips = (query: TripsQuery = {}) =>
  useQuery({
    queryKey: ['trips', query],
    queryFn: () => {
      const search = tripsQueryString(query)
      return api<TripsPage>(search ? `/trips?${search}` : '/trips')
    },
    placeholderData: (previous) => previous,
    // A hike that someone just joined is invalidated by that action, so the
    // list may keep its copy for a minute without hiding the change.
    staleTime: 60_000,
  })

export const useTrip = (id: string | undefined) =>
  useQuery({
    queryKey: ['trip', id],
    queryFn: () => api<TripDetail>(`/trips/${id}`),
    enabled: Boolean(id),
  })

// Member pages read these through the guarded /api/public/* routes, which now
// require a finished registration like every other member call.
export type PublicSchedulePage = {
  items: Trip[]
  /** Collapsed "Historical record" series on the Past tab, one per trail and weekday. */
  records: HistoricalRecord[]
  /** The page in reading order: real hikes and historical records interleaved. */
  order: ArchiveEntry[]
  counts: { upcoming: number; past: number }
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  years: number[]
}

/** The schedule as a visitor sees it: upcoming hikes and the past archive, paged. */
export const usePublicSchedule = (params: {
  scope: 'upcoming' | 'past'
  category: TripCategory
  year?: number
  page: number
}) =>
  useQuery({
    queryKey: ['public', 'schedule', params.category, params.scope, params.year ?? null, params.page],
    queryFn: () => {
      const search = new URLSearchParams({ scope: params.scope, category: params.category, page: String(params.page) })
      if (params.year) search.set('year', String(params.year))
      return api<PublicSchedulePage>(`/public/schedule?${search.toString()}`)
    },
    staleTime: 60_000,
  })

export const usePublicTrail = (id: string | undefined) =>
  useQuery({
    queryKey: ['public', 'trail', id],
    queryFn: () => api<{ trail: Trail; trips: Trip[] }>(`/public/trails/${encodeURIComponent(id ?? '')}`),
    enabled: Boolean(id),
    retry: false,
  })

// Leader-only. The server refuses anyone who is not the hike's organiser or the
// master admin, so a 403 here is expected for ordinary members.
export const useTripManifest = (id: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['trip-manifest', id],
    queryFn: () => api<{ trip: ManifestTrip; people: ManifestPerson[] }>(`/trips/${id}/manifest`),
    enabled: Boolean(id) && enabled,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })

// Master-only. Every listing is a real hike the detector thinks might be the same
// one as another; the merge keeps the RSVPs of both.
export const useDuplicateTrips = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'duplicate-trips'],
    queryFn: () => api<{ groups: DuplicateGroup[] }>('/admin/duplicate-trips'),
    enabled,
    retry: false,
  })

export const mergeDuplicateTrip = (drop: string, keep: string) =>
  api<{ ok: true; rsvpsMoved: number; rsvpsDuplicate: number; logsSkipped: number; photosMoved: number }>(
    `/admin/duplicate-trips/${encodeURIComponent(drop)}/merge-into/${encodeURIComponent(keep)}`,
    { method: 'POST' },
  )

// Master-only records backup. The file lives in the site's bucket; the browser
// copy is downloaded through the same authorization.
export interface BackupItem {
  name: string
  size: number
  uploaded: number
  source: string | null
}

export const useBackups = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'backups'],
    queryFn: () => api<{ items: BackupItem[] }>('/admin/backups'),
    enabled,
    retry: false,
  })

/** Image coverage, shared by export, dry run and restore: what the records point at,
 * what the bucket holds, and what the backup's own copy can put back. */
export interface BackupImages {
  referenced: number
  present: number
  recoverable: number
  missing: number
  missingKeys: string[]
  complete: boolean
}

export const createBackup = () =>
  api<{ ok: true; name: string; bytes: number; counts: Record<string, number>; images: BackupImages & { saved: number; copied: number; pending: number } }>(
    '/admin/backups',
    { method: 'POST' },
  )

/**
 * Restoring refuses when some images have no bytes anywhere, so the site cannot
 * come back with broken photos; the admin can still choose to restore the
 * records alone from the panel.
 */
export const restoreBackup = (name: string, options?: { allowBrokenImages?: boolean }) =>
  api<{ ok: true; restored: Record<string, number>; safetyCopy: string; verification: { countsMatch: boolean; currentCounts: Record<string, number>; backupCounts: Record<string, number>; images: BackupImages & { restored: number }; reconciliation: { logs: number; unlinked: number } } }>(
    `/admin/backups/${encodeURIComponent(name)}/restore`,
    { method: 'POST', json: { confirm: 'REPLACE', ...(options?.allowBrokenImages ? { allowBrokenImages: true } : {}) } },
  )

export const dryRunBackup = (name: string) =>
  api<{ ok: true; dryRun: true; preview: { name: string; images: BackupImages; reconciliation: { logs: number; unlinked: number } } }>(
    `/admin/backups/${encodeURIComponent(name)}/dry-run`,
  )

// Master-only reconciliation: rows that do not join a library trail. Read-only,
// so the master can see drift before choosing a repair.
export interface Reconciliation {
  summary: { logs: number; trailAscents: number; gap: number; tripsWithoutTrail: number }
  logs: { id: string; hikerSub: string; hiker: string; trailId: string | null; trailName: string; hikedOn: string }[]
  trips: { id: string; title: string; meetAt: number; organizer: string }[]
  limit: number
}

export const useReconciliation = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'reconciliation'],
    queryFn: () => api<Reconciliation>('/admin/reconciliation'),
    enabled,
    retry: false,
  })

// Master-only view of the trails the library is currently hiding, with the
// reason. Overriding restores a genuine route the filter suppressed.
export interface HiddenTrail {
  id: string
  name: string
  region: string
  reason: 'title' | 'trips' | 'both'
  tripCount: number
  socialTripCount: number
}

export const useHiddenTrails = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'hidden-trails'],
    queryFn: () => api<{ items: HiddenTrail[] }>('/admin/hidden-trails'),
    enabled,
    retry: false,
  })

export const restoreTrailToLibrary = (id: string) =>
  api<{ ok: true }>(`/admin/trails/${encodeURIComponent(id)}/show-in-library`, { method: 'POST' })

export const rehideTrail = (id: string) =>
  api<{ ok: true }>(`/admin/trails/${encodeURIComponent(id)}/show-in-library`, { method: 'DELETE' })

// Master-only audit log: recent master actions, newest first.
export interface AuditEntry {
  id: string
  createdAt: number
  actorSub: string | null
  actorEmail: string
  action: string
  targetType: string
  targetId: string
  targetLabel: string | null
  details: string | null
}

export const useAuditLog = (enabled: boolean, limit = 20) =>
  useQuery({
    queryKey: ['admin', 'audit', limit],
    queryFn: () => api<{ items: AuditEntry[] }>(`/admin/audit?limit=${limit}`),
    enabled,
    retry: false,
  })

/** Master admin only: hikes with an open closing checklist, incident or follow-up action. */
export const useSafetyReview = (enabled = false) =>
  useQuery({
    queryKey: ['admin', 'safety-review'],
    queryFn: () => api<SafetyReviewData>('/admin/safety-review'),
    enabled,
    retry: false,
  })

// Master-only bulk hike transfer. The import posts a CSV file; the export and the
// template are plain downloads, so the page links to them directly.
export interface HikeImportResult {
  ok: true
  rows: number
  imported: number
  duplicates: number
  invalid: number
  skipped: number
  trailsCreated: number
  errors: string[]
}

export const importHikesFromCsv = (file: File) => {
  const form = new FormData()
  form.append('file', file)
  return api<HikeImportResult>('/admin/hikes/import', { method: 'POST', body: form })
}

export const useHikeTransferHistory = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'hike-transfer-history'],
    queryFn: () => api<{ items: AuditEntry[] }>('/admin/hikes/import-history'),
    enabled,
    retry: false,
  })

// Master-only logbook repair: relink a hand-logged hike to a library trail, or
// remove a stray entry. The ordinary routes are owner-only by design.
export const relinkLog = (id: string, body: { trailId: string }) =>
  api<{ ok: true; log: { id: string; hiker: string; before: { trailId: string | null; trailName: string }; after: { trailId: string; trailName: string } }; trip: { id: string; before: string | null; after: string } | null }>(
    `/admin/logs/${encodeURIComponent(id)}/relink`,
    { method: 'PATCH', json: body },
  )

export const deleteLogAdmin = (id: string) =>
  api<{ ok: true }>(`/admin/logs/${encodeURIComponent(id)}`, { method: 'DELETE' })

/** The hiker directory. */
export const useHikers = (q = '') =>
  useQuery({
    queryKey: ['hikers', q],
    queryFn: () =>
      api<{ items: HikerWithStats[] }>(
        `/hikers?q=${encodeURIComponent(q)}`,
      ),
    placeholderData: (previous) => previous,
  })

export const useHiker = (sub: string | undefined) =>
  useQuery({
    queryKey: ['hiker', sub],
    queryFn: () => api<HikerProfile>(`/hikers/${sub}`),
    enabled: Boolean(sub),
  })

// With no sub this is the signed-in member's own logbook, which is the only
// way the Logbook page asks for it — so the query must not be gated on `sub`.
export const useLogs = (sub?: string) =>
  useQuery({
    queryKey: sub ? ['logs', sub] : ['logs'],
    queryFn: () => api<{ items: LogEntry[] }>(sub ? `/hikers/${encodeURIComponent(sub)}/logs` : '/logs'),
  })

// These two are admin-only on the server, so they stay disabled for everyone
// else instead of firing requests that would come back 403.
export function useMemberLogs(sub: string, enabled = false) {
  return useQuery({
    queryKey: ['memberLogs', sub],
    queryFn: () => api<{ items: LogEntry[] }>(`/hikers/${encodeURIComponent(sub)}/logs`),
    enabled: enabled && Boolean(sub),
  })
}

export function useMemberPastTrips(sub: string, enabled = false) {
  return useQuery({
    queryKey: ['memberPastTrips', sub],
    queryFn: () => api<{ items: Trip[] }>(`/hikers/${encodeURIComponent(sub)}/trips`),
    enabled: enabled && Boolean(sub),
  })
}

/** Master admin: edit any hiker's profile and safety details. */
/** Ask the master admin to credit this past group hike to your profile. */
export async function claimPastHike(tripId: string): Promise<void> {
  await api(`/trips/${encodeURIComponent(tripId)}/claim`, { method: 'POST', json: {} })
}

/** Mark that you were on this hike. One mark per member; a repeat tap keeps the first time. */
export async function markAttendance(tripId: string): Promise<{ ok: boolean; myAttendance: boolean; createdAt: number }> {
  return api(`/trips/${encodeURIComponent(tripId)}/attendance`, { method: 'POST', json: {} })
}

/** Undo your own mark. */
export async function unmarkAttendance(tripId: string): Promise<{ ok: boolean; myAttendance: boolean }> {
  return api(`/trips/${encodeURIComponent(tripId)}/attendance`, { method: 'DELETE' })
}

/** Organiser or admin: hand a freed place to a hiker on this hike's waitlist. */
export async function promoteWaitingHiker(tripId: string, hikerSub: string): Promise<void> {
  await api(`/admin/${encodeURIComponent(tripId)}/promote-waiting`, { method: 'POST', json: { hikerSub } })
}

/** A waiting hiker offered a freed place: claim it before the window closes. */
export async function claimWaitlistPlace(tripId: string): Promise<void> {
  await api(`/trips/${encodeURIComponent(tripId)}/waitlist/claim`, { method: 'POST', json: {} })
}

/** Organiser or admin: mark the whole group back safely after the hike. */
export async function markTripSafe(tripId: string): Promise<{ ok: boolean; safeAt: number }> {
  return api(`/trips/${encodeURIComponent(tripId)}/check-in`, { method: 'POST', json: {} })
}

/** Organiser or admin: mark a finished hike completed, or reopen it. Reopening
 * hides "I Was on This Hike" again but keeps every attendance mark. */
export async function setTripCompleted(tripId: string, completed: boolean): Promise<{ ok: boolean; completedAt: number | null }> {
  return api(`/trips/${encodeURIComponent(tripId)}/complete`, { method: 'POST', json: { completed } })
}

/** Organiser/admin: save the leader's closing checklist. */
export function saveHikeClosing(
  tripId: string,
  input: {
    allAccounted: boolean
    outcome: 'completed' | 'stopped_early'
    incidents: boolean
    incidentNotes?: string
    followUp: boolean
    followUpNotes?: string
    accountedNote?: string
  },
) {
  return api<{ closing: unknown }>(`/trips/${encodeURIComponent(tripId)}/closing`, { method: 'PUT', json: input })
}

/** Organiser/admin: mark one participant at the meeting point. */
export function setGateStatus(tripId: string, sub: string, gate: 'cleared' | 'equipment_issue' | 'absent' | 'refused') {
  return api<{ ok: boolean; status: string; gateStatus: string | null }>(
    `/trips/${encodeURIComponent(tripId)}/gate/${encodeURIComponent(sub)}`,
    { method: 'PATCH', json: { gate } },
  )
}

/** Organiser/admin: propose the hike-specific alternative supervision record. */
export async function proposeAlternativeSupervision(tripId: string, input: { reason: string; supervisorName: string; supervisorRole?: string | null; supervisorSub?: string | null; ageAppropriateness: string; confirmAppropriate: boolean }): Promise<{ ok: boolean; status: string }> {
  return api(`/trips/${encodeURIComponent(tripId)}/alternative-supervision`, { method: 'POST', json: input })
}

/** Organiser/admin: approve (after parent consent), reject or revoke the alternative record. */
export async function decideAlternativeSupervision(tripId: string, action: 'approve' | 'reject' | 'revoke'): Promise<{ ok: boolean; status: string }> {
  return api(`/trips/${encodeURIComponent(tripId)}/alternative-supervision`, { method: 'PATCH', json: { action } })
}

/** Organiser/admin: (re)send the hike-specific parent consent link for one Junior Hiker. */
export async function sendAlternativeConsentLink(tripId: string, hikerSub: string): Promise<{ ok: boolean; sent: boolean }> {
  return api(`/trips/${encodeURIComponent(tripId)}/alternative-supervision/consent-link`, { method: 'POST', json: { hikerSub } })
}

/** Master admin: accept or reject a hiker's past-hike attendance request. */
export async function reviewTripClaim(tripId: string, sub: string, status: 'accepted' | 'rejected'): Promise<void> {
  await api(`/trips/${encodeURIComponent(tripId)}/claims/${encodeURIComponent(sub)}`, { method: 'PATCH', json: { status } })
}

export async function adminUpdateHiker(sub: string, input: Record<string, unknown>): Promise<void> {
  await api(`/hikers/${encodeURIComponent(sub)}`, { method: 'PATCH', json: input })
}

/** Master admin: delete a hiker together with their logs, sign-ups and files. */
export async function adminDeleteHiker(sub: string): Promise<void> {
  await api(`/hikers/${encodeURIComponent(sub)}`, { method: 'DELETE' })
}

export type MissingEmergencyItem = {
  sub: string
  name: string
  homeBase: string | null
  emergencyName: string
  emergencyPhone: string
  emergencyRelation: string
  isMissingName: boolean
  isMissingPhone: boolean
}

/** Master admin only: hikers whose safety record lacks an emergency contact. */
export function useMissingEmergency(enabled = false) {
  return useQuery({
    queryKey: ['admin', 'missing-emergency'],
    queryFn: () => api<{ items: MissingEmergencyItem[] }>('/hikers/admin/missing-emergency'),
    enabled,
  })
}

export type MissingGenderItem = { sub: string; name: string; homeBase: string | null }

/** Master admin only: members who have not set a gender on their profile. */
export function useMissingGender(enabled = false) {
  return useQuery({
    queryKey: ['admin', 'missing-gender'],
    queryFn: () => api<{ items: MissingGenderItem[] }>('/hikers/admin/missing-gender'),
    enabled,
  })
}

/** Master admin: send one test WhatsApp alert to verify the Sent settings. */
export async function sendWhatsAppTest(): Promise<void> {
  await api('/admin/whatsapp-test', { method: 'POST', json: {} })
}

/** Master admin: email the hiker a request to change their sign-in password. */
export async function requestHikerPasswordChange(sub: string): Promise<{ emailedTo: string }> {
  return api<{ emailedTo: string }>(`/hikers/${encodeURIComponent(sub)}/password-request`, { method: 'POST', json: {} })
}

export async function logAttendanceForMember(sub: string, input: { trailId?: string | null; trailName?: string; hikedOn?: string; distanceKm?: number | string; elevationM?: number | string; durationMin?: number | string; rating?: number | string; difficulty?: string | null; region?: string | null; notes?: string | null }): Promise<LogEntry> {
  const body = await api<{ log: LogEntry }>(`/hikers/${encodeURIComponent(sub)}/logs`, { method: 'POST', json: input })
  return body.log
}


export const useReviews = () =>
  useQuery({
    queryKey: ['reviews'],
    queryFn: () => api<ReviewsData>('/reviews'),
    staleTime: 60 * 60_000,
    retry: 1,
  })

// Analytics hooks for admin dashboard
export const useAnalyticsOverview = (enabled = true) =>
  useQuery({
    queryKey: ['analytics', 'overview'],
    queryFn: () => api<{ hikers: number; trips: number; rsvps: number; recentTrips: number }>('/analytics/overview'),
    enabled,
    staleTime: 60_000,
  })

export const useAnalyticsTrails = (enabled = true) =>
  useQuery({
    queryKey: ['analytics', 'trails'],
    queryFn: () => api<{ items: any[] }>('/analytics/trails'),
    enabled,
    staleTime: 60_000,
  })

export const useAnalyticsHikers = (enabled = true) =>
  useQuery({
    queryKey: ['analytics', 'hikers'],
    queryFn: () => api<{ items: any[] }>('/analytics/hikers'),
    enabled,
    staleTime: 60_000,
  })

// Master admin: the stored admin allowlist (promotions live in site_settings,
// so a grant survives a redeploy). The list itself is admin-readable; the
// promote/demote writes are master-only and enforced by the server.
export interface AdminEmailsResponse {
  adminEmails: string[]
}

export const useAdminEmails = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'admin-emails'],
    queryFn: () => api<AdminEmailsResponse>('/admin/list'),
    enabled,
    retry: false,
  })

export const promoteAdmin = (email: string) =>
  api<{ ok: true; promoted: string }>('/admin/promote', {
    method: 'POST',
    json: { email },
  })

export const demoteAdmin = (email: string) =>
  api<{ ok: true; demoted: string }>('/admin/demote', {
    method: 'POST',
    json: { email },
  })

// Master-only: rows whose hiker column points at no profile. Invisible on the
// site (every read INNER JOINs hikers) but still counted in stats, so the
// master cleans them from here instead of guessing.
export interface OrphanGroup {
  sub: string
  rows: number
}

export interface OrphanTable {
  table: string
  column: string
  clean: boolean
  total: number
  subs: OrphanGroup[]
}

export interface OrphansResponse {
  orphaned: number
  tables: OrphanTable[]
}

export const useOrphans = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'orphans'],
    queryFn: () => api<OrphansResponse>('/admin/orphans'),
    enabled,
    retry: false,
  })

export const cleanOrphans = () =>
  api<{ ok: true; cleaned: { table: string; column: string; rows: number }[]; filesDeleted: number }>(
    '/admin/orphans/clean',
    { method: 'POST', json: {} },
  )

// Master-only demo profiles: the seeded starter members, counted before removal.
export interface DemoProfile {
  sub: string
  name: string
  logs: number
  rsvps: number
  photos: number
  trips: number
  trails: number
}

export const useDemoProfiles = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'demo-profiles'],
    queryFn: () => api<{ profiles: DemoProfile[] }>('/admin/demo-profiles'),
    enabled,
    retry: false,
  })

export const removeDemoProfiles = () =>
  api<{
    ok: true
    removed: number
    logsRemoved: number
    skipped: { sub: string; name: string; reason: string }[]
  }>('/admin/demo-profiles/remove', { method: 'POST', json: {} })

// Master-only profile merge: moves everything one profile owns onto another,
// then deletes the source. The signed-in (master) profile must survive.
export const mergeHikerProfile = (source: string, target: string) =>
  api<{
    ok: true
    moved: {
      trips: number
      rsvps: number
      photos: number
      logsKept: number
    }
    target: { name: string }
  }>(`/admin/hikers/${encodeURIComponent(source)}/merge-into/${encodeURIComponent(target)}`, {
    method: 'POST',
    json: {},
  })

// Master-only sign-in funnel: starts, completions and abandonments by day.
export interface SigninFunnelSplit {
  login: number
  register: number
}

export interface SigninFunnelDay {
  day: string
  starts: SigninFunnelSplit
  completions: SigninFunnelSplit
  abandonments: SigninFunnelSplit
  completionRate: number | null
  abandonmentRate: number | null
}

export interface SigninFunnel {
  days: number
  daily: SigninFunnelDay[]
  totals: {
    starts: SigninFunnelSplit
    completions: SigninFunnelSplit
    abandonments: SigninFunnelSplit
    completionRate: number | null
    abandonmentRate: number | null
  }
}

export const useSigninFunnel = (enabled = true) =>
  useQuery({
    queryKey: ['analytics', 'signin-funnel'],
    queryFn: () => api<SigninFunnel>('/analytics/signin-funnel'),
    enabled,
    retry: false,
    staleTime: 60_000,
  })

/** Admin-only: what the Google reviews sync last did, and whether it can run. */
export const useReviewsDiagnostics = (enabled = true) =>
  useQuery({
    queryKey: ['reviews-diagnostics'],
    queryFn: () => api<ReviewsDiagnostics>('/admin/reviews'),
    staleTime: 30_000,
    enabled,
    retry: 1,
  })

export async function submitHikeReview(tripId: string, difficultyRating: number, conditionRating: number, reviewText: string): Promise<{ ok: true }> {
  return api<{ ok: true }>('/reviews', { method: 'POST', json: { tripId, difficultyRating, conditionRating, reviewText } })
}
// Public search across trails, trips, and logbook entries.
export interface SearchQuery {
  q?: string
  /** Only results matching this type. */
  type?: 'trail' | 'trip' | 'log'
}
export const useSearch = (query: SearchQuery = {}) =>
  useQuery({
    queryKey: ['search', query],
    queryFn: () => {
      const params = new URLSearchParams()
      if (query.q?.trim()) params.set('q', query.q.trim())
      if (query.type) params.set('type', query.type)
      return api<{ items: SearchResult[]; total: number }>(`/api/search?${params}`)
    },
    placeholderData: (previous) => previous,
  })
export interface SearchResult {
  id: string
  title: string
  type: 'trail' | 'trip' | 'log'
  /** Trail-specific */
  region?: string
  /** Trip-specific */
  trail_name?: string
  /** Log-specific */
  conditions?: string
}

export async function syncGoogleReviewsNow(): Promise<{ ok: boolean; error: string | null; diagnostics: ReviewsDiagnostics }> {
  return api('/admin/reviews/sync', { method: 'POST', json: {} })
}

// Mutations

export function useInvalidate() {
  const client = useQueryClient()
  return (...keys: string[]) => Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })))
}

export function useApiMutation<TInput, TResult>(
  run: (input: TInput) => Promise<TResult>,
  invalidates: string[],
  options?: { onSuccess?: (result: TResult, input: TInput) => void; onError?: (error: Error, input: TInput) => void },
) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: run,
    onSuccess: (result, input) => {
      // Run the caller's callback first so dialogs close and pages navigate
      // immediately, then refresh in the background. The mutation must not wait
      // for those refetches: a save that touches six queries used to keep its
      // button spinning for every one of them, long after the server had already answered.
      options?.onSuccess?.(result, input)
      void invalidate(...invalidates)
    },
    onError: (error, input) => options?.onError?.(error, input),
  })
}

/** Carpool offers and needs on a trip; the viewer's own row is in the list. */
export function useRideOffers(tripId: string) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['ride-offers', tripId],
    queryFn: () => api<{ offers: RideOffer[] }>(`/trips/${tripId}/ride-offers`),
    enabled: Boolean(tripId),
  })
  return { offers: data?.offers ?? [], isLoading, isError }
}

/**
 * `limit` bounds the uploaded photos the server reads. Pages that show a photo
 * strip (the home band) ask for a handful instead of the whole wall.
 */
export const useGallery = (limit?: number) =>
  useQuery({
    queryKey: ['gallery', limit ?? null],
    queryFn: () => api<GalleryData>(`/gallery${limit ? `?limit=${limit}` : ''}`),
    staleTime: 30_000,
  })

export async function uploadGalleryPhoto(file: File, caption?: string): Promise<void> {
  const form = new FormData()
  form.set('file', file)
  if (caption?.trim()) form.set('caption', caption.trim())
  await api('/gallery', { method: 'POST', body: form })
}
export async function uploadGalleryPhotos(files: File[], caption?: string): Promise<{ ok: boolean; photos: GalleryPhoto[]; error?: string }> {
  if (files.length === 0) return { ok: false, photos: [] }
  const form = new FormData()
  for (const file of files) {
    form.append('file', file)
  }
  if (caption?.trim()) form.set('caption', caption.trim())
  try {
    const response = await api<{ photos: GalleryPhoto[] }>('/gallery', { method: 'POST', body: form })
    return { ok: true, photos: response.photos }
  } catch (e: any) {
    return { ok: false, photos: [], error: e instanceof Error ? e.message : 'Could not add photos.' }
  }
}
export async function uploadAvatar(file: File): Promise<void> {
  const form = new FormData()
  form.set('file', file)
  await api('/me/avatar', { method: 'PUT', body: form })
}

export async function uploadRegistrationFile(fieldKey: string, file: File): Promise<string> {
  const form = new FormData()
  form.set('fieldKey', fieldKey)
  form.set('file', file)
  const result = await api<{ key: string }>('/me/registration-file', { method: 'PUT', body: form })
  return result.key
}

export async function removeGalleryPhoto(id: string): Promise<void> {
  await api(`/gallery/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function restoreGalleryPhoto(id: string): Promise<void> {
  await api(`/gallery/${encodeURIComponent(id)}/restore`, { method: 'POST' })
}


/** Owner or admin: upload the one photo shown for a trail. */
export async function uploadTrailPhoto(id: string, file: File): Promise<{ photoUrl: string }> {
  const form = new FormData()
  form.set('file', file)
  return api<{ ok: true; photoUrl: string }>(`/trails/${encodeURIComponent(id)}/photo`, { method: 'PUT', body: form })
}

/** Owner or admin: take the trail photo down and fall back to the ridge art. */
export async function removeTrailPhoto(id: string): Promise<void> {
  await api(`/trails/${encodeURIComponent(id)}/photo`, { method: 'DELETE' })
}

/** Organiser or admin: post (or replace) the hike's shareable poster. */
export async function uploadTripPoster(tripId: string, file: File): Promise<void> {
  const form = new FormData()
  form.set('file', file)
  await api(`/trips/${encodeURIComponent(tripId)}/poster`, { method: 'PUT', body: form })
}

export async function removeTripPoster(tripId: string): Promise<void> {
  await api(`/trips/${encodeURIComponent(tripId)}/poster`, { method: 'DELETE' })
}

/** Upload a photo for a hiker's profile */
export async function uploadHikerPhoto(file: File, caption?: string): Promise<void> {
  const form = new FormData()
  form.set('file', file)
  if (caption?.trim()) form.set('caption', caption.trim())
  await api('/hikers/photo', { method: 'POST', body: form })
}

/** Remove a photo from a hiker's profile */
export async function removeHikerPhoto(id: string): Promise<void> {
  await api(`/hikers/photo/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Upload a poster for a trip/past hike */
export async function uploadTripPhoto(tripId: string, file: File, caption?: string, tagged?: string[]): Promise<void> {
  const form = new FormData()
  form.set('file', file)
  if (caption?.trim()) form.set('caption', caption.trim())
  if (tagged?.length) form.set('tagged', tagged.join(','))
  await api(`/trips/${encodeURIComponent(tripId)}/photos`, { method: 'POST', body: form })
}


// Public, admin-edited site copy. Always resolves to a complete set of values so
// pages can render before the request finishes (placeholderData = defaults).
// Social hub

export interface SocialAdminStatus {
  configured: { instagram: boolean; youtube: boolean }
  missing: string[]
  apiVersion: string
  platforms: {
    key: string
    label: string
    adapters: boolean
    lastAttemptAt: number | null
    lastSuccessAt: number | null
    lastError: string | null
    postCount: number
  }[]
  stored: number
  hidden: number
}

/**
 * Paged rather than one request: the hub shows a first screen of twelve and
 * appends the next page when Load more is pressed, so a long feed never costs a
 * visitor the whole list up front.
 */
export const useSocialFeed = (filters: { category?: string; platform?: string }) =>
  useInfiniteQuery({
    queryKey: ['social', filters],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam), limit: '12' })
      if (filters.category) params.set('category', filters.category)
      if (filters.platform) params.set('platform', filters.platform)
      return api<SocialFeed>(`/social?${params.toString()}`)
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  })

export const useSocialAdmin = (enabled: boolean) =>
  useQuery({
    queryKey: ['social-admin'],
    queryFn: () => api<SocialAdminStatus>('/social/admin'),
    enabled,
    staleTime: 30_000,
  })

export const useSyncSocial = () =>
  useApiMutation(
    () => api<{ ok: boolean; results: { platform: string; ok: boolean; posts: number; error: string | null }[] }>('/social/sync', { method: 'POST' }),
    ['social', 'social-admin'],
  )

export const useCurateSocialPost = () =>
  useApiMutation(
    (input: { id: string; patch: Record<string, unknown> }) =>
      api<{ ok: boolean }>(`/social/posts/${encodeURIComponent(input.id)}`, { method: 'PATCH', json: input.patch }),
    ['social'],
  )

/** Saves a handful of site-content fields (the social links and opening copy). */
export const useSaveSiteContent = () =>
  useApiMutation(
    (values: Record<string, string>) => api<{ ok: boolean }>('/site-settings', { method: 'PUT', json: { values } }),
    ['site-content'],
  )

export const useSiteContent = () =>
  useQuery({
    queryKey: ['site-content'],
    queryFn: async (): Promise<SiteContent> => {
      const response = await fetch('/api/site-content', { credentials: 'same-origin' })
      if (!response.ok) return DEFAULT_SITE_CONTENT
      const body = (await response.json()) as { content?: SiteContent }
      return { ...DEFAULT_SITE_CONTENT, ...(body.content ?? {}) }
    },
    placeholderData: DEFAULT_SITE_CONTENT,
    staleTime: 5 * 60_000,
  })

export async function saveSiteContent(values: SiteContent): Promise<void> {
  await api('/site-settings', { method: 'PUT', json: { values } })
}

export async function resetSiteContent(): Promise<void> {
  await api('/site-settings', { method: 'DELETE' })
}

/** The published registration form members fill in. Falls back to the shipped form offline. */
export const useRegistrationForm = () =>
  useQuery({
    queryKey: ['registration-form'],
    queryFn: async (): Promise<RegistrationFormConfig> => {
      try {
        const body = await api<{ form: RegistrationFormConfig }>('/registration-form')
        return body.form ?? DEFAULT_REGISTRATION_STATE.published
      } catch {
        return DEFAULT_REGISTRATION_STATE.published
      }
    },
    placeholderData: DEFAULT_REGISTRATION_STATE.published,
    staleTime: 60_000,
  })

/** Admin builder state: published form, draft and the previous version. */
export const useRegistrationFormAdmin = (enabled = true) =>
  useQuery({
    queryKey: ['registration-form-admin'],
    queryFn: () => api<RegistrationFormState>('/admin/registration-form/admin'),
    enabled,
    retry: false,
  })

export async function saveRegistrationDraft(form: RegistrationFormConfig): Promise<RegistrationFormState> {
  return api<RegistrationFormState>('/admin/registration-form/draft', { method: 'PUT', json: { form } })
}

export async function publishRegistrationForm(): Promise<RegistrationFormState> {
  return api<RegistrationFormState>('/admin/registration-form/publish', { method: 'POST', json: {} })
}

export async function restoreRegistrationForm(): Promise<RegistrationFormState> {
  return api<RegistrationFormState>('/admin/registration-form/restore', { method: 'POST', json: {} })
}

export async function resetRegistrationDraft(): Promise<RegistrationFormState> {
  return api<RegistrationFormState>('/admin/registration-form/draft', { method: 'DELETE' })
}

export type LogoSlotKey = 'main' | 'mobile' | 'favicon' | 'login'

export type LogoSlotState = {
  slot: LogoSlotKey
  path: string
  url: string | null
  contentType: string | null
  updatedAt: number | null
  hasCustom: boolean
  stagedUrl: string | null
  stagedContentType: string | null
  hasStaged: boolean
  hasPrevious: boolean
  previousUrl: string | null
}

export type BrandInfo = {
  logoUrl: string | null
  /** Mobile header logo; already falls back to the main logo on the server. */
  mobileLogoUrl: string | null
  /** Browser-tab icon; already falls back to the main logo on the server. */
  faviconUrl: string | null
  /** Sign-in logo; already falls back to the main logo on the server. */
  loginLogoUrl: string | null
  heroUrl: string | null
  heroPhoto: string | null
  /** null means the shipped homepage strip; a list is the admin's pick. */
  photoBand: string[] | null
  /** null means every bundled photo is shown on the About page. */
  aboutGallery: string[] | null
  /** Adventure tiles in display order; null means the shipped tiles and photos. */
  categoryTiles: { key: string; photo: string }[] | null
  /** Photo beside the next trip; null means one matching the trip's category. */
  featuredPhoto: string | null
  /** What the home lockup shows; null means name only. */
  homeLockup: 'both' | 'wordmark' | 'logo' | null
  /** Largest homepage wordmark size in px; null means 60. */
  homeWordmarkSize: number | null
  /** Show the tagline under the homepage lockup; null means shown. */
  homeShowTagline: boolean | null
}

export const useBrand = () =>
  useQuery({
    queryKey: ['brand'],
    queryFn: async () => {
      const r = await fetch('/brand/info', { credentials: 'same-origin' })
      if (!r.ok)
        return {
          logoUrl: null,
          mobileLogoUrl: null,
          faviconUrl: null,
          loginLogoUrl: null,
          heroUrl: null,
          heroPhoto: null,
          photoBand: null,
          aboutGallery: null,
          categoryTiles: null,
          featuredPhoto: null,
          homeLockup: null,
          homeWordmarkSize: null,
          homeShowTagline: null,
        } as BrandInfo
      return (await r.json()) as BrandInfo
    },
    staleTime: 5 * 60_000,
  })

export async function uploadBrandLogo(file: File): Promise<{ logoUrl: string | null }> {
  const form = new FormData()
  form.set('file', file)
  return api<{ logoUrl: string | null }>('/brand/logo', { method: 'PUT', body: form })
}

/** Master-admin logo management: stage, publish, restore and remove, per slot. */
export async function fetchLogoSlots(): Promise<LogoSlotState[]> {
  const result = await api<{ ok: boolean; slots: LogoSlotState[] }>('/brand/logos')
  return result.slots
}

export async function stageLogo(slot: LogoSlotKey, file: File): Promise<{ stagedUrl: string | null; slots: LogoSlotState[] }> {
  const form = new FormData()
  form.set('file', file)
  return api(`/brand/logos/${slot}/stage`, { method: 'PUT', body: form })
}

export async function publishLogo(slot: LogoSlotKey): Promise<{ url: string | null; slots: LogoSlotState[] }> {
  return api(`/brand/logos/${slot}/publish`, { method: 'POST' })
}

export async function restoreLogo(slot: LogoSlotKey): Promise<{ url: string | null; slots: LogoSlotState[] }> {
  return api(`/brand/logos/${slot}/restore`, { method: 'POST' })
}

export async function removeLogoSlot(slot: LogoSlotKey): Promise<{ url: string | null; slots: LogoSlotState[] }> {
  return api(`/brand/logos/${slot}`, { method: 'DELETE' })
}

export async function removeBrandLogo(): Promise<{ logoUrl: string | null }> {
  return api<{ logoUrl: string | null }>('/brand/logo', { method: 'DELETE' })
}

export async function uploadHeroImage(file: File): Promise<{ ok: boolean; url: string }> {
  const form = new FormData()
  form.set('file', file)
  return api<{ ok: boolean; url: string }>('/brand/hero', { method: 'PUT', body: form })
}

export async function removeHeroImage(): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>('/brand/hero', { method: 'DELETE' })
}

/** Saves the homepage strip and/or About page photo selection; null restores the defaults. */
export async function saveGalleries(input: {
  photoBand?: string[] | null
  aboutGallery?: string[] | null
}): Promise<{ ok: boolean; photoBand: string[] | null; aboutGallery: string[] | null }> {
  return api('/brand/galleries', { method: 'PUT', json: input })
}

/** Chooses the homepage lockup style, wordmark size and tagline visibility. */
export async function saveHomeLockup(input: {
  homeLockup?: 'both' | 'wordmark' | 'logo'
  homeWordmarkSize?: number
  homeShowTagline?: boolean
}): Promise<{ ok: boolean }> {
  return api('/brand/lockup', { method: 'PUT', json: input })
}

/** Saves the homepage adventure tiles (order + photos) and/or the featured trip image. */
export async function saveHomePhotos(input: {
  categoryTiles?: { key: string; photo: string }[]
  featuredPhoto?: string | null
}): Promise<{ ok: boolean }> {
  return api('/brand/home-photos', { method: 'PUT', json: input })
}

/** Chooses a bundled gallery photo for the hero; pass null to go back to the default. */
export async function setHeroPhoto(src: string | null): Promise<{ ok: boolean; heroPhoto: string | null }> {
  return api<{ ok: boolean; heroPhoto: string | null }>('/brand/hero-photo', { method: 'PUT', json: { src } })
}

// News: stored RSS articles plus the admin's manual posts.

export type NewsCategory = 'hiking' | 'trekking' | 'weather' | 'safety' | 'alerts' | 'general'

export const NEWS_CATEGORIES: NewsCategory[] = ['hiking', 'trekking', 'weather', 'safety', 'alerts', 'general']

export interface NewsItem {
  id: string
  title: string
  description: string | null
  url: string | null
  category: string
  sourceName: string | null
  /** The feed address, or the manual post's own link. */
  sourceUrl: string | null
  thumbnailUrl: string | null
  /** Milliseconds. */
  publishedAt: number
  featured: boolean
  kind: 'rss' | 'manual'
}

export interface RssFeed {
  id: string
  url: string
  category: string
  isActive: boolean
  createdAt: number
  updatedAt: number
  lastFetchedAt: number | null
  lastSuccessAt: number | null
  errorCount: number
  /** Items the last parsed payload dropped because their date was unusable. */
  skippedForDate: number
  /** Items the last readable payload carried; null until one has been counted. */
  itemsOffered: number | null
  /** What the payload before that carried, so a shrinking feed is visible. */
  previousItemsOffered: number | null
  /** When this feed last stored an article it had not published before. */
  lastNewAt: number | null
  /** A headline is kept only when one of these words appears in it. */
  includeKeywords: string[]
  /** A headline is dropped when one of these words appears in it. */
  excludeKeywords: string[]
  /** Dropped headlines kept for review. */
  filteredCount: number
  lastFilteredAt: number | null
}

/** One headline this feed's keyword rules dropped, and which rule did it. */
export interface FilteredArticle {
  title: string
  url: string
  publishedAt: number
  filteredAt: number
  reason: 'exclude' | 'include'
  /** The exclude word that matched; null when no include word did. */
  keyword: string | null
}

export interface ManualNewsPost {
  id: string
  title: string
  url: string | null
  description: string | null
  category: string
  sourceName: string | null
  publishedAt: number | null
  thumbnailUrl: string | null
  featured: boolean
  expiryAt: number | null
  createdAt: number
}

/** Public, stored news for the homepage sidebar. */
/** The homepage sidebar only carries outdoor news, never general UAE headlines. */
export const SIDEBAR_NEWS_CATEGORIES = ['hiking', 'trekking', 'weather'] as const

export const useNews = () =>
  useQuery({
    queryKey: ['news', 'sidebar'],
    queryFn: async () => {
      const params = new URLSearchParams({ categories: SIDEBAR_NEWS_CATEGORIES.join(',') })
      const response = await fetch(`/api/public/news?${params}`, { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new ApiError(response.status, 'Could not load the news.')
      return (await response.json()) as { items: NewsItem[] }
    },
    staleTime: 5 * 60_000,
    retry: 1,
  })

export interface NewsFeedQuery {
  q?: string
  category?: string
  page?: number
}

export interface NewsFeedData {
  items: NewsItem[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
}

/** Filtered, paged news for the News & Updates page. */
export const useNewsFeed = (query: NewsFeedQuery = {}) =>
  useQuery({
    queryKey: ['news', query],
    queryFn: async () => {
      const params = new URLSearchParams()
      if (query.q?.trim()) params.set('q', query.q.trim())
      if (query.category && query.category !== 'all') params.set('category', query.category)
      if (query.page && query.page > 1) params.set('page', String(query.page))
      const response = await fetch(`/api/public/news?${params}`, { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new ApiError(response.status, 'Could not load the news.')
      return (await response.json()) as NewsFeedData
    },
    placeholderData: (previous) => previous,
    staleTime: 60_000,
    retry: 1,
  })

export const useRssFeeds = (enabled = true) =>
  useQuery({
    queryKey: ['rss-feeds'],
    queryFn: () => api<{ feeds: RssFeed[] }>('/rss-feeds'),
    enabled,
    retry: false,
  })

export const useManualNews = (enabled = true) =>
  useQuery({
    queryKey: ['manual-news'],
    queryFn: () => api<{ items: ManualNewsPost[] }>('/rss-feeds/manual'),
    enabled,
    retry: false,
  })

export const addRssFeed = (input: { url: string; category: string }) =>
  api<{ feeds: RssFeed[] }>('/rss-feeds', { method: 'POST', json: input })

export const toggleRssFeed = (id: string) =>
  api<{ feeds: RssFeed[] }>(`/rss-feeds/${encodeURIComponent(id)}/toggle`, { method: 'POST' })

export const deleteRssFeed = (id: string) =>
  api<{ feeds: RssFeed[] }>(`/rss-feeds/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const refreshRssFeed = (id: string) =>
  api<{
    ok: boolean
    articleCount: number
    skippedForDate: number
    itemsOffered: number | null
    filtered: number
    error: string | null
    feeds: RssFeed[]
  }>(`/rss-feeds/${encodeURIComponent(id)}/refresh`, { method: 'POST' })

export const updateRssFeedFilters = (id: string, input: { include: string[]; exclude: string[] }) =>
  api<{ ok: boolean; removed: number; feeds: RssFeed[] }>(`/rss-feeds/${encodeURIComponent(id)}/filters`, {
    method: 'PATCH',
    json: input,
  })

export const useRssFeedFiltered = (id: string | null) =>
  useQuery({
    queryKey: ['rss-filtered', id],
    queryFn: () => api<{ items: FilteredArticle[] }>(`/rss-feeds/${encodeURIComponent(id!)}/filtered`),
    enabled: Boolean(id),
    retry: false,
  })

export interface ManualNewsInput {
  title: string
  url?: string
  description?: string
  category?: string
  sourceName?: string
  /** ISO date (yyyy-mm-dd); omitted means now. */
  publishedAt?: string
  featured?: boolean
}

export const createManualNews = (input: ManualNewsInput) =>
  api<{ items: ManualNewsPost[] }>('/rss-feeds/manual', { method: 'POST', json: input })

export const updateManualNews = (id: string, input: Partial<ManualNewsInput>) =>
  api<{ items: ManualNewsPost[] }>(`/rss-feeds/manual/${encodeURIComponent(id)}`, { method: 'PATCH', json: input })

export const deleteManualNews = (id: string) =>
  api<{ items: ManualNewsPost[] }>(`/rss-feeds/manual/${encodeURIComponent(id)}`, { method: 'DELETE' })

// ---------------------------------------------------------------------------
// Hikers' Achievements
// ---------------------------------------------------------------------------

export const useAchievements = (params?: { category?: string; author?: string; search?: string; featured?: boolean; status?: string; page?: number; limit?: number }) => {
  const searchParams = new URLSearchParams()
  if (params?.status) searchParams.set('status', params.status)
  if (params?.category) searchParams.set('category', params.category)
  if (params?.author) searchParams.set('author', params.author)
  if (params?.search) searchParams.set('search', params.search)
  if (params?.featured) searchParams.set('featured', 'true')
  if (params?.page) searchParams.set('page', String(params.page))
  if (params?.limit) searchParams.set('limit', String(params.limit))
  const qs = searchParams.toString()
  return useQuery({
    queryKey: ['achievements', params ?? {}],
    queryFn: () => api<{ achievements: any[]; total: number; page: number; limit: number; hasMore: boolean }>(`/achievements${qs ? `?${qs}` : ''}`),
  })
}

export const useAchievement = (id: string | undefined) =>
  useQuery({
    queryKey: ['achievement', id],
    enabled: Boolean(id),
    queryFn: () => api<{ achievement: any }>(`/achievements/${encodeURIComponent(id!)}`),
  })

export const useMemberAchievements = (sub: string | undefined) =>
  useQuery({
    queryKey: ['member-achievements', sub],
    enabled: Boolean(sub),
    queryFn: () => api<{ achievements: any[]; summary: any }>(`/achievements/member/${encodeURIComponent(sub!)}`),
  })

export const useAchievementBookmarks = () =>
  useQuery({
    queryKey: ['achievement-bookmarks'],
    queryFn: () => api<{ achievements: any[] }>(`/achievements/mine/bookmarks`),
  })

export const createAchievement = (input: any) => api<{ achievement: any }>(`/achievements`, { method: 'POST', json: input })

export const updateAchievement = (id: string, input: any) =>
  api<{ achievement: any }>(`/achievements/${encodeURIComponent(id)}`, { method: 'PATCH', json: input })

export const deleteAchievement = (id: string) =>
  api<{ ok: boolean }>(`/achievements/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const setAchievementReaction = (id: string, reaction: string | null) =>
  api<{ reactions: any; mine: string | null }>(`/achievements/${encodeURIComponent(id)}/reaction`, { method: 'PUT', json: { reaction } })

export const addAchievementComment = (id: string, body: string, parentId?: string) =>
  api<{ comment: any; commentCount: number }>(`/achievements/${encodeURIComponent(id)}/comments`, { method: 'POST', json: { body, parentId } })

export const deleteAchievementComment = (id: string, commentId: string) =>
  api<{ ok: boolean; commentCount: number }>(`/achievements/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`, { method: 'PATCH', json: { delete: true } })

export const toggleAchievementBookmark = (id: string) =>
  api<{ bookmarked: boolean }>(`/achievements/${encodeURIComponent(id)}/bookmark`, { method: 'PUT' })

export const previewAchievementLink = (url: string) =>
  api<{ preview: { url: string; ok: boolean; site: string; title?: string; description?: string; image?: string } }>(`/achievements/preview`, { method: 'POST', json: { url } })

export const approveAchievement = (id: string, approved: boolean, featured?: boolean) =>
  api<{ ok: boolean }>(`/achievements/${encodeURIComponent(id)}/approve`, { method: 'PATCH', json: { approved, featured } })

export const featureAchievement = (id: string, featured: boolean) =>
  api<{ ok: boolean }>(`/achievements/${encodeURIComponent(id)}/feature`, { method: 'PATCH', json: { featured } })

export const deleteAchievements = (ids: string[]) => api<{ ok: boolean }>(`/achievements`, { method: 'DELETE', json: { ids } })


/** Fetch enriched trail data from external sources (AllTrails, Trailforks, etc.)
 * This is a placeholder - in production, integrate with preferred trail database API.
 * Returns trail metadata including official distance, elevation, difficulty, and description.
 */
// --- Junior Hiker management ------------------------------------------------

export interface JuniorRecord {
  sub: string
  name: string
  legalName: string
  dateOfBirth: string | null
  age: number | null
  status: string
  statusLabel: string
  parentName?: string | null
  guardianName?: string | null
  guardianRelationship?: string | null
  guardianEmail?: string | null
  guardianMobile?: string | null
  registeredAt?: number | null
  approvedAt?: number | null
  consentVersion?: string | null
  withdrawnAt?: number | null
  hasConsent?: boolean
  consentId?: string | null
  upcoming?: { id: string; title: string; meetAt: number }[]
}

export interface JuniorMine {
  self: JuniorRecord | null
  children: JuniorRecord[]
}

export function useJuniorMine(enabled = true) {
  return useQuery({
    queryKey: ['junior', 'mine'],
    queryFn: () => api<JuniorMine>('/junior/my-junior'),
    enabled,
    staleTime: 30_000,
  })
}

export function useAdminJuniors(enabled = false) {
  return useQuery({
    queryKey: ['admin', 'juniors'],
    queryFn: () => api<{ items: JuniorRecord[]; isMasterAdmin: boolean }>('/admin/juniors'),
    enabled,
    staleTime: 15_000,
  })
}

export const resendJuniorApproval = (sub: string, viaAdmin = false) =>
  viaAdmin
    ? api<{ ok: boolean; sent: boolean }>(`/admin/juniors/${encodeURIComponent(sub)}/resend`, { method: 'POST', json: {} })
    : api<{ ok: boolean; sent: boolean }>('/junior/resend', { method: 'POST', json: { hikerSub: sub } })

export const juniorAdminConsentPdfUrl = (sub: string) => `/api/admin/juniors/${encodeURIComponent(sub)}/consent`

// ---------------------------------------------------------------------------
// My Adventure Passport
// ---------------------------------------------------------------------------

/** The signed-in member's own passport. The server enforces the owner rule. */
export function usePassport() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['passport'],
    queryFn: () => api<PassportData>('/passport'),
  })
  return { passport: data, isLoading, isError, error }
}

/** Admins: every member's passport figures, and who needs a review. */
export function usePassportAdminOverview(enabled: boolean) {
  const { data, isLoading } = useQuery({
    queryKey: ['passportAdmin'],
    queryFn: () => api<{ members: PassportAdminMember[]; needingReview: number }>('/passport/admin/overview'),
    enabled,
  })
  return { members: data?.members ?? [], needingReview: data?.needingReview ?? 0, isLoading }
}

/** The live achievement thresholds. */
export function usePassportRules(enabled: boolean) {
  const { data, isLoading } = useQuery({
    queryKey: ['passportRules'],
    queryFn: () => api<{ rules: PassportRuleView[] }>('/passport/admin/rules'),
    enabled,
  })
  return { rules: data?.rules ?? [], isLoading }
}

/** Turn the share link on or off, and choose what it shows. */
export async function savePassportShare(input: {
  enabled: boolean
  showPhoto: boolean
  showMembershipNumber: boolean
  showHistory: boolean
}): Promise<PassportShareSettings> {
  return api<PassportShareSettings>('/passport/share', { method: 'POST', json: input })
}

/** Admin: rebuild one member's passport after an authorised correction. */
export async function rebuildPassport(sub: string): Promise<void> {
  await api(`/passport/admin/recompute/${encodeURIComponent(sub)}`, { method: 'POST', json: {} })
}

/** Master admin: change achievement thresholds. */
export async function savePassportRules(rules: { key: string; threshold: number }[]): Promise<void> {
  await api('/passport/admin/rules', { method: 'PATCH', json: { rules } })
}

/** My Achievements & Badges: favourite badges and the notification switch. */
export async function saveBadgePrefs(input: { favourites?: string[]; notifyBadges?: boolean }): Promise<{ favourites: string[]; notifyBadges: boolean }> {
  return api('/passport/badges/prefs', { method: 'PATCH', json: input })
}

/** Consent-based celebration to Adventure Stories (admin-approved, once per badge). */
export async function celebrateBadge(key: string, consent: boolean): Promise<{ ok: boolean; already?: boolean; achievementId: string; status?: string }> {
  return api(`/passport/badges/${encodeURIComponent(key)}/celebrate`, { method: 'POST', json: { consent } })
}

/** Master admin: badge definitions with earner counts. */
export function useBadgeAdmin(enabled: boolean) {
  const { data, isLoading } = useQuery({
    queryKey: ['passportBadgeAdmin'],
    queryFn: () => api<{ rules: PassportBadge[] }>('/passport/admin/badges'),
    enabled,
  })
  return { rules: data?.rules ?? [], isLoading }
}

/** Master admin: upload/replace badge artwork. */
export async function uploadBadgeArtwork(key: string, file: File): Promise<void> {
  const form = new FormData()
  form.append('artwork', file)
  const response = await fetch(`/api/passport/admin/badges/${encodeURIComponent(key)}/artwork`, { method: 'PUT', body: form, credentials: 'include' })
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string }
    throw new Error(body.message ?? 'Artwork upload failed.')
  }
}

/** The public share view; used by the preview inside the share dialog. */
export async function fetchSharedPassport(token: string): Promise<PassportSharedView> {
  const response = await fetch(`/api/passport/public/${encodeURIComponent(token)}`, { credentials: 'omit' })
  if (!response.ok) throw new Error('This passport link is not active.')
  const body = (await response.json()) as { passport: PassportSharedView }
  return body.passport
}


// ---------------------------------------------------------------------------
// Hike Leader Dashboard
// ---------------------------------------------------------------------------

export const useLeaderHikes = () =>
  useQuery({
    queryKey: ['leader-hikes'],
    queryFn: () => api<{ hikes: LeaderHikeSummary[] }>('/leader/hikes'),
  })

export const useLeaderHike = (id: string | undefined) =>
  useQuery({
    queryKey: ['leader-hike', id ?? ''],
    queryFn: () => api<LeaderDashboard>(`/leader/hikes/${encodeURIComponent(id ?? '')}`),
    enabled: Boolean(id),
    retry: false,
  })

/** Organiser/admin: set one participant's place only (accepted, rejected,
 *  cancelled or waiting). Attendance at the meeting point is set only by
 *  `setGateStatus` — the same endpoint, so the two can never disagree. */
export function setLeaderAttendee(tripId: string, sub: string, status: string) {
  return api<{ ok: boolean; status: string }>(
    `/trips/${encodeURIComponent(tripId)}/attendees/${encodeURIComponent(sub)}`,
    { method: 'PATCH', json: { status } },
  )
}

/** Organiser/admin: set one participant's meeting-point result. The same
 *  attendance endpoint as `setLeaderAttendee`, so the two can never disagree. */
export function setGateStatus(tripId: string, sub: string, gate: GateStatus | 'absent') {
  return api<{ ok: boolean; status: string; gateStatus: string | null }>(
    `/trips/${encodeURIComponent(tripId)}/attendees/${encodeURIComponent(sub)}`,
    { method: 'PATCH', json: { gate } },
  )
}

export async function fetchTrailEnrichment(_trailId: string): Promise<{ distanceKm: number; elevationM: number; difficulty: string; description: string | null }> {
  // Placeholder: return basic data from the existing trail record
  // In production, this would call external trail databases
  return Promise.resolve({ distanceKm: 0, elevationM: 0, difficulty: 'moderate', description: null })
}
