import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'

import { BrandLockup } from '../components/Brand'
import { Button, Field, Input } from '../components/ui'
import { api } from '../lib/api'
import {
  JUNIOR_ALTERNATIVE_CONSENT_CONFIRMATION,
  JUNIOR_ALTERNATIVE_CONSENT_SECTIONS,
  JUNIOR_ALTERNATIVE_CONSENT_TITLE,
  JUNIOR_CONSENT_REVIEW_NOTE,
} from '../../shared/junior'

type Review = {
  kind: 'alternative'
  hiker: {
    sub: string
    name: string
    legalName: string
    age: number | null
    status: string
    statusLabel: string
  }
  guardian: {
    name: string | null
    relationship: string | null
    email: string
    mobile: string | null
    parentSub: string | null
  }
  trip: { id: string; title: string; meetAt: number }
  arrangement: {
    id: string
    reason: string
    supervisorName: string
    supervisorRole: string | null
    ageAppropriateness: string
    status: string
  }
  documentVersion: string
  expiresAt: number
}

export function JuniorAlternativeApprove() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [done, setDone] = useState<string | null>(null)
  const [guardianName, setGuardianName] = useState('')
  const [relationship, setRelationship] = useState('')
  const [mobile, setMobile] = useState('')
  const [signature, setSignature] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const review = useQuery({
    queryKey: ['junior-alternative-approve', token],
    queryFn: () => api<Review>(`/junior/alternative-approve?token=${encodeURIComponent(token)}`),
    enabled: Boolean(token),
    retry: false,
  })

  const act = useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      api<{ ok: boolean; status: string }>('/junior/alternative-approve', { method: 'POST', json: { token, ...input } }),
    onSuccess: (result) => setDone(result.status),
    onError: (e: Error) => setError(e.message),
  })

  if (!token) {
    return (
      <Shell>
        <p className="text-[15px] font-semibold">No consent link</p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          This page needs the secure link from the email about this hike&apos;s alternative supervision arrangement. Ask ADVENTUR NEXT to resend it.
        </p>
      </Shell>
    )
  }

  if (review.isLoading) {
    return (
      <Shell>
        <p className="text-[13px] text-muted">Loading the consent document…</p>
      </Shell>
    )
  }

  if (done) {
    return (
      <Shell>
        <p className="text-[18px] font-semibold">
          {done === 'signed'
            ? 'Consent signed — thank you'
            : done === 'rejected'
              ? 'Arrangement refused'
              : 'Consent withdrawn'}
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          {done === 'signed'
            ? 'You signed the hike-specific alternative supervision consent. It applies to this one hike only, and only once the organiser approves the record. Until then the Junior Hiker may take part only with a parent or legal guardian on the hike.'
            : done === 'rejected'
              ? 'You refused this alternative supervision arrangement. The Junior Hiker may take part in this hike only with a parent or legal guardian attending.'
              : 'Consent for this alternative arrangement was withdrawn. The Junior Hiker may take part in this hike only with a parent or legal guardian attending.'}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <a href="/signin" className="inline-flex h-10 items-center rounded-control bg-pine px-4 text-[13px] font-medium text-white">
            Sign in
          </a>
          <a href="/" className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-[13px] font-medium">
            Go to ADVENTUR NEXT
          </a>
        </div>
      </Shell>
    )
  }

  if (review.error || !review.data) {
    return (
      <Shell>
        <p className="text-[15px] font-semibold">This link cannot be used</p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          {review.error instanceof Error ? review.error.message : 'The link may have expired or already been used.'}
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          Ask ADVENTUR NEXT to resend the invitation. Each link is single-use and valid for 7 days.
        </p>
      </Shell>
    )
  }

  const { hiker, guardian, trip, arrangement, documentVersion, expiresAt } = review.data
  const expiresLabel = new Date(expiresAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const hikeLabel = new Date(trip.meetAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const canSign = guardianName.trim() && relationship.trim() && signature.trim() && confirmed && !act.isPending

  return (
    <div className="mx-auto max-w-[760px] px-5 pb-24 pt-6 sm:px-8 sm:pt-10">
      <div className="rounded-card border border-line bg-surface p-5 sm:p-7">
        <BrandLockup markSize={44} className="w-[180px] items-start text-left" />
        <h1 className="mt-5 text-[20px] font-semibold leading-snug">{JUNIOR_ALTERNATIVE_CONSENT_TITLE}</h1>
        <p className="mt-1 text-[12px] text-muted">
          Version {documentVersion} · Link expires {expiresLabel}
        </p>
        <p className="mt-3 rounded-tile border-l-2 border-warning bg-warning-soft px-3 py-2 text-[12px] leading-relaxed text-fg">
          {JUNIOR_CONSENT_REVIEW_NOTE}
        </p>

        <div className="mt-5 rounded-tile border border-line bg-surface-2/50 p-4 text-[13px] leading-relaxed">
          <p>
            <span className="font-semibold">Junior Hiker:</span> {hiker.name} (legal name {hiker.legalName})
            {hiker.age !== null ? `, age ${hiker.age}` : ''}
          </p>
          <p className="mt-1">
            <span className="font-semibold">Status:</span> {hiker.statusLabel}
          </p>
          <p className="mt-1">
            <span className="font-semibold">Hike:</span> {trip.title} · {hikeLabel}
          </p>
          <p className="mt-1">
            <span className="font-semibold">Designated responsible adult:</span> {arrangement.supervisorName}
            {arrangement.supervisorRole ? ` (${arrangement.supervisorRole})` : ''}
          </p>
          <p className="mt-1">
            <span className="font-semibold">Reason parent/guardian accompaniment is not required:</span> {arrangement.reason}
          </p>
          <p className="mt-1">
            <span className="font-semibold">Why this is appropriate:</span> {arrangement.ageAppropriateness}
          </p>
          <p className="mt-1 text-[12px] text-muted">
            Opening this link does not consent on your behalf. This arrangement is valid only for this one hike, only after you sign, and only once the organiser approves it.
          </p>
        </div>

        <div className="mt-5 space-y-4 text-[13px] leading-relaxed">
          {JUNIOR_ALTERNATIVE_CONSENT_SECTIONS.map((section) => (
            <section key={section.heading}>
              <h2 className="text-[14px] font-semibold">{section.heading}</h2>
              {section.body.map((paragraph, i) => (
                <p key={i} className="mt-1.5 text-muted">{paragraph}</p>
              ))}
            </section>
          ))}
        </div>

        <form
          className="mt-6 space-y-4 border-t border-line pt-5"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            act.mutate({ action: 'approve', guardianName, relationship, mobile, signature, confirmed })
          }}
        >
          <h2 className="text-[15px] font-semibold">Sign this consent</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Your full legal name">
              <Input value={guardianName} onChange={(e) => setGuardianName(e.target.value)} placeholder={guardian.name ?? ''} required />
            </Field>
            <Field label="Relationship to the Junior Hiker">
              <Input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder={guardian.relationship ?? 'Parent'} required />
            </Field>
            <Field label="Mobile (with country code)">
              <Input value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder={guardian.mobile ?? '+971…'} />
            </Field>
            <Field label="Verified email">
              <Input value={guardian.email} disabled />
            </Field>
          </div>
          <Field label="Electronic signature — type your full legal name">
            <Input value={signature} onChange={(e) => setSignature(e.target.value)} required />
          </Field>
          <label className="flex items-start gap-2.5 text-[13px] leading-relaxed">
            <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>{JUNIOR_ALTERNATIVE_CONSENT_CONFIRMATION}</span>
          </label>
          {error && <p className="text-[13px] text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={!canSign} loading={act.isPending}>
              Sign consent for this hike
            </Button>
            <Button
              type="button" variant="secondary" loading={act.isPending}
              onClick={() => { setError(null); act.mutate({ action: 'reject' }) }}
            >
              Refuse this arrangement
            </Button>
            <Button
              type="button" variant="ghost" loading={act.isPending}
              onClick={() => { setError(null); act.mutate({ action: 'withdraw' }) }}
            >
              Withdraw consent
            </Button>
          </div>
          <p className="text-[12px] leading-relaxed text-muted">
            After you sign, this link stops working. This consent covers this one hike only.
          </p>
        </form>
      </div>
      <p className="mt-4 text-center text-[11.5px] text-muted">Document version {documentVersion}</p>
    </div>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[560px] px-5 pb-24 pt-10 sm:px-8">
      <div className="rounded-card border border-line bg-surface p-6 sm:p-7">
        <BrandLockup markSize={44} className="mb-5 w-[180px] items-start text-left" />
        {children}
      </div>
    </div>
  )
}
