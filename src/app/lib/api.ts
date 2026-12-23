import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { DuplicateGroup } from '../../shared/trip-duplicates'
import type { ManifestPerson, ManifestTrip } from '../../shared/manifest'
import type {
  EquipmentStatus,
  LeaderDashboard,
  LeaderHikeSummary,
} from '../../shared/leader'
import type { SocialFeed } from '../../shared/social'
import type { PhotoEntryView, PhotoGalleryPayload } from '../../shared/photo-month'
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
  GateStatus,
  Trip,
  TripCategory,
  TripDetail,
  TripScope,
} from '../../shared/types'
import type { CarpoolBoard } from '../../shared/carpool'
import type { HallAward, HallBoard, HallMemberProfile } from '../../shared/hall-of-fame'
import type { SafetyReviewData } from '../../shared/safety-review'
import type { AdminRequestCentreData } from '../../shared/admin-requests'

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
    staleTime: 0,
  // Always revalidate on login to detect admin role changes immediately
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

/** The central Admin Requests & Notifications Centre. The bell reads the same data. */
export const useAdminRequestCentre = (enabled = true) =>
  useQuery({
    queryKey: ['admin', 'requests'],
    queryFn: () => api<AdminRequestCentreData>('/admin/requests'),
    enabled,
    retry: false,
    staleTime: 0,
  })

/** Lightweight pending count for the bell badge. */
export const useAdminRequestSummary = (enabled = true) =>
  useQuery({
    queryKey: ['admin', 'requests', 'summary'],
    queryFn: () => api<{ pendingCount: number; pendingByType: Record<string, number> }>('/admin/requests/summary'),
    enabled,
    retry: false,
    refetchInterval: 60_000,
    staleTime: 30_000,
  })

/** Admin or Master Admin: approve or reject a central request. */
export async function decideAdminRequest(type: string, id: string, action: 'approve' | 'reject') {
  return api<{ ok: boolean; status: string; reviewedAt?: number; reviewedBy?: string }>(
    `/admin/requests/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
    { method: 'PATCH', json: { action } },
  )
}

/** Admin or Master Admin: mark one admin notification as read. Never resolves a request. */
export async function markAdminNotificationRead(id: string) {
  await api(`/admin/requests/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' })
}

/** Admin or Master Admin: resolve a general notification. */
export async function resolveAdminNotification(id: string) {
  await api(`/admin/requests/notifications/${encodeURIComponent(id)}/resolve`, { method: 'PATCH' })
}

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

// Member notifications: fetched for all signed-in members.
export interface MemberNotification {
  id: string
  type: string
  title: string
  body: string | null
  link: string | null
  readAt: number | null
  createdAt: number
}

export interface MemberNotificationsResponse {
  items: MemberNotification[]
}

export const useMemberNotifications = (enabled = true) =>
  useQuery({
    queryKey: ['member', 'notifications'],
    queryFn: () => api<MemberNotificationsResponse>('/notifications'),
    enabled,
    retry: false,
    staleTime: 0,
  })

export const useMemberUnreadCount = (enabled = true) =>
  useQuery({
    queryKey: ['member', 'notifications', 'unread-count'],
    queryFn: () => api<{ count: number }>('/notifications/unread-count'),
    enabled,
    retry: false,
    refetchInterval: 180_000,
    staleTime: 120_000,
  })

export async function markMemberNotificationRead(id: string) {
  await api(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' })
}

export async function markAllMemberNotificationsRead() {
  await api('/notifications/read-all', { method: 'PATCH' })
}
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
  ip?: string | null
  userAgent?: string | null
  method?: string | null
  path?: string | null
  status?: number | null
  requestId?: string | null
  outcome?: string | null
}

export const useAuditLog = (enabled: boolean, limit = 20) =>
  useQuery({
    queryKey: ['admin', 'audit', limit],
    queryFn: () => api<{ items: AuditEntry[] }>(`/admin/audit?limit=${limit}`),
    enabled,
    retry: false,
  })

// Admin-only image storage report: automatic optimisation totals and the
// largest images that are still waiting to be optimised.
export interface StorageStats {
  totalImages: number
  totalOriginalBytes: number
  totalOptimizedBytes: number
  totalSavedBytes: number
  savingsPercent: number
  awaitingOptimization: number
  failedJobs: number
  largeUnoptimizedImages: { key: string; sizeBytes: number; kind: string }[]
}

export const useStorageStats = (enabled: boolean) =>
  useQuery({
    queryKey: ['admin', 'storage-stats'],
    queryFn: () => api<StorageStats>('/admin/storage-stats'),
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

// These two are admin-only on the server, so they stay disabled for everyone
// else instead of firing requests that would come back 403.
export function useMemberLogs(sub: string, enabled = false) {
  return useQuery({
    queryKey: ['memberLogs', sub],
    queryFn: () => api<{ items: LogEntry[] }>(`/hikers/${encodeURIComponent(sub)}/logs`),
    enabled: enabled && Boolean(sub),
  })
}

/** Master admin: edit any hiker's profile and safety details. */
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
 * keeps every attendance mark. */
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

/** Organiser/admin: propose the hike-specific alternative supervision record. */
export async function proposeAlternativeSupervision(tripId: string, input: { reason: string; supervisorName: string; supervisorRole?: string | null; supervisorSub?: string | null; ageAppropriateness: string; confirmAppropriate: boolean }): Promise<{ ok: boolean; status: string }> {
  return api(`/trips/${encodeURIComponent(tripId)}/alternative-supervision`, { method: 'POST', json: input })
}

/** Organiser/admin: approve (after parent consent), reject or revoke the alternative record. */
export async function decideAlternativeSupervision(tripId: string, action: 'approve' | 'reject' | 'revoke'): Promise<{ ok: boolean; status: string }> {
  return api(`/trips/${encodeURIComponent(tripId)}/alternative-supervision`, { method: 'PATCH', json: { action } })
}

/** Organiser/admin: (re)send the hike-specific parent consent link for one Junior Hiker. */
export async function sendAlternativeConsentLink(tripId: string, hikerSub: string): Promise<{ ok: boolean; sent: boolean; reason?: string; link?: string }> {
  return api(`/trips/${encodeURIComponent(tripId)}/alternative-supervision/consent-link`, { method: 'POST', json: { hikerSub } })
}

/** Admin or Master Admin: accept or reject a hiker's past-hike attendance request. */
export async function reviewTripClaim(
  tripId: string,
  sub: string,
  status: 'accepted' | 'rejected',
): Promise<{ ok: boolean; status: 'accepted' | 'rejected'; reviewedAt?: number; reviewedBy?: string }> {
  return api(`/trips/${encodeURIComponent(tripId)}/claims/${encodeURIComponent(sub)}`, { method: 'PATCH', json: { status } })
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

export const useAnalyticsHomepage = (enabled = true) =>
  useQuery({
    queryKey: ['analytics', 'homepage'],
    queryFn: () => api<{ days: number; items: { day: string; homepage_view: number; view_trips_click: number; trip_signup: number }[] }>('/analytics/homepage'),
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
// Member search across trails and trips.
export interface SearchQuery {
  q?: string
  /** Only results matching this type. */
  type?: 'trail' | 'trip'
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
  type: 'trail' | 'trip'
  /** Trail-specific */
  region?: string
  /** Trip-specific */
  trail_name?: string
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

/** HALL OF FAME: the public wall, one member record, and the admin view. */
export function useHall() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['hall'],
    queryFn: () => api<HallBoard>('/hall'),
  })
  return { board: data ?? null, isLoading, isError }
}

export function useHallMember(sub: string | null) {
  const { data, isLoading } = useQuery({
    queryKey: ['hall-member', sub],
    queryFn: () => api<HallMemberProfile>(`/hall/members/${encodeURIComponent(sub!)}`),
    enabled: Boolean(sub),
  })
  return { profile: data ?? null, isLoading }
}

export function useHallHome() {
  const { data } = useQuery({
    queryKey: ['hall-home'],
    queryFn: () => api<{ card: HallAward | null; centuryHikers: number }>('/hall/home'),
    staleTime: 60_000,
  })
  return data ?? { card: null, centuryHikers: 0 }
}

export function useHallAdmin(enabled: boolean) {
  const { data, isLoading } = useQuery({
    queryKey: ['hall-admin'],
    queryFn: () => api<{
      awards: HallAward[]
      nominations: import('../../shared/hall-of-fame').HallNomination[]
      categories: HallBoard['categories']
      milestones: HallBoard['milestones']
      events: { id: string; actorSub: string; action: string; targetId: string; detail: string | null; createdAt: number }[]
    }>('/hall/admin'),
    enabled,
  })
  return { data: data ?? null, isLoading }
}

export const publishHallAward = (awardId: string, body: { publish: boolean; story?: string }) =>
  api(`/hall/recognitions/${awardId}/publish`, { method: 'POST', json: body })

export const nominateForHall = (body: { nomineeSub: string; category: string; reason: string; evidence?: string }) =>
  api<{ ok: boolean; id: string }>('/hall/nominations', { method: 'POST', json: body })

export const useLeaveNoTrace = () =>
  useQuery({ queryKey: ['leave-no-trace'], queryFn: () => api<import('../../shared/leave-no-trace').EnvBoard>('/leave-no-trace'), staleTime: 30_000 })
export const useEnvActivity = (tripId: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ['leave-no-trace-activity', tripId],
    queryFn: () =>
      api<{
        activity: import('../../shared/leave-no-trace').EnvActivity
        roster: { sub: string; name: string }[]
        volunteers: { name: string; role: string }[]
        canManage: boolean
      }>(`/leave-no-trace/activities/${encodeURIComponent(tripId ?? '')}`),
    enabled: Boolean(tripId) && enabled,
    retry: false,
    staleTime: 30_000,
  })
export const markEnvActivity = (tripId: string, input: Record<string, unknown>) =>
  api<{ ok: boolean; activity: import('../../shared/leave-no-trace').EnvActivity | null }>(`/leave-no-trace/activities/${encodeURIComponent(tripId)}/mark`, { method: 'POST', json: input })
export const verifyEnvContribution = (tripId: string, input: Record<string, unknown>) =>
  api<{ ok: boolean }>(`/leave-no-trace/activities/${encodeURIComponent(tripId)}/verify`, { method: 'POST', json: input })
export const submitEnvReport = (tripId: string, input: Record<string, unknown>) =>
  api<{ ok: boolean }>(`/leave-no-trace/activities/${encodeURIComponent(tripId)}/report`, { method: 'POST', json: input })
export const reviewEnvReport = (tripId: string, approve: boolean) =>
  api<{ ok: boolean }>(`/leave-no-trace/activities/${encodeURIComponent(tripId)}/report-review`, { method: 'POST', json: { approve } })
export const createEnvCampaign = (input: Record<string, unknown>) =>
  api<{ ok: boolean; board: import('../../shared/leave-no-trace').EnvBoard }>('/leave-no-trace/campaigns', { method: 'POST', json: input })
export const joinEnvCampaign = (id: string) =>
  api<{ ok: boolean; board: import('../../shared/leave-no-trace').EnvBoard }>(`/leave-no-trace/campaigns/${encodeURIComponent(id)}/join`, { method: 'POST', json: {} })
export const updateEnvCampaign = (id: string, input: Record<string, unknown>) =>
  api<{ ok: boolean; board: import('../../shared/leave-no-trace').EnvBoard }>(`/leave-no-trace/campaigns/${encodeURIComponent(id)}`, { method: 'PATCH', json: input })
export const saveEnvArticle = (input: Record<string, unknown>, id?: string) =>
  api<{ ok: boolean; board: import('../../shared/leave-no-trace').EnvBoard }>(id ? `/leave-no-trace/admin/articles/${encodeURIComponent(id)}` : '/leave-no-trace/admin/articles', { method: id ? 'PATCH' : 'POST', json: input })

/** Download the admin environmental impact CSV (Excel opens it directly). */
export async function downloadEnvExport(): Promise<void> {
  const res = await fetch('/api/leave-no-trace/admin/export', { credentials: 'same-origin' })
  if (!res.ok) throw new Error('Only an administrator can export impact data.')
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'adventur-next-environmental-impact.csv'
  a.click()
  URL.revokeObjectURL(url)
}

export const recalculateHall = () => api<{ members: number; created: number; revoked: number }>('/hall/admin/recalculate', { method: 'POST' })

export const recordHallAward = (body: Record<string, unknown>) =>
  api<{ ok: boolean; id: string }>('/hall/admin/recognitions', { method: 'POST', json: body })

export const updateHallAward = (awardId: string, body: Record<string, unknown>) =>
  api(`/hall/admin/recognitions/${awardId}`, { method: 'PATCH', json: body })

export const reviewHallNomination = (nominationId: string, body: Record<string, unknown>) =>
  api(`/hall/admin/nominations/${nominationId}`, { method: 'POST', json: body })

export const updateHallMilestone = (key: string, body: Record<string, unknown>) =>
  api(`/hall/admin/milestones/${key}`, { method: 'PATCH', json: body })


/** SMART CARPOOLING: one board for a hike, with offers, requests and totals. */
export function useCarpool(tripId: string) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['carpool', tripId],
    queryFn: () => api<CarpoolBoard>(`/carpool/hikes/${tripId}`),
    enabled: Boolean(tripId),
  })
  return { board: data ?? null, isLoading, isError }
}

export interface CarpoolUtilizationHike {
  tripId: string
  tripTitle: string
  meetAt: number
  drivers: number
  seatsOffered: number
  seatsConfirmed: number
  seatsNeeded: number
  passengers: number
}
export interface CarpoolUtilizationPickup {
  place: string
  requests: number
  drivers: number
}
export interface CarpoolUtilizationUncoveredHike {
  tripId: string
  tripTitle: string
  seatsNeeded: number
  seatsOffered: number
}
export interface CarpoolUtilization {
  hikes: CarpoolUtilizationHike[]
  totals: { seatsOffered: number; seatsConfirmed: number; seatsNeeded: number; drivers: number; passengers: number; driverToPassengerRatio: number }
  pickups: CarpoolUtilizationPickup[]
  uncoveredHikes: CarpoolUtilizationUncoveredHike[]
}
export function useCarpoolUtilization() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['carpool', 'utilization'],
    queryFn: () => api<CarpoolUtilization>('/carpool/utilization'),
  })
  return { data: data ?? null, isLoading, isError }
}

export interface CarryForwardInfo {
  available: boolean
  previousTrip?: { id: string; title: string; meetAt: number } | null
}
export function useCarryForwardInfo(tripId: string) {
  const { data, isLoading } = useQuery({
    queryKey: ['carpool', 'carry-forward-info', tripId],
    queryFn: () => api<CarryForwardInfo>(`/carpool/hikes/${tripId}/carry-forward-info`),
    enabled: Boolean(tripId),
  })
  return { info: data ?? null, isLoading }
}
export async function carryForwardCarpool(tripId: string): Promise<{ ok: boolean; carriedOffers: number; carriedAssignments: number }> {
  return api<{ ok: boolean; carriedOffers: number; carriedAssignments: number }>(`/carpool/hikes/${tripId}/carry-forward`, { method: 'POST' })
}

export async function flagCarpoolRide(tripId: string, message: string, subjectSub?: string): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/carpool/hikes/${tripId}/flag`, { method: 'POST', json: { message, subjectSub } })
}

export interface DriverCarpoolPrefs {
  vehicleMake: string | null
  vehicleModel: string | null
  vehicleColour: string | null
  seats: number | null
  startLocation: string | null
  meetingPoint: string | null
  direction: string | null
  stops: string[]
  note: string | null
}
export function useDriverCarpoolPrefs() {
  const { data, isLoading } = useQuery({
    queryKey: ['carpool', 'preferences'],
    queryFn: () => api<{ preferences: DriverCarpoolPrefs | null }>('/carpool/preferences'),
  })
  return { preferences: data?.preferences ?? null, isLoading }
}
export async function saveDriverCarpoolPrefs(input: Partial<DriverCarpoolPrefs>): Promise<void> {
  await api('/carpool/preferences', { method: 'PUT', json: input })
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
      // Always read the saved status from the server, never from the browser cache.
      const response = await fetch('/api/site-content', { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) return DEFAULT_SITE_CONTENT
      const body = (await response.json()) as { content?: SiteContent }
      return { ...DEFAULT_SITE_CONTENT, ...(body.content ?? {}) }
    },
    placeholderData: DEFAULT_SITE_CONTENT,
    staleTime: 0,
  })

/** Saves site content and returns the content the server stored. */
export async function saveSiteContent(values: SiteContent): Promise<SiteContent> {
  const result = await api<{ ok: boolean; content?: SiteContent }>('/site-settings', { method: 'PUT', json: { values } })
  return { ...DEFAULT_SITE_CONTENT, ...(result.content ?? {}) }
}

/** Restores the shipped copy and returns the content the server stored. */
export async function resetSiteContent(): Promise<SiteContent> {
  const result = await api<{ ok: boolean; content?: SiteContent }>('/site-settings', { method: 'DELETE' })
  return { ...DEFAULT_SITE_CONTENT, ...(result.content ?? {}) }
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

export const useAchievements = (params?: { category?: string; author?: string; search?: string; featured?: boolean; status?: string; sort?: string; tripId?: string; page?: number; limit?: number }) => {
  const searchParams = new URLSearchParams()
  if (params?.status) searchParams.set('status', params.status)
  if (params?.category) searchParams.set('category', params.category)
  if (params?.author) searchParams.set('author', params.author)
  if (params?.search) searchParams.set('search', params.search)
  if (params?.featured) searchParams.set('featured', 'true')
  if (params?.sort) searchParams.set('sort', params.sort)
  if (params?.tripId) searchParams.set('tripId', params.tripId)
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
  api<{ reactions: any; mine: string | null; likedBy?: string[] }>(`/achievements/${encodeURIComponent(id)}/reaction`, { method: 'PUT', json: { reaction } })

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

// ---------------------------------------------------------------------------
// ADVENTURE STORIES extensions
// ---------------------------------------------------------------------------

export const editAchievementComment = (id: string, commentId: string, body: string) =>
  api<{ ok: boolean }>(`/achievements/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`, { method: 'PATCH', json: { body } })

export const likeAchievementComment = (id: string, commentId: string) =>
  api<{ liked: boolean; likeCount: number }>(`/achievements/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/like`, { method: 'PUT' })

export const reportStory = (id: string, input: { targetType: 'post' | 'comment' | 'photo'; targetId: string; reason: string; details?: string }) =>
  api<{ ok: boolean; already?: boolean }>(`/achievements/${encodeURIComponent(id)}/report`, { method: 'POST', json: input })

export const moderateStory = (id: string, action: string, reason?: string) =>
  api<{ ok: boolean; removed?: boolean; achievement?: any }>(`/achievements/${encodeURIComponent(id)}/moderate`, { method: 'POST', json: { action, reason } })

export const moderateStoryComment = (id: string, commentId: string, action: string, reason?: string) =>
  api<{ ok: boolean }>(`/achievements/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/moderate`, { method: 'POST', json: { action, reason } })

export const rejectAchievement = (id: string, reason: string) =>
  api<{ ok: boolean }>(`/achievements/${encodeURIComponent(id)}/approve`, { method: 'PATCH', json: { approved: false, reason } })

export const useCommunityAdmin = (status?: string) =>
  useQuery({
    queryKey: ['community-admin', status ?? ''],
    queryFn: () => api<any>(`/achievements/admin/community${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  })

export const restrictStoryPosting = (hikerSub: string, days: number, reason?: string) =>
  api<{ ok: boolean; restrictedUntil?: number }>(`/achievements/admin/restrict`, { method: 'POST', json: { hikerSub, days, reason } })

export const liftStoryRestriction = (hikerSub: string, reason?: string) =>
  api<{ ok: boolean }>(`/achievements/admin/restrict`, { method: 'POST', json: { hikerSub, lift: true, reason } })

export const resolveStoryReport = (reportId: string, outcome: 'actioned' | 'dismissed', reason?: string) =>
  api<{ ok: boolean }>(`/achievements/admin/reports/resolve`, { method: 'POST', json: { reportId, outcome, reason } })

export const useStoryPrefs = () =>
  useQuery({
    queryKey: ['story-prefs'],
    queryFn: () => api<{ prefs: any }>(`/achievements/me/prefs`),
  })

export const saveStoryPrefs = (prefs: Record<string, boolean>) =>
  api<{ prefs: any }>(`/achievements/me/prefs`, { method: 'PUT', json: prefs })

export const searchStoryMembers = (q: string) =>
  api<{ members: { sub: string; name: string }[] }>(`/achievements/members/search?q=${encodeURIComponent(q)}`)

// ---------------------------------------------------------------------------
// RAMBLER – the annual mountain expedition
// ---------------------------------------------------------------------------

export type RamblerEdition = {
  id: string
  year: number
  name: string
  editionAt: number | null
  timezone: string | null
  location: string | null
  meetingPoint: string | null
  description: string | null
  routeName: string | null
  routeUrl: string | null
  trailId: string | null
  tripId: string | null
  distanceKm: number | null
  elevationM: number | null
  durationMin: number | null
  expectedDurationText: string | null
  difficulty: string | null
  requiredEquipment: string | null
  eligibility: string | null
  safetyInstructions: string | null
  registrationStatus: string
  registrationUrl: string | null
  reportText: string | null
  published: boolean
  archived: boolean
  bannerUrl: string | null
  photos: { id: string; src: string; caption: string | null; isBanner: boolean }[]
  organisers: { id: string; hikerSub: string | null; displayName: string; role: string }[]
  announcements: { id: string; title: string; body: string; publishedAt: number }[]
  finisherCount: number
  updatedAt: number
}

export type RamblerFinisher = { sub: string; name: string; completedOn: string }

export const useRambler = () =>
  useQuery({
    queryKey: ['rambler'],
    queryFn: () => api<{ upcoming: RamblerEdition | null; editions: RamblerEdition[]; hallOfFame: (RamblerFinisher & { editionId: string; year: number; editionName: string })[]; canManage: boolean; isMasterAdmin: boolean }>(`/rambler`),
  })

export const useRamblerEdition = (editionId: string | undefined) =>
  useQuery({
    queryKey: ['rambler-edition', editionId],
    enabled: Boolean(editionId),
    queryFn: () => api<{ edition: RamblerEdition; finishers: RamblerFinisher[]; canManage: boolean; isMasterAdmin: boolean }>(`/rambler/${encodeURIComponent(editionId!)}`),
  })

export const useRamblerFinishersAdmin = (editionId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['rambler-finishers-admin', editionId],
    enabled: enabled && Boolean(editionId),
    queryFn: () => api<{ finishers: (RamblerFinisher & { verifiedBy: string; verifiedAt: number; revokedAt: number | null; revokeReason: string | null })[] }>(`/rambler/${encodeURIComponent(editionId!)}/finishers`),
  })

export const useMemberRambler = (sub: string | undefined) =>
  useQuery({
    queryKey: ['rambler-member', sub],
    enabled: Boolean(sub),
    queryFn: () => api<{ completions: { editionId: string; year: number; name: string; completedOn: string }[]; private: boolean }>(`/rambler/members/${encodeURIComponent(sub!)}`),
  })

export const createRamblerEdition = (input: Record<string, unknown>) => api<{ edition: RamblerEdition }>(`/rambler`, { method: 'POST', json: input })
export const updateRamblerEdition = (editionId: string, input: Record<string, unknown>) => api<{ edition: RamblerEdition }>(`/rambler/${encodeURIComponent(editionId)}`, { method: 'PATCH', json: input })
export const publishRamblerEdition = (editionId: string) => api<{ edition: RamblerEdition }>(`/rambler/${encodeURIComponent(editionId)}/publish`, { method: 'POST', json: {} })
export const unpublishRamblerEdition = (editionId: string) => api<{ edition: RamblerEdition }>(`/rambler/${encodeURIComponent(editionId)}/unpublish`, { method: 'POST', json: {} })
export const archiveRamblerEdition = (editionId: string) => api<{ edition: RamblerEdition }>(`/rambler/${encodeURIComponent(editionId)}/archive`, { method: 'POST', json: {} })
export const restoreRamblerEdition = (editionId: string) => api<{ edition: RamblerEdition }>(`/rambler/${encodeURIComponent(editionId)}/restore`, { method: 'POST', json: {} })
export const completeRamblerEdition = (editionId: string) => api<{ edition: RamblerEdition }>(`/rambler/${encodeURIComponent(editionId)}/complete`, { method: 'POST', json: {} })
export const addRamblerAnnouncement = (editionId: string, input: { title: string; body: string }) => api<{ ok: boolean; id: string }>(`/rambler/${encodeURIComponent(editionId)}/announcements`, { method: 'POST', json: input })
export const addRamblerOrganiser = (editionId: string, input: { displayName: string; role: string; hikerSub?: string | null }) => api<{ ok: boolean; id: string }>(`/rambler/${encodeURIComponent(editionId)}/organisers`, { method: 'POST', json: input })
export const removeRamblerOrganiser = (editionId: string, id: string) => api<{ ok: boolean }>(`/rambler/${encodeURIComponent(editionId)}/organisers/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const verifyRamblerFinisher = (editionId: string, input: { hikerSub: string; completedOn: string; note?: string | null }) => api<{ ok: boolean }>(`/rambler/${encodeURIComponent(editionId)}/finishers`, { method: 'POST', json: input })
export const revokeRamblerFinisher = (editionId: string, input: { hikerSub: string; reason: string }) => api<{ ok: boolean }>(`/rambler/${encodeURIComponent(editionId)}/finishers/revoke`, { method: 'POST', json: input })
export const uploadRamblerPhoto = (editionId: string, file: File, opts?: { caption?: string; isBanner?: boolean }) => {
  const form = new FormData()
  form.append('file', file)
  if (opts?.caption) form.append('caption', opts.caption)
  if (opts?.isBanner) form.append('isBanner', '1')
  return api<{ ok: boolean; photo: { id: string; src: string; isBanner: boolean } }>(`/rambler/${encodeURIComponent(editionId)}/photos`, { method: 'POST', body: form })
}
export const deleteRamblerPhoto = (editionId: string, id: string) => api<{ ok: boolean }>(`/rambler/${encodeURIComponent(editionId)}/photos/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const reorderRamblerPhotos = (editionId: string, photoIds: string[]) => api<{ ok: boolean }>(`/rambler/${encodeURIComponent(editionId)}/photos/reorder`, { method: 'PATCH', json: { photoIds } })
export const updateRamblerAnnouncement = (editionId: string, annId: string, input: { title: string; body: string }) => api<{ ok: boolean; id: string }>(`/rambler/${encodeURIComponent(editionId)}/announcements/${encodeURIComponent(annId)}`, { method: 'PATCH', json: input })
export const deleteRamblerAnnouncement = (editionId: string, annId: string) => api<{ ok: boolean }>(`/rambler/${encodeURIComponent(editionId)}/announcements/${encodeURIComponent(annId)}`, { method: 'DELETE' })
export const duplicateRamblerEdition = (editionId: string) => api<{ ok: boolean; duplicateId: string; duplicateName: string }>(`/rambler/${encodeURIComponent(editionId)}/duplicate`, { method: 'POST', json: {} })

export const previewRamblerImport = (csv: string) => api<{ header: string[]; rows: Array<{ rowIndex: number; data: Record<string, string>; errors: string[]; warnings: string[]; duplicate: { id: string; name: string; year: number; exact: boolean } | null; valid: boolean }>; total: number; valid: number; parseErrors?: string[] }>(`/rambler/import/preview`, { method: 'POST', body: csv, headers: { 'Content-Type': 'text/plain' } })
export const executeRamblerImport = (rows: Array<{ data: Record<string, string>; skip?: boolean; replaceId?: string; confirmReplace?: boolean }>) => api<{ results: Array<{ rowIndex: number; status: string; editionId?: string; message?: string }>; summary: { total: number; created: number; replaced: number; skipped: number; errors: number }; rolledBack?: boolean; rejected?: boolean }>(`/rambler/import/execute`, { method: 'POST', json: { rows } })

export const useMyCompletedHikes = () =>
  useQuery({
    queryKey: ['my-completed-hikes'],
    queryFn: () => api<{ hikes: { id: string; title: string; meetAt: number; region: string | null }[] }>(`/achievements/me/hikes`),
  })

export const useHikeAlbum = (tripId: string | undefined) =>
  useQuery({
    queryKey: ['hike-album', tripId],
    enabled: Boolean(tripId),
    queryFn: () => api<any>(`/achievements/hike/${encodeURIComponent(tripId!)}/album`),
  })



/** Upload one photograph onto a story post. Server keeps JPEG/PNG/WebP/GIF/AVIF up to 12 MB. */
export const uploadStoryPhoto = (achievementId: string, file: File, caption?: string) => {
  const form = new FormData()
  form.append('file', file)
  if (caption) form.append('caption', caption)
  return api<{ media: any }>(`/achievements/${encodeURIComponent(achievementId)}/photo`, { method: 'POST', body: form })
}

/**
 * Downscale a phone photo before upload so the feed stays fast: longest edge
 * 1920px, JPEG quality 0.82. Small or already-JPEG images pass through
 * untouched, and anything that fails to decode uploads as-is.
 */
export async function compressStoryPhoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  if (file.size <= 300 * 1024 && file.type === 'image/jpeg') return file
  try {
    const bitmap = await createImageBitmap(file)
    const longest = Math.max(bitmap.width, bitmap.height)
    const scale = longest > 1920 ? 1920 / longest : 1
    if (scale === 1 && file.type === 'image/jpeg' && file.size <= 2 * 1024 * 1024) {
      bitmap.close()
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close()
      return file
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
    if (!blob || blob.size >= file.size) return file
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
    return new File([blob], name, { type: 'image/jpeg' })
  } catch {
    return file
  }
}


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
    ? api<{ ok: boolean; sent: boolean; reason?: string; link?: string }>(`/admin/juniors/${encodeURIComponent(sub)}/resend`, { method: 'POST', json: {} })
    : api<{ ok: boolean; sent: boolean; reason?: string; link?: string }>('/junior/resend', { method: 'POST', json: { hikerSub: sub } })

export const juniorAdminConsentPdfUrl = (sub: string) => `/api/admin/juniors/${encodeURIComponent(sub)}/consent`

export async function fetchTrailEnrichment(_trailId: string): Promise<{ distanceKm: number; elevationM: number; difficulty: string; description: string | null }> {
  // Placeholder: return basic data from the existing trail record
  // In production, this would call external trail databases
  return Promise.resolve({ distanceKm: 0, elevationM: 0, difficulty: 'moderate', description: null })
}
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

/** My Achievements & Badges: the notification switch. */
export async function saveBadgePrefs(input: { notifyBadges?: boolean }): Promise<{ notifyBadges: boolean }> {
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

/** The public share view for a member's shared passport link. */
export async function fetchSharedPassport(token: string): Promise<PassportSharedView> {
  const response = await fetch(`/api/passport/public/${encodeURIComponent(token)}`, { credentials: 'omit' })
  if (!response.ok) throw new Error('This passport link is not active.')
  const body = (await response.json()) as { passport: PassportSharedView }
  return body.passport
}

export type { PassportSharedView }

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

export function setEquipmentCheck(
  tripId: string,
  input: { hikerSub: string; item: string; status: EquipmentStatus; note?: string | null; remarks?: string | null },
) {
  return api<{ ok: boolean }>(`/leader/hikes/${encodeURIComponent(tripId)}/equipment`, { method: 'POST', json: input })
}

/** The leader's attendance decision. Present also writes the existing attendance row. */
export function setLeaderAttendance(
  tripId: string,
  input: { hikerSub: string; status: 'present' | 'late' | 'not_arrived' | 'withdrawn'; note?: string | null; reason?: string | null },
) {
  return api<{ ok: boolean; status: string }>(`/leader/hikes/${encodeURIComponent(tripId)}/attendance`, {
    method: 'POST',
    json: input,
  })
}

export function checkInByCode(tripId: string, code: string) {
  return api<{ ok: boolean; name: string }>(`/leader/hikes/${encodeURIComponent(tripId)}/checkin`, {
    method: 'POST',
    json: { code },
  })
}

export function addLeaderNote(
  tripId: string,
  input: { kind: string; body: string; participantSub?: string | null },
) {
  return api<{ ok: boolean; id: string }>(`/leader/hikes/${encodeURIComponent(tripId)}/notes`, { method: 'POST', json: input })
}

export function reportLeaderIncident(tripId: string, form: FormData) {
  return api<{ ok: boolean; id: string }>(`/leader/hikes/${encodeURIComponent(tripId)}/incidents`, {
    method: 'POST',
    body: form,
  })
}

export const leaderSummaryUrl = (tripId: string) => `/api/leader/hikes/${encodeURIComponent(tripId)}/summary.csv`

export function setBriefingItem(tripId: string, item: string, done: boolean) {
  return api<{ ok: boolean }>(`/leader/hikes/${encodeURIComponent(tripId)}/briefing`, { method: 'POST', json: { item, done } })
}

export function addTripOperation(tripId: string, input: { kind: string; note?: string | null; subjectSub?: string | null }) {
  return api<{ ok: boolean; id: string }>(`/leader/hikes/${encodeURIComponent(tripId)}/operations`, { method: 'POST', json: input })
}

export function saveLeaderReport(
  tripId: string,
  input: {
    headcount?: number | null
    withdrawn?: number | null
    incidents?: boolean
    incidentsNote?: string | null
    lostGear?: string | null
    observations?: string | null
    status?: 'submitted' | 'verified'
  },
) {
  return api<{ ok: boolean; status: string }>(`/leader/hikes/${encodeURIComponent(tripId)}/report`, { method: 'PUT', json: input })
}

export const useLeaderGrants = (tripId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['leader-grants', tripId ?? ''],
    queryFn: () => api<{ leaders: { sub: string; name: string; membershipNumber: string | null; grantedAt: number }[] }>(
      `/leader/admin/leaders?tripId=${encodeURIComponent(tripId ?? '')}`,
    ),
    enabled: enabled && Boolean(tripId),
  })

export function grantLeaderAccess(tripId: string, hikerSub: string) {
  return api<{ ok: boolean }>('/leader/admin/leaders', { method: 'POST', json: { tripId, hikerSub } })
}

export function revokeLeaderAccess(tripId: string, hikerSub: string) {
  return api<{ ok: boolean }>('/leader/admin/leaders', { method: 'DELETE', json: { tripId, hikerSub } })
}

// Photo of the Month ---------------------------------------------------------

export const usePhotoMonthGallery = () =>
  useQuery({
    queryKey: ['photo-month'],
    queryFn: () => api<PhotoGalleryPayload>('/photo-month'),
  })

export const usePhotoMonthHome = () =>
  useQuery({
    queryKey: ['photo-month-home'],
    queryFn: () =>
      api<{
        card: {
          phase: string
          monthKey: string
          monthLabel: string
          title: string
          submissionDeadline: number
          votingDeadline: number
          winner: PhotoEntryView | null
        } | null
      }>('/photo-month/home'),
  })

export const usePhotoMonthSummary = (contestId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['photo-month-summary', contestId ?? ''],
    queryFn: () =>
      api<{
        contest: {
          id: string
          monthKey: string
          phase: string
          tieRule: string
          resultsConfirmedAt: number | null
          winnerEntryId: string | null
          runnerUpEntryId: string | null
          thirdEntryId: string | null
        }
        ranking: { id: string; title: string; status: string; submitterName: string; votes: number }[]
        suspicious: { voter_sub: string; ballots: number; changes: number }[]
      }>(`/photo-month/admin/contests/${encodeURIComponent(contestId ?? '')}/summary`),
    enabled: enabled && Boolean(contestId),
  })

/** The upload is sent as multipart, so it bypasses the JSON helper. */
export function submitPhotoEntry(form: FormData) {
  return api<{ ok: boolean; entryId: string }>('/photo-month/entry', { method: 'POST', body: form })
}

export function updatePhotoEntry(entryId: string, input: { title: string; description?: string | null; category: string; location?: string | null }) {
  return api<{ ok: boolean }>(`/photo-month/entry/${encodeURIComponent(entryId)}`, { method: 'PATCH', json: input })
}

export function withdrawPhotoEntry(entryId: string) {
  return api<{ ok: boolean }>(`/photo-month/entry/${encodeURIComponent(entryId)}`, { method: 'DELETE' })
}

export function votePhotoEntry(entryId: string) {
  return api<{ ok: boolean; entryId: string; unchanged?: boolean }>('/photo-month/vote', { method: 'POST', json: { entryId } })
}

export function createPhotoMonthContest(input: Record<string, unknown>) {
  return api<{ ok: boolean; id: string }>('/photo-month/admin/contests', { method: 'POST', json: input })
}

export function updatePhotoContest(contestId: string, input: Record<string, unknown>) {
  return api<{ ok: boolean }>(`/photo-month/admin/contests/${encodeURIComponent(contestId)}`, { method: 'PATCH', json: input })
}

export function moderatePhotoEntry(entryId: string, action: string, reason?: string) {
  return api<{ ok: boolean; status: string }>(`/photo-month/admin/entries/${encodeURIComponent(entryId)}/moderate`, {
    method: 'POST',
    json: { action, reason },
  })
}

export function confirmPhotoResults(contestId: string, winnerEntryId?: string) {
  return api<{ ok: boolean; winner: string | null; runnerUp: string | null; third: string | null }>(
    `/photo-month/admin/contests/${encodeURIComponent(contestId)}/results`,
    { method: 'POST', json: { winnerEntryId } },
  )
}

export function announcePhotoMonth(contestId: string, kind: string) {
  return api<{ ok: boolean; sent: number }>(`/photo-month/admin/contests/${encodeURIComponent(contestId)}/announce`, {
    method: 'POST',
    json: { kind },
  })
}
