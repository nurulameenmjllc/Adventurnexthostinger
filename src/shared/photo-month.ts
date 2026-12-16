/**
 * Photo of the Month. Shared so the page, the admin panel and the worker agree
 * on the competition phases, the categories and what a submission carries.
 *
 * A competition moves through fixed phases, computed from its configured dates
 * and its status. Nothing opens early: the server reads the phase on every
 * write, so a hidden button is never the guard.
 */

export const PHOTO_CATEGORIES = [
  'Mountain & Summit',
  'Wadi & Waterfalls',
  'Landscapes & Scenery',
  'Wildlife & Nature',
  'Hiking Moments',
  'Sunrise & Sunset',
  'Adventure & Exploration',
  'Group Memories',
] as const

export type PhotoCategory = (typeof PHOTO_CATEGORIES)[number]

/** upcoming → submissions → voting → results → announced → archived */
export type PhotoPhase = 'upcoming' | 'submissions' | 'voting' | 'results' | 'announced' | 'archived'

export type PhotoEntryStatus = 'submitted' | 'approved' | 'rejected' | 'hidden' | 'withdrawn' | 'disqualified'

export const PHOTO_ACCEPTED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']

export const PHOTO_MAX_BYTES_DEFAULT = 10 * 1024 * 1024
export const PHOTO_MAX_ENTRIES_DEFAULT = 3

/** The phase a contest is in at `at`, from its stored status and its dates. */
export function photoPhase(
  contest: {
    status: string
    submission_opens_at?: number | null
    submission_deadline: number
    voting_opens_at?: number | null
    voting_deadline: number
    results_confirmed_at?: number | null
  },
  at = Date.now(),
): PhotoPhase {
  if (contest.status === 'archived') return 'archived'
  if (contest.status === 'announced' || contest.results_confirmed_at != null) return 'announced'
  if (contest.status === 'closed') return 'results'
  const opens = Number(contest.submission_opens_at ?? 0)
  if (at < opens) return 'upcoming'
  if (at <= Number(contest.submission_deadline)) return 'submissions'
  const votingOpens = Number(contest.voting_opens_at ?? contest.submission_deadline)
  if (at < votingOpens) return 'results'
  if (at <= Number(contest.voting_deadline)) return 'voting'
  return 'results'
}

export function photoPhaseLabel(phase: PhotoPhase): string {
  return (
    {
      upcoming: 'Upcoming',
      submissions: 'Submissions open',
      voting: 'Voting open',
      results: 'Voting closed',
      announced: 'Winner announced',
      archived: 'Archived',
    }[phase] ?? phase
  )
}

/** "December 2026" from a `2026-12` month key. */
export function monthLabel(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number)
  if (!year || !month) return monthKey
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

export interface PhotoEntryView {
  id: string
  title: string
  description: string | null
  category: string | null
  location: string | null
  tripId: string | null
  photographerSub: string
  photographerName: string
  src: string
  status: PhotoEntryStatus
  createdAt: number
  voteCount: number | null
  isMine: boolean
  place: 1 | 2 | 3 | null
  rejectionReason: string | null
}

export interface PhotoContestView {
  id: string
  monthKey: string
  monthLabel: string
  title: string
  description: string | null
  status: string
  phase: PhotoPhase
  submissionOpensAt: number | null
  submissionDeadline: number
  votingOpensAt: number | null
  votingDeadline: number
  maxEntries: number
  maxBytes: number
  showVotes: boolean
  allowVoteChange: boolean
  tieRule: string
  entries: PhotoEntryView[]
  results: { winner: PhotoEntryView | null; runnerUp: PhotoEntryView | null; third: PhotoEntryView | null }
  resultsConfirmedAt: number | null
  myVotes: string | null
  mySubmitted: number
  canSubmit: boolean
  canVote: boolean
}

export interface PhotoArchiveItem {
  monthKey: string
  monthLabel: string
  winner: PhotoEntryView | null
  runnerUp: PhotoEntryView | null
  third: PhotoEntryView | null
  voteCount: number | null
}

export interface PhotoGalleryPayload {
  contest: PhotoContestView | null
  archive: PhotoArchiveItem[]
  totals: { wins: number; runnerUps: number; entries: number } | null
}
