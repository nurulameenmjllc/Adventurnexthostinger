import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'

import { BrandLockup } from '../components/Brand'
import { Button, Field, Input } from '../components/ui'
import { api } from '../lib/api'
import {
  JUNIOR_CONSENT_CONFIRMATION,
  JUNIOR_CONSENT_REVIEW_NOTE,
  JUNIOR_CONSENT_SECTIONS,
  JUNIOR_CONSENT_TITLE,
} from '../../shared/junior'

type Review = {
  hiker: {
    sub: string
    name: string
    legalName: string
    dateOfBirth: string | null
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
  documentVersion: string
  expiresAt: number
}

export function JuniorApprove() {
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
    queryKey: ['junior-approve', token],
    queryFn: () => api<Review>(`/junior/approve?token=${encodeURIComponent(token)}`),
    enabled: Boolean(token),
    retry: false,
  })

  const act = useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      api<{ ok: boolean; status: string }>('/junior/approve', { method: 'POST', json: { token, ...input } }),
    onSuccess: (result) => {
      setDone(result.status)
    },
    onError: (e: Error) => setError(e.message),
  })

  if (!token) {
    return (
      <Shell>
        <p className="text-[15px] font-semibold">No approval link</p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          This page needs the secure link from the parent/guardian email. Ask ADVENTUR NEXT to resend it.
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
          {done === 'approved'
            ? 'Consent signed — thank you'
            : done === 'rejected'
              ? 'Approval rejected'
              : 'Consent withdrawn'}
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          {done === 'approved'
            ? 'The Junior Hiker may now register for eligible hikes. A signed PDF copy is kept on their record; the club can email or show it to you on request.'
            : done === 'rejected'
              ? 'This Junior Hiker registration was rejected. They cannot join hikes. If this was a mistake, contact ADVENTUR NEXT to start again.'
              : 'Consent was withdrawn. The Junior Hiker is no longer eligible for future hikes until valid consent is signed again.'}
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

  const { hiker, guardian, documentVersion, expiresAt } = review.data
  const expiresLabel = new Date(expiresAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const canSign = guardianName.trim() && relationship.trim() && signature.trim() && confirmed && !act.isPending

  return (
    <div className="mx-auto max-w-[760px] px-5 pb-24 pt-6 sm:px-8 sm:pt-10">
      <div className="rounded-card border border-line bg-surface p-5 sm:p-7">
        <BrandLockup markSize={44} className="w-[180px] items-start text-left" />
        <h1 className="mt-5 text-[20px] font-semibold leading-snug">{JUNIOR_CONSENT_TITLE}</h1>
        <p className="mt-1 text-[12px] text-muted">
          Version {documentVersion} · Link expires {expiresLabel}
        </p>
        <p className="mt-3 rounded-tile border-l-2 border-warning bg-warning-soft px-3 py-2 text-[12px] leading-relaxed text-fg">
          {JUNIOR_CONSENT_REVIEW_NOTE}
        </p>

        <div className="mt-5 rounded-tile border border-line bg-surface-2/50 p-4 text-[13px] leading-relaxed">
          <p>
            <span className="font-semibold">Junior Hiker:</span> {hiker.name} (legal name {hiker.legalName})
            {hiker.age !== null ? `, age ${hiker.age}` : ''}{hiker.dateOfBirth ? `, date of birth ${hiker.dateOfBirth}` : ''}
          </p>
          <p className="mt-1">
            <span className="font-semibold">Status:</span> {hiker.statusLabel}
          </p>
          <p className="mt-1 text-[12px] text-muted">
            Opening this link does not consent on your behalf. Nothing is approved until you sign below. The Junior Hiker cannot sign for themselves.
          </p>
        </div>

        <div className="mt-6 max-w-[68ch] space-y-6">
          {JUNIOR_CONSENT_SECTIONS.map((section) => (
            <section key={section.heading}>
              <h2 className="text-[14px] font-semibold">{section.heading}</h2>
              {section.body.map((paragraph, i) => (
                <p key={i} className="mt-2 text-[13.5px] leading-relaxed text-muted">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>

        <form
          className="mt-8 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            if (canSign) {
              act.mutate({
                action: 'approve',
                guardianName: guardianName.trim(),
                relationship: relationship.trim(),
                mobile: mobile.trim(),
                signature: signature.trim(),
                confirmed: true,
              })
            }
          }}
        >
          <h2 className="text-[15px] font-semibold">Sign the consent</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Your full legal name *">
              <Input value={guardianName} maxLength={120} placeholder={guardian.name ?? 'Full legal name'} onChange={(e) => setGuardianName(e.target.value)} />
            </Field>
            <Field label="Your relationship to the Junior Hiker *">
              <Input value={relationship} maxLength={60} placeholder={guardian.relationship ?? 'Mother, father, legal guardian…'} onChange={(e) => setRelationship(e.target.value)} />
            </Field>
            <Field label="Your email (from the invitation)">
              <Input value={guardian.email} disabled />
            </Field>
            <Field label="Your mobile (with country code)">
              <Input value={mobile} placeholder="+971…" onChange={(e) => setMobile(e.target.value)} />
            </Field>
          </div>
          <Field label="Electronic signature — type your full legal name *" hint="This is recorded with the date, time and document version.">
            <Input value={signature} maxLength={120} placeholder="Type your full legal name" onChange={(e) => setSignature(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2.5 text-[13px] leading-relaxed">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-pine" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>{JUNIOR_CONSENT_CONFIRMATION}</span>
          </label>
          {error && <p className="text-[13px] text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="submit" variant="primary" loading={act.isPending} disabled={!canSign}>
              Sign and approve
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={act.isPending}
              onClick={() => {
                setError(null)
                act.mutate({ action: 'reject' })
              }}
            >
              Reject this registration
            </Button>
            <Button
              type="button"
              variant="ghost"
              loading={act.isPending}
              onClick={() => {
                setError(null)
                act.mutate({ action: 'withdraw' })
              }}
            >
              Withdraw consent
            </Button>
          </div>
          <p className="text-[12px] leading-relaxed text-muted">
            After you sign, this link stops working. To change details later, contact ADVENTUR NEXT or your member Settings page.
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
