import { AlertTriangle, Check, Leaf, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import {
  CLEANUP_CHECKLIST,
  ENV_KINDS,
  HAZARD_WARNING,
  type EnvKind,
} from '../../shared/leave-no-trace'
import { markEnvActivity, useLeaveNoTrace, verifyEnvContribution } from '../lib/api'
import { Button, Card, Field, Input, Select, Textarea, useToast } from './ui'

type Attendee = {
  sub: string
  name: string
  rsvpStatus?: string | null
  dateOfBirth?: string | null
}

function isPresent(person: Attendee): boolean {
  return person.rsvpStatus === 'checked_in'
}

/**
 * Leave No Trace panel on a trip page.
 *
 * A manager marks the trip as an environmental activity here (one
 * `trip_environment` row next to the trip — registration stays in `rsvps`).
 * Afterwards the manager verifies each present participant from the roster
 * already on this page; the server re-checks the present mark, so a
 * registration or a photo alone never earns a contribution.
 */
export function EnvTripPanel({
  tripId,
  canManage,
  attendees,
  photos,
}: {
  tripId: string
  canManage: boolean
  attendees: Attendee[]
  photos: { id: string; src: string; caption?: string | null }[]
}) {
  const { data } = useLeaveNoTrace()
  const activity = data?.activities.find((a) => a.tripId === tripId) ?? null
  const toast = useToast()
  const [kind, setKind] = useState<EnvKind>('cleanup_hike')
  const [objective, setObjective] = useState('')
  const [area, setArea] = useState('')
  const [supplies, setSupplies] = useState('')
  const [disposal, setDisposal] = useState('')
  const [safety, setSafety] = useState('')
  const [permissions, setPermissions] = useState(false)
  const [busy, setBusy] = useState(false)
  const [hours, setHours] = useState('')
  const [roles, setRoles] = useState<Record<string, string>>({})

  if (!activity && !canManage) return null

  const save = async () => {
    setBusy(true)
    try {
      await markEnvActivity(tripId, {
        kind,
        objective: objective.trim() || null,
        areaBoundaries: area.trim() || null,
        supplies: supplies.trim() || null,
        disposal: disposal.trim() || null,
        safetyNotes: safety.trim() || null,
        permissionsChecked: permissions,
      })
      toast('Saved as an environmental activity.')
      window.location.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the activity.')
    } finally {
      setBusy(false)
    }
  }

  const verify = async (sub: string, verify: boolean) => {
    setBusy(true)
    try {
      await verifyEnvContribution(tripId, {
        hikerSub: sub,
        verify,
        role: roles[sub] || 'participant',
        hours: hours === '' ? null : Number(hours),
      })
      toast(verify ? 'Participation verified.' : 'Verification removed.')
      window.location.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not verify participation.')
    } finally {
      setBusy(false)
    }
  }

  const presentPeople = attendees.filter(isPresent)

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <Leaf className="size-4 text-pine dark:text-accent" aria-hidden /> Leave No Trace activity
          </h2>
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-muted">
            Mark this event as environmental to run it under the Leave No Trace programme. Registration and attendance
            stay as they are. A member earns a contribution only when the organiser verifies a present participant
            below — joining or uploading a photo earns nothing.
          </p>
        </div>
        {activity ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-pine dark:text-accent">
            <ShieldCheck className="size-3.5" aria-hidden /> {activity.kindLabel}
          </span>
        ) : null}
      </div>

      {activity ? (
        <div className="mt-3 space-y-2 text-[12.5px] leading-relaxed">
          {activity.objective ? (
            <p>
              <span className="font-semibold">Objective:</span> {activity.objective}
            </p>
          ) : null}
          {activity.areaBoundaries ? (
            <p>
              <span className="font-semibold">Collection area:</span> {activity.areaBoundaries}
            </p>
          ) : null}
          {activity.supplies ? (
            <p>
              <span className="font-semibold">Supplies:</span> {activity.supplies}
            </p>
          ) : null}
          {activity.disposal ? (
            <p>
              <span className="font-semibold">Disposal:</span> {activity.disposal}
            </p>
          ) : null}
          {activity.meetingPoint ? (
            <p>
              <span className="font-semibold">Meeting point:</span> {activity.meetingPoint}
            </p>
          ) : null}
          <p>
            <span className="font-semibold">Permissions checked:</span> {activity.permissionsChecked ? 'Yes' : 'Not recorded'}
            {' · '}
            <span className="font-semibold">Verified so far:</span> {activity.verifiedCount}
          </p>
          {activity.safetyNotes ? (
            <p className="flex gap-2 rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>{activity.safetyNotes}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {canManage ? (
        <details className="mt-4" open={!activity}>
          <summary className="cursor-pointer text-[13px] font-semibold text-pine dark:text-accent">
            {activity ? 'Edit the activity details' : 'Set up this environmental activity'}
          </summary>
          <div className="mt-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Activity kind">
                <Select value={kind} onChange={(e) => setKind(e.target.value as EnvKind)}>
                  {ENV_KINDS.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <label className="flex items-start gap-2 pt-6 text-[12.5px] leading-relaxed">
                <input type="checkbox" checked={permissions} onChange={(e) => setPermissions(e.target.checked)} className="mt-0.5" />
                <span>Permissions and access for this area have been checked</span>
              </label>
            </div>
            <Field label="Environmental objective">
              <Textarea value={objective} onChange={(e) => setObjective(e.target.value)} rows={2} placeholder="What will this activity achieve, and where?" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Clean-up area and boundaries">
                <Textarea value={area} onChange={(e) => setArea(e.target.value)} rows={2} />
              </Field>
              <Field label="Gloves, bags and supplies">
                <Textarea value={supplies} onChange={(e) => setSupplies(e.target.value)} rows={2} />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Waste disposal arrangements">
                <Textarea value={disposal} onChange={(e) => setDisposal(e.target.value)} rows={2} placeholder="Where collected waste will be taken" />
              </Field>
              <Field label="Safety notes">
                <Textarea value={safety} onChange={(e) => setSafety(e.target.value)} rows={2} />
              </Field>
            </div>
            <p className="flex gap-2 rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{HAZARD_WARNING}</span>
            </p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {CLEANUP_CHECKLIST.map((item) => (
                <li key={item} className="flex items-start gap-2 text-[12px] text-muted">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-pine dark:text-accent" aria-hidden /> {item}
                </li>
              ))}
            </ul>
            <Button disabled={busy} onClick={() => void save()}>
              {activity ? 'Save changes' : 'Mark as environmental activity'}
            </Button>
          </div>
        </details>
      ) : null}

      {activity && canManage ? (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-[13px] font-semibold">Verify participation</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Only people marked present at the meeting point can be verified. The server checks the present mark again.
            One verification per member for this activity.
          </p>
          <div className="mt-3 max-w-[220px]">
            <Field label="Recorded hours (optional, all verified below)">
              <Input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Not recorded" />
            </Field>
          </div>
          {presentPeople.length ? (
            <ul className="mt-3 space-y-2">
              {presentPeople.map((person) => (
                <li key={person.sub} className="flex flex-wrap items-center gap-2 rounded-tile border border-line px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{person.name}</span>
                  <Select
                    value={roles[person.sub] ?? 'participant'}
                    onChange={(e) => setRoles((r) => ({ ...r, [person.sub]: e.target.value }))}
                    className="w-auto"
                    aria-label={`Role for ${person.name}`}
                  >
                    <option value="participant">Participant</option>
                    <option value="safety_briefing">Safety briefing</option>
                    <option value="logistics">Logistics and supplies</option>
                    <option value="team_lead">Team lead</option>
                  </Select>
                  <Button size="sm" disabled={busy} onClick={() => void verify(person.sub, true)}>
                    <Check className="size-3.5" aria-hidden /> Verify
                  </Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void verify(person.sub, false)} aria-label={`Remove verification for ${person.name}`}>
                    <Trash2 className="size-3.5" aria-hidden /> Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[12.5px] text-faint">
              Nobody is marked present yet. Use “Meeting point check” above, then verify here.
            </p>
          )}
          {attendees.length > presentPeople.length ? (
            <p className="mt-2 text-[11.5px] text-muted">
              {attendees.length - presentPeople.length} registered member(s) are not marked present, so they cannot be
              verified for this activity.
            </p>
          ) : null}
        </div>
      ) : null}

      {activity && photos.length ? (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-[13px] font-semibold">Activity photographs</h3>
          <p className="mt-1 text-[12px] text-muted">
            Use the normal photo upload on this page. After the activity, the organiser picks the before and after
            photographs in the report on the{' '}
            <Link to="/leave-no-trace" className="font-semibold text-pine dark:text-accent underline">
              Leave No Trace page
            </Link>
            .
          </p>
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {photos.slice(0, 8).map((photo) => (
              <img key={photo.id} src={photo.src} alt={photo.caption || 'Activity photograph'} className="aspect-[4/3] w-full rounded-control object-cover" loading="lazy" />
            ))}
          </div>
        </div>
      ) : null}

      {activity ? (
        <p className="mt-4 text-[12px] text-muted">
          <Link to="/leave-no-trace" className="font-semibold text-pine dark:text-accent underline">
            Open the Leave No Trace page
          </Link>{' '}
          to see the approved report and community impact.
        </p>
      ) : null}
    </Card>
  )
}
