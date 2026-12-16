import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import {
  ACHIEVEMENT_MILESTONES,
  achievementApprovedMessage,
  achievementCommentMessage,
  achievementCongratulationsMessage,
  achievementFeaturedMessage,
  achievementMilestone,
  achievementMilestoneMessage,
  achievementReplyMessage,
  notifyAchievementApproved,
  notifyAchievementComment,
  notifyAchievementCongratulated,
  notifyAchievementFeatured,
  notifyAchievementMilestone,
} from './notify'

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

const notice = {
  hikerName: 'Ayisha Khan',
  achievementTitle: 'Wadi Shawka loop',
  achievementId: 'ach-1',
  origin: 'https://hikes.example',
}

interface AuthorRow {
  title: string
  author_sub: string
  name: string
  email: string | null
}

const author: AuthorRow = { title: notice.achievementTitle, author_sub: 'author-1', name: notice.hikerName, email: 'ayisha@example.com' }

function fakeDb(
  rows: {
    achievement?: AuthorRow | null
    actor?: { name: string } | null
    parent?: { author_sub: string; name: string; email: string | null } | null
    count?: number
  } = {},
) {
  return {
    prepare(sql: string) {
      const chain = {
        bind: () => chain,
        first: async () => {
          if (sql.includes('FROM achievements a JOIN hikers h')) return rows.achievement === undefined ? author : rows.achievement
          if (sql.includes('FROM achievement_comments c JOIN hikers h')) return rows.parent ?? null
          if (sql.includes('SELECT COUNT(*) AS n FROM achievements')) return { n: rows.count ?? 0 }
          if (sql.includes('SELECT name FROM hikers')) return rows.actor === undefined ? { name: 'Sam Ito' } : rows.actor
          return null
        },
      }
      return chain
    },
  } as unknown as D1Database
}

function stubFetch(ok = true) {
  const mock = vi.fn(async () => new Response('{"id":"email-1"}', { status: ok ? 200 : 422 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

const sentBody = (mock: ReturnType<typeof stubFetch>) => JSON.parse((mock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('achievement notification wording', () => {
  it('tells the member their achievement is live, with the permalink', () => {
    const { subject, text } = achievementApprovedMessage(notice)
    expect(subject).toBe('Your achievement is live: Wadi Shawka loop')
    expect(text).toContain('Hi Ayisha Khan,')
    expect(text).toContain('has been approved and is now live')
    expect(text).toContain('https://hikes.example/achievements/ach-1')
  })

  it('tells the member their achievement is featured', () => {
    const { subject, text } = achievementFeaturedMessage(notice)
    expect(subject).toBe('Your achievement is featured: Wadi Shawka loop')
    expect(text).toContain('has been featured')
    expect(text).toContain('https://hikes.example/achievements/ach-1')
  })

  it('names the member who congratulated them', () => {
    const { subject, text } = achievementCongratulationsMessage({ ...notice, actorName: 'Ravi Kumar' })
    expect(subject).toBe('Ravi Kumar congratulated you: Wadi Shawka loop')
    expect(text).toContain('Ravi Kumar sent congratulations')
  })

  it('quotes a comment and a reply so the recipient knows what it says', () => {
    const comment = achievementCommentMessage({ ...notice, actorName: 'Ravi Kumar', comment: 'What a climb!' })
    expect(comment.subject).toBe('Ravi Kumar commented on Wadi Shawka loop')
    expect(comment.text).toContain('"What a climb!"')

    const reply = achievementReplyMessage({ ...notice, actorName: 'Ravi Kumar', comment: 'Agreed.' })
    expect(reply.subject).toBe('Ravi Kumar replied to your comment on Wadi Shawka loop')
    expect(reply.text).toContain('replied to your comment')
    expect(reply.text).toContain('"Agreed."')
  })

  it('names the badge the member just earned, and links the wall', () => {
    const { subject, text } = achievementMilestoneMessage({ ...notice, count: 5, badge: 'Trailblazer' })
    expect(subject).toBe('Badge unlocked: Trailblazer')
    expect(text).toContain('shared 5 achievements')
    expect(text).toContain('"Trailblazer" badge')
    expect(text).toContain('https://hikes.example/achievements')
  })

  it('only names count thresholds, not a count between them', () => {
    expect(achievementMilestone(1)?.badge).toBe('First Ascent')
    expect(achievementMilestone(5)?.badge).toBe('Trailblazer')
    expect(achievementMilestone(3)).toBeNull()
    expect(ACHIEVEMENT_MILESTONES.map((milestone) => milestone.count)).toEqual([1, 5, 10, 25, 50, 100])
  })
})

describe('achievement notification sending', () => {
  it('emails the author through the existing plumbing when approved', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementApproved(env(), fakeDb(), { achievementId: 'ach-1' })
    expect(result).toEqual({ sent: true, to: 'ayisha@example.com' })
    const body = sentBody(fetchMock)
    expect(body.to).toEqual(['ayisha@example.com'])
    expect(body.subject).toBe('Your achievement is live: Wadi Shawka loop')
  })

  it('emails the author when the achievement is featured', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementFeatured(env(), fakeDb(), { achievementId: 'ach-1' })
    expect(result).toEqual({ sent: true, to: 'ayisha@example.com' })
    expect(sentBody(fetchMock).subject).toBe('Your achievement is featured: Wadi Shawka loop')
  })

  it('notifies the achievement author about a top-level comment', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementComment(env(), fakeDb(), {
      achievementId: 'ach-1',
      actorSub: 'actor-1',
      comment: 'What a climb!',
    })
    expect(result).toEqual({ sent: true, to: 'ayisha@example.com' })
    expect(sentBody(fetchMock).text).toContain('Sam Ito commented on "Wadi Shawka loop"')
  })

  it('notifies the parent commenter about a reply, not the achievement author', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementComment(env(), fakeDb({ parent: { author_sub: 'commenter-1', name: 'Layla Haddad', email: 'layla@example.com' } }), {
      achievementId: 'ach-1',
      actorSub: 'actor-1',
      comment: 'Agreed.',
      parentId: 'comment-1',
    })
    expect(result).toEqual({ sent: true, to: 'layla@example.com' })
    expect(sentBody(fetchMock).subject).toBe('Sam Ito replied to your comment on Wadi Shawka loop')
  })

  it('never emails a member about their own comment or reply', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementComment(env(), fakeDb({ parent: { author_sub: 'actor-1', name: 'Sam Ito', email: 'sam@example.com' } }), {
      achievementId: 'ach-1',
      actorSub: 'actor-1',
      comment: 'Adding more detail.',
      parentId: 'comment-1',
    })
    expect(result).toEqual({ sent: false, reason: 'self' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('emails the author about congratulations, but not about their own reaction', async () => {
    const fetchMock = stubFetch()
    const sent = await notifyAchievementCongratulated(env(), fakeDb(), { achievementId: 'ach-1', actorSub: 'actor-1' })
    expect(sent).toEqual({ sent: true, to: 'ayisha@example.com' })
    expect(sentBody(fetchMock).subject).toBe('Sam Ito congratulated you: Wadi Shawka loop')

    const own = await notifyAchievementCongratulated(env(), fakeDb(), { achievementId: 'ach-1', actorSub: 'author-1' })
    expect(own).toEqual({ sent: false, reason: 'self' })
  })

  it('sends a badge notice only when the published count is a threshold', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementMilestone(env(), fakeDb({ count: 5 }), { achievementId: 'ach-1' })
    expect(result).toEqual({ sent: true, to: 'ayisha@example.com' })
    expect(sentBody(fetchMock).subject).toBe('Badge unlocked: Trailblazer')

    const between = await notifyAchievementMilestone(env(), fakeDb({ count: 6 }), { achievementId: 'ach-1' })
    expect(between).toEqual({ sent: false, reason: 'not-milestone' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('skips a member with no email address on file', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementApproved(env(), fakeDb({ achievement: { ...author, email: null } }), { achievementId: 'ach-1' })
    expect(result).toEqual({ sent: false, reason: 'no-email' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a missing achievement instead of throwing', async () => {
    stubFetch()
    expect(await notifyAchievementApproved(env(), fakeDb({ achievement: null }), { achievementId: 'gone' })).toEqual({
      sent: false,
      reason: 'no-achievement',
    })
  })

  it('surfaces an unconfigured email service to the caller', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAchievementApproved(env({ RESEND_API_KEY: undefined }), fakeDb(), { achievementId: 'ach-1' })
    expect(result).toEqual({ sent: false, reason: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
