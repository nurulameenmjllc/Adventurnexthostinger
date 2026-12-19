// The organiser's Junior Hiker supervision panel for one hike: the mode text,
// the alternative-arrangement status, the propose form and the junior list.
// Lifted verbatim out of TripDetail.tsx so the hike page stays readable;
// props and rendering are unchanged.

import { Button, inputClass } from './ui'
import type { TripJuniorParticipant, TripJuniorSupervision } from '../../shared/types'

export function JuniorSupervisionPanel(props: {
  supervision: TripJuniorSupervision
  participants: TripJuniorParticipant[] | null
  canPropose: boolean
  reason: string
  supervisor: string
  supervisorRole: string
  ageOk: string
  confirm: boolean
  onReason: (v: string) => void
  onSupervisor: (v: string) => void
  onSupervisorRole: (v: string) => void
  onAgeOk: (v: string) => void
  onConfirm: (v: boolean) => void
  onPropose: () => void
  proposing: boolean
  onDecide: (a: 'approve' | 'reject' | 'revoke') => void
  deciding: boolean
  onSendLink: (sub: string) => void
  sending: boolean
  error: string | null
}) {
  const { supervision, participants } = props
  const alt = supervision.alternative
  const record = supervision.alternativeRecord ?? null
  const modeLabel =
    supervision.mode === 'alternative_supervision'
      ? 'Alternative Supervision Arrangement – Approval Required'
      : supervision.mode === 'adults_only'
        ? 'Adults only (18+)'
        : 'Parent/Legal Guardian Accompaniment Mandatory'
  const statusLabel: Record<string, string> = {
    none: 'No alternative record',
    pending: 'Pending parent consent / organiser approval',
    approved: 'Approved for this hike only',
    rejected: 'Rejected',
    revoked: 'Revoked',
    withdrawn: 'Withdrawn',
    expired: 'Expired',
  }
  const canProposeValid = props.reason.trim() && props.supervisor.trim() && props.ageOk.trim() && props.confirm && !props.proposing
  return (
    <div>
      <h3 className="text-[13px] font-semibold">Junior Hiker supervision</h3>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
        <span className="font-medium text-fg">{modeLabel}.</span>{' '}
        {supervision.mode === 'alternative_supervision'
          ? 'A Junior Hiker may join only with a parent/guardian on this hike, or under the approved hike-specific alternative below after the parent/guardian signs for this hike.'
          : supervision.mode === 'adults_only'
            ? 'No Junior Hiker may join.'
            : 'Every Junior Hiker on this hike must have their parent or legal guardian registered for this same hike. General consent alone never allows attendance alone.'}
      </p>

      {supervision.mode === 'alternative_supervision' && (
        <div className="mt-3 rounded-tile border border-line bg-surface-2/50 p-3 text-[12px] leading-relaxed">
          <p>
            <span className="font-medium">Alternative status:</span> {statusLabel[alt.status] ?? alt.status}
          </p>
          {alt.supervisorName && (
            <p className="mt-0.5">
              <span className="font-medium">Designated responsible adult:</span> {alt.supervisorName}
            </p>
          )}
          {record && (
            <>
              <p className="mt-0.5">
                <span className="font-medium">Reason:</span> {record.reason}
              </p>
              <p className="mt-0.5">
                <span className="font-medium">Appropriate for age/activity:</span> {record.ageAppropriateness}
              </p>
            </>
          )}
          <p className="mt-0.5">
            Parent/guardian consent signed: <span className="font-medium">{alt.parentConsentSigned ? 'yes' : 'not yet'}</span>
            {' · '}Organiser approved: <span className="font-medium">{alt.organiserApproved ? 'yes' : 'not yet'}</span>
            {' · '}Junior Hikers covered: <span className="font-medium">{alt.juniorCount}</span>
          </p>
          {alt.status !== 'none' && (
            <>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {alt.status === 'pending' && (
              <>
            <Button size="sm" variant="secondary" loading={props.deciding} disabled={!alt.parentConsentSigned} title={!alt.parentConsentSigned ? 'A parent/guardian must sign specific consent for this hike first.' : undefined} onClick={() => props.onDecide('approve')}>
              Approve arrangement
            </Button>
            <Button size="sm" variant="secondary" loading={props.deciding} onClick={() => props.onDecide('reject')}>
              Reject
            </Button>
              </>
            )}
            {(alt.status === 'approved' || alt.status === 'expired') && (
            <Button size="sm" variant="ghost" loading={props.deciding} onClick={() => props.onDecide('revoke')}>
              Revoke
            </Button>
            )}
          </div>
          {alt.status === 'pending' && !alt.parentConsentSigned && (
          <p className="mt-1.5 text-[11.5px] text-muted">
            Approve is blocked until a parent/guardian has signed the hike-specific consent. Approval applies to this hike only.
          </p>
          )}
          {alt.status === 'approved' && (
          <p className="mt-1.5 text-[11.5px] text-muted">
            Approved for this hike only.
          </p>
          )}
            </>
          )}
        </div>
      )}

      {props.canPropose && (
        <div className="mt-3 space-y-2.5 border-t border-line pt-3">
          <p className="text-[12px] font-semibold">Propose or replace the alternative arrangement</p>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Reason parent/guardian accompaniment is not required</span>
            <textarea className={inputClass + ' min-h-[64px] w-full'} value={props.reason} onChange={(e) => props.onReason(e.target.value)} placeholder="Why this hike needs an alternative arrangement" />
          </label>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Designated responsible adult (name)</span>
              <input className={inputClass + ' w-full'} value={props.supervisor} onChange={(e) => props.onSupervisor(e.target.value)} placeholder="Full name" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Supervisor role (optional)</span>
              <input className={inputClass + ' w-full'} value={props.supervisorRole} onChange={(e) => props.onSupervisorRole(e.target.value)} placeholder="e.g. Assistant hike leader" />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Why appropriate for the child’s age and this activity</span>
            <textarea className={inputClass + ' min-h-[56px] w-full'} value={props.ageOk} onChange={(e) => props.onAgeOk(e.target.value)} placeholder="Age, activity and supervision fit" />
          </label>
          <label className="flex items-start gap-2 text-[12px] leading-relaxed">
            <input type="checkbox" className="mt-0.5" checked={props.confirm} onChange={(e) => props.onConfirm(e.target.checked)} />
            <span>I confirm this arrangement is appropriate for the Junior Hiker’s age and this activity.</span>
          </label>
          <Button size="sm" disabled={!canProposeValid} loading={props.proposing} onClick={props.onPropose}>
            Propose arrangement
          </Button>
          <p className="text-[11.5px] leading-relaxed text-muted">
            Proposing sends each Junior Hiker’s parent/guardian a secure, single-use link for this hike. Nothing is approved until they sign and you approve the record.
          </p>
        </div>
      )}

      {participants && participants.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[12px] font-semibold">Junior Hikers on this hike</p>
          <ul className="mt-2 space-y-2">
            {participants.map((p) => (
              <li key={p.sub} className="rounded-tile border border-line px-3 py-2 text-[12px] leading-relaxed">
                <p className="font-medium text-fg">
                  {p.name} <span className="font-normal text-muted">· {p.status}</span>
                </p>
                <p className="text-muted">
                  Parent/guardian: {p.parentName ?? 'on the consent form'} · Registered on this hike:{' '}
                  <span className="font-medium text-fg">{p.parentRegistered ? 'yes' : 'no'}</span>
                </p>
                <p className="text-muted">
                  Supervision:{' '}
                  <span className="font-medium text-fg">
                    {p.route === 'parent_accompanying'
                      ? 'Confirmed — parent/guardian accompanying'
                      : p.route === 'alternative'
                        ? 'Confirmed — approved alternative for this hike'
                        : 'Not confirmed'}
                  </span>
                </p>
                {p.blockReason && <p className="mt-0.5 text-warning">{p.blockReason}</p>}
                {supervision.mode === 'alternative_supervision' && p.route === 'blocked' && (
                  <Button size="sm" variant="secondary" className="mt-1.5" loading={props.sending} onClick={() => props.onSendLink(p.sub)}>
                    Send consent link to parent/guardian
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Medical details, date of birth and parent contact details are never shown here.
          </p>
        </div>
      )}

      {props.error && <p className="mt-2 text-[12px] text-danger">{props.error}</p>}
    </div>
  )
}
