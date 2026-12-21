import { Award, CalendarDays, Clock, Compass, Mail, MapPin, MessageCircle, Mountain, Pencil, Plus, Route, ShieldAlert, Trash2, TrendingUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'

import { AchievementCard } from '../components/achievement-card'
import { LogForm } from '../components/forms'
import { GearGlyph } from '../components/gear'
import { GEAR_ITEMS } from '../../shared/gear'
import { LogRow } from '../components/logs'
import { DateBlock, MountainScene, NO_ROUTE_LABEL, distanceLabel, hasRoute } from '../components/trail'
import { Avatar, BadgeChips, Button, Card, ConfirmDialog, Dialog, Field, Input, Select, EmptyState, Skeleton, Textarea, useToast } from '../components/ui'
import { InternationalPhoneInput } from '../components/phone-input'
import {
  adminDeleteHiker,
  adminUpdateHiker,
  logAttendanceForMember,
  requestHikerPasswordChange,
  useHiker,
  useMe,
  useHikers,
  useMemberAchievements,
  useMemberPastTrips,
  useAchievements,
  useMemberRambler,
  useHallMember,
  useTrails,
  useApiMutation,
  api,
} from '../lib/api'
import { avatarUrl, count, duration, fullDate, km, metres, timeOfDay } from '../lib/format'
import { PACES, UAE_EMIRATES, type Hiker, type Trail, type Trip } from '../../shared/types'
import { HIKING_YEAR_LABELS, hikingYearsLabelForStored, hikingYearsOptionForStored, storedNumberForPickedRange } from '../../shared/hiking-years'
import { formatHikerName, formatHikerNameLive } from '../../shared/hiker-name'
import { BLOOD_TYPES, RELATIONSHIPS, optionsWith } from '../lib/profile-options'

const EMPTY_ADMIN_FORM = { trailId: '', trailName: '', hikedOn: '', distanceKm: '', elevationM: '', hours: '' }

export function HikerProfile() {
  const { sub } = useParams()
  const { data, isLoading } = useHiker(sub)
  const { data: me } = useMe()
  const client = useQueryClient()
  const isSelf = Boolean(me && sub === me.hiker.sub)

  const canAdmin = Boolean(me?.user.isAdmin) || Boolean(me?.user.isMasterAdmin)
  const memberPastTrips = useMemberPastTrips(sub!, canAdmin)
  const memberAchievements = useMemberAchievements(sub)
  const memberStories = useAchievements({ author: sub, status: 'published', limit: 6, sort: 'latest' })
  const memberRambler = useMemberRambler(sub)
  const hallMember = useHallMember(sub ?? null)
  const allHikers = useHikers()
  const pastHikesLoading = memberPastTrips.isLoading

  const [personalLog, setPersonalLog] = useState<{ open: boolean; entry?: import('../../shared/types').LogEntry }>({ open: false })
  const [adminAddOpen, setAdminAddOpen] = useState(false)
  const [adminSavedTrip, setAdminSavedTrip] = useState<Trip | null>(null)
  const [adminSaving, setAdminSaving] = useState(false)
  const [adminForm, setAdminForm] = useState(EMPTY_ADMIN_FORM)
  const [saveError, setSaveError] = useState<string | null>(null)
  const toast = useToast()
  const navigate = useNavigate()
  const master = Boolean(me?.user.isMasterAdmin)
  const [adminEditOpen, setAdminEditOpen] = useState(false)
  const [adminDeleteOpen, setAdminDeleteOpen] = useState(false)
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false)
  const [adminPending, setAdminPending] = useState<'save' | 'delete' | 'password' | null>(null)
  const [adminError, setAdminError] = useState<string | null>(null)
  const [adminEdit, setAdminEdit] = useState<Record<string, string> | null>(null)
  const [trailsToChoose, setTrailsToChoose] = useState<{ items: Trail[] } | null>(null)
  const { data: trailsToChooseData } = useTrails({ sort: 'name' })
  useEffect(() => setTrailsToChoose(trailsToChooseData ?? null), [trailsToChooseData])

  // A personal hike is any logbook entry the member posted themselves; group
  // hikes carry the trip they came from. Deleting one only touches their own
  // record, so it lives here beside the section that lists them.
  const removeLog = useApiMutation(
    (logId: string) => api<{ ok: true }>(`/logs/${encodeURIComponent(logId)}`, { method: 'DELETE' }),
    ['logs', 'me', 'hiker', 'home', 'trail', 'hikers'],
    { onSuccess: () => toast('Hike removed from the logbook') },
  )

  const adminSavedTripTitle = adminSavedTrip ? `Attendance for ${adminSavedTrip.trail.name}` : 'Log attendance'
  const paceLabel = (pace: string) => PACES.find((p) => p.key === pace)?.label ?? 'Steady'

  function startManualAttendance() {
    setAdminSavedTrip(null)
    setAdminForm(EMPTY_ADMIN_FORM)
    setAdminAddOpen(true)
  }

  function startAttendance(trip: Trip) {
    setAdminSavedTrip(trip)
    // Prefill from the trail on this trip so the numbers match what the group walked.
    setAdminForm({
      trailId: trip.trailId,
      trailName: '',
      hikedOn: new Date(trip.meetAt).toISOString().slice(0, 10),
      distanceKm: String(trip.trail.distanceKm),
      elevationM: String(trip.trail.elevationM),
      hours: trip.trail.durationMin ? String(Math.round((trip.trail.durationMin / 60) * 10) / 10) : '',
    })
    setAdminAddOpen(true)
  }

  function openAdminEdit(hikerRow: Hiker) {
    setAdminError(null)
    setAdminEdit({
      name: hikerRow.name,
      homeBase: hikerRow.homeBase ?? '',
      level: hikerRow.level,
      hikingYears: hikingYearsOptionForStored(hikerRow.hikingYears),
      hikingYearsStored: hikerRow.hikingYears == null ? '' : String(hikerRow.hikingYears),
      phone: hikerRow.phone ?? hikerRow.mobileNumber ?? '',
      mobileNumber: hikerRow.mobileNumber ?? hikerRow.phone ?? '',
      whatsappNumber: hikerRow.whatsappNumber ?? hikerRow.phone ?? '',
      email: hikerRow.email ?? '',
      dateOfBirth: hikerRow.dateOfBirth ?? '',
      gender: hikerRow.gender ?? '',
      joinedOn: hikerRow.registeredAt ? new Date(hikerRow.registeredAt).toISOString().slice(0, 10) : '',
      emergencyName: hikerRow.emergencyName ?? '',
      emergencyRelation: hikerRow.emergencyRelation ?? '',
      emergencyPhone: hikerRow.emergencyPhone ?? '',
      medicalNotes: hikerRow.medicalNotes ?? '',
      allergies: hikerRow.allergies ?? '',
      medications: hikerRow.medications ?? '',
      bloodType: hikerRow.bloodType ?? '',
      insuranceProvider: hikerRow.insuranceProvider ?? '',
      insurancePolicy: hikerRow.insurancePolicy ?? '',
      membershipNumber: hikerRow.membershipNumber ?? '',
    })
    setAdminEditOpen(true)
  }

  async function saveAdminEdit() {
    if (!adminEdit || !sub) return
    setAdminPending('save')
    setAdminError(null)
    try {
      const { hikingYearsStored, ...editFields } = adminEdit
      const payload = { ...editFields, hikingYears: storedNumberForPickedRange(adminEdit.hikingYears, hikingYearsStored) }
      await adminUpdateHiker(sub, payload as any)
      client.invalidateQueries({ queryKey: ['hiker', sub] })
      client.invalidateQueries({ queryKey: ['hikers'] })
      toast('Hiker details updated')
      setAdminEditOpen(false)
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Could not save the hiker.')
    } finally {
      setAdminPending(null)
    }
  }

  async function deleteHiker() {
    if (!sub) return
    setAdminPending('delete')
    setAdminError(null)
    try {
      await adminDeleteHiker(sub)
      client.invalidateQueries({ queryKey: ['hikers'] })
      client.invalidateQueries({ queryKey: ['trips'] })
      client.invalidateQueries({ queryKey: ['trails'] })
      client.invalidateQueries({ queryKey: ['home'] })
      toast('Hiker deleted')
      navigate('/hikers', { replace: true })
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Could not delete the hiker.')
      setAdminDeleteOpen(false)
    } finally {
      setAdminPending(null)
    }
  }

  async function deleteMemberGDPR() {
    if (!sub) return
    setAdminPending('delete')
    setAdminError(null)
    try {
      await api(`/me/data`, { method: 'DELETE' })
      client.invalidateQueries({ queryKey: ['hikers'] })
      client.invalidateQueries({ queryKey: ['me'] })
      toast('Your data has been erased per GDPR/CCPA request')
      setAdminDeleteOpen(false)
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Could not erase the member\'s data.')
      setAdminDeleteOpen(false)
    } finally {
      setAdminPending(null)
    }
  }

  function openDeleteAccountModal() {
    setDeleteAccountOpen(true)
  }

  async function handleDeleteAccount() {
    setAdminPending('delete')
    setAdminError(null)
    try {
      await api(`/me`, { method: 'DELETE' })
      client.invalidateQueries({ queryKey: ['hikers'] })
      client.invalidateQueries({ queryKey: ['me'] })
      toast('Your account has been permanently deleted')
      navigate('/signin', { replace: true })
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Could not delete your account.')
    } finally {
      setAdminPending(null)
      setDeleteAccountOpen(false)
    }
  }

  async function sendPasswordRequest() {
    if (!sub) return
    setAdminPending('password')
    setAdminError(null)
    try {
      const result = await requestHikerPasswordChange(sub)
      toast(`Password change request emailed to ${result.emailedTo}`)
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Could not send the password change request.')
    } finally {
      setAdminPending(null)
    }
  }

  function pickAdminTrail(id: string) {
    setAdminForm((f) => ({ ...f, trailId: id, trailName: '' }))
  }

  function handleAdminSave(submitNow = false) {
    if (!submitNow) {
      setAdminAddOpen(false)
      return
    }
    setSaveError(null)
    setAdminSaving(true)
    const trail = trailsToChoose?.items.find((t) => t.id === adminForm.trailId)
    logAttendanceForMember(sub!, {
      trailId: adminForm.trailId || null,
      trailName: adminForm.trailId ? (trail?.name ?? '') : adminForm.trailName,
      hikedOn: adminForm.hikedOn,
      distanceKm: adminForm.distanceKm,
      elevationM: adminForm.elevationM,
      durationMin: adminForm.hours ? Math.round(Number(adminForm.hours) * 60) : 0,
      rating: 0,
      notes: null,
    })
      .then(() => {
        setAdminAddOpen(false)
        setAdminSaving(false)
        setAdminForm(EMPTY_ADMIN_FORM)
        setAdminSavedTrip(null)
        client.invalidateQueries({ queryKey: ['hiker', sub] })
        client.invalidateQueries({ queryKey: ['memberPastTrips', sub] })
        // The member's totals also appear in the hikers list, the trail pages
        // and the community stats on the home page.
        client.invalidateQueries({ queryKey: ['hikers'] })
        client.invalidateQueries({ queryKey: ['trail'] })
        client.invalidateQueries({ queryKey: ['home'] })
      })
      .catch((e) => {
        setAdminSaving(false)
        setSaveError(e instanceof Error ? e.message : 'Could not save attendance.')
      })
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[1120px] space-y-4 p-5 sm:p-8">
        <Skeleton className="h-[180px] rounded-card" />
        <Skeleton className="h-20 rounded-card" />
        <Skeleton className="h-[240px] rounded-card" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-[1120px] p-5 sm:p-8">
        <EmptyState icon={<Compass />} title="Hiker not found" description="They may not have joined yet." />
      </div>
    )
  }

  const { hiker, logs, upcoming, trails } = data
  const personalLogs = logs.filter((entry) => !entry.tripId)
  const groupLogs = logs.filter((entry) => entry.tripId)
  // The admin card only lists attendance still missing from the logbook. A log
  // linked to the trip (a claimed past hike) settles it, and so does a log for
  // the same trail on the hike's date — which is what this card writes, since an
  // admin attendance entry carries the trail and the day rather than the trip.
  const loggedTripIds = new Set(logs.map((entry) => entry.tripId))
  const loggedTrailDays = new Set(logs.map((entry) => `${entry.trailId ?? ''}|${entry.hikedOn}`))
  const tripsToLog = (memberPastTrips.data?.items ?? []).filter((trip) => {
    if (loggedTripIds.has(trip.id)) return false
    if (!trip.trailId) return true
    return !loggedTrailDays.has(`${trip.trailId}|${new Date(trip.meetAt).toISOString().slice(0, 10)}`)
  })
  const nextBadge = data.nextBadge
  const achievements = memberAchievements.data?.achievements ?? []

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <section>
        <div className="relative h-[124px] overflow-hidden rounded-card">
          <MountainScene hue={hiker.hue} seed={hiker.name} muted />
          <div className="absolute inset-0 bg-gradient-to-t from-pine/35 to-transparent" />
        </div>
        <div className="relative z-10 px-1 sm:px-3">
          <div className="flex flex-wrap items-start gap-4">
            <Avatar name={hiker.name} hue={hiker.hue} src={avatarUrl(hiker) ?? hiker.picture} size={78} className="-mt-9 ring-4 ring-surface" />
            <div className="min-w-0 flex-1 pb-1">
              <h1 className="display truncate text-[27px] font-semibold leading-tight tracking-[-0.02em]">{hiker.name} <span className="text-[16px] font-medium text-muted">· {count(hiker.stats.hikes)} {hiker.stats.hikes === 1 ? 'hike' : 'hikes'}</span></h1>
              <BadgeChips badges={hiker.badges ?? []} className="mt-1.5" />
              {(hallMember.profile?.awards.length ?? 0) > 0 && (
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  <Award className="size-3.5 text-[#d8b45a]" />
                  {hallMember.profile!.awards.map((award) => (
                    <span key={award.id} className="rounded-full border border-[#d8b45a]/40 px-2 py-0.5 font-medium text-[#d8b45a]">
                      {award.title}
                    </span>
                  ))}
                  <Link to="/hall-of-fame" className="text-accent hover:underline">Hall of Fame</Link>
                </p>
              )}
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-muted">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3.5" /> {hiker.homeBase ?? 'Location not set'}</span>
                {hiker.registeredAt && (
                  <>
                    <span className="text-faint">·</span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="size-3.5" /> Joined {fullDate(hiker.registeredAt)}
                    </span>
                  </>
                )}
                {(hiker.mobileNumber ?? hiker.phone) && (
                  <>
                    <span className="text-faint">·</span>
                    <span>Mobile: {hiker.mobileNumber ?? hiker.phone}</span>
                  </>
                )}
                {(hiker.whatsappNumber ?? hiker.phone) && (
                  <>
                    <span className="text-faint">·</span>
                    <span>
                      <Button
                        size="icon"
                        className="bg-white/10 p-1 rounded-full hover:bg-white/20 transition-colors"
                        aria-label="Message on WhatsApp"
                        onClick={() => window.open(`https://wa.me/${((hiker.whatsappNumber ?? hiker.phone) ?? '').replace(/[^\d+]/g, '')}`, '_blank')}
                      >
                        <MessageCircle className="size-3" />
                      </Button>
                      WhatsApp: {hiker.whatsappNumber ?? hiker.phone}
                    </span>
                  </>
                )}
                {hiker.nationality && (
                  <>
                    <span className="text-faint">·</span>
                    <span>{hiker.nationality}</span>
                  </>
                )}
                {hiker.hikingYears != null && (
                  <>
                    <span className="text-faint">·</span>
                    <span>{hikingYearsLabelForStored(hiker.hikingYears)}</span>
                  </>
                )}
                 {(hiker.dateOfBirth && (() => { const dob = new Date(hiker.dateOfBirth); const today = new Date(); let age = today.getFullYear() - dob.getFullYear(); const m = today.getMonth() - dob.getMonth(); if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--; return age >= 10 && age <= 17; })()) ? (
                   <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-700 ring-1 ring-inset ring-amber-300 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider">
                     <span className="round size-1.5 bg-amber-500" /> Junior Hiker
                   </span>
                 ) : null}
                {/* Assigned by the master admin. The public payload omits it, so
                    this renders on the member's own profile and for admins. */}
                {hiker.membershipNumber && (
                  <>
                    <span className="text-faint">·</span>
                    <span className="metric">AN Membership Number: {hiker.membershipNumber}</span>
                  </>
                )}
                <span className="text-faint">·</span>
                <span>Member since {new Date(hiker.createdAt).getFullYear()}</span>
              </p>
              {isSelf && (hiker.email || hiker.dateOfBirth) && (
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-faint">
                  {hiker.email && <span>Email: {hiker.email}</span>}
                  {hiker.dateOfBirth && (
                    <span className="flex items-center gap-1.5">
                      <span className="text-[11px]">{hiker.dateOfBirth}</span>
                      {(() => {
                        const dob = new Date(hiker.dateOfBirth)
                        const today = new Date()
                        let age = today.getFullYear() - dob.getFullYear()
                        const m = today.getMonth() - dob.getMonth()
                        if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--
                        const isJunior = age >= 10 && age <= 17
                        return isJunior ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-pine/10 text-pine text-[9px] font-semibold uppercase tracking-wider">
                            Junior
                          </span>
                        ) : null
                      })()}
                      <span className="text-[11px]">(visible only to you)</span>
                    </span>
                  )}
                </p>
              )}
              {/* Consent evidence: what this member agreed to, and when. Shown to the
                  member and the master admin, never on the public profile. */}
              {(isSelf || master) && (
                <p className="mt-1 text-[12px] text-faint">
                  {hiker.undertakingVersion
                    ? `Undertaking v${hiker.undertakingVersion} accepted${hiker.undertakingAcceptedAt ? ` on ${fullDate(hiker.undertakingAcceptedAt)}` : ''}`
                    : 'No undertaking acceptance recorded yet.'}
                </p>
              )}
              {/* A version change adds a row rather than replacing one, so the
                  record shows the whole chain of what was accepted and when. */}
              {master && (hiker.undertakingAcceptances?.length ?? 0) > 1 && (
                <p className="mt-0.5 text-[11.5px] text-faint">
                  Earlier:{' '}
                  {hiker
                    .undertakingAcceptances!.filter((entry) => entry.version !== hiker.undertakingVersion)
                    .map((entry) => `v${entry.version} on ${fullDate(entry.acceptedAt)}`)
                    .join(' · ')}
                </p>
              )}
            </div>
            {isSelf && (
              <> 
                <Link to="/settings" className="pb-1">
                  <Button size="sm">Edit profile</Button>
                </Link>
                <Button size="sm" variant="danger" onClick={() => void openDeleteAccountModal()}>Delete my account</Button>
              </> 
            )}
          </div>
        </div>
      </section>

      <section className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {[
          { label: 'Hikes', value: count(hiker.stats.hikes), icon: <Mountain className="size-3.5" /> },
          { label: 'Kilometres', value: km(hiker.stats.distanceKm), icon: <Route className="size-3.5" /> },
          { label: 'Elevation gain', value: metres(hiker.stats.elevationM), icon: <TrendingUp className="size-3.5" /> },
          { label: 'Time on trail', value: hiker.stats.durationMin ? duration(hiker.stats.durationMin) : '—', icon: <Clock className="size-3.5" /> },
          { label: 'Trails', value: count(hiker.stats.trails), icon: <Compass className="size-3.5" /> },
        ].map((stat) => (
          <div key={stat.label} className="rounded-card border border-line bg-surface px-3 py-3 shadow-card">
            <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
              {stat.icon} {stat.label}
            </p>
            <p className="metric mt-1 text-[19px] font-semibold leading-tight">{stat.value}</p>
          </div>
        ))}
      </section>

      {/* A member's own profile is the door to their passport. The numbers here
          are the profile's existing stats, so nothing is fetched twice. */}
      {isSelf && (
        <Link
          to="/badges"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#d9c68d]/40 bg-[linear-gradient(150deg,#14352a,#081a13)] p-5 text-[#f6f1e4] transition-shadow hover:shadow-[0_18px_40px_-28px_rgba(8,26,19,0.9)]"
        >
          <div>
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.28em] text-[#c9b273]">ADVENTUR NEXT</p>
            <p className="mt-1 font-serif text-[19px] leading-tight">MY ACHIEVEMENTS &amp; BADGES</p>
            <p className="mt-1 text-[12px] text-[#a8bdb0]">
              Your earned and locked badges, progress and shareable achievement cards · LIVE • LOVE • HIKE
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#c9b273]/50 px-3.5 py-1.5 text-[12px] font-semibold text-[#c9b273]">
            View badges <Award className="size-3.5" />
          </span>
        </Link>
      )}

      {isSelf && (
        <Link
          to="/passport"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#1d3a2c] bg-[linear-gradient(150deg,#12372a,#081a13)] p-5 text-[#f6f1e4] transition-shadow hover:shadow-[0_18px_40px_-28px_rgba(8,26,19,0.9)]"
        >
          <div>
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.28em] text-[#c9b273]">ADVENTUR NEXT</p>
            <p className="mt-1 font-serif text-[19px] leading-tight">My Adventure Passport</p>
            <p className="mt-1 text-[12px] text-[#a8bdb0]">
              {hiker.stats.hikes} completed hikes · {km(hiker.stats.distanceKm)} ·{' '}
              {hiker.stats.trails} trails · LIVE • LOVE • HIKE
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#c9b273]/50 px-3.5 py-1.5 text-[12px] font-semibold text-[#c9b273]">
            Open passport <Compass className="size-3.5" />
          </span>
        </Link>
      )}

      <Card className="mt-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold">Hikes outside Adventur Next</h2>
            <p className="mt-0.5 text-[12.5px] text-muted">
              {isSelf
                ? 'Your own hikes, kept here with the group hikes. Name the hike and route however you like.'
                : `Hikes ${hiker.name.split(' ')[0]} has walked away from the group.`}
            </p>
          </div>
          {isSelf && (
            <Button size="sm" variant="secondary" onClick={() => setPersonalLog({ open: true })}>
              <Plus /> Add a hike
            </Button>
          )}
        </div>
        {personalLogs.length > 0 ? (
          <ul className="mt-2 divide-y divide-line">
            {personalLogs.map((entry) => (
              <LogRow
                key={entry.id}
                entry={entry}
                showHiker={false}
                actions={
                  isSelf ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Edit ${entry.trailName}`}
                        onClick={() => setPersonalLog({ open: true, entry })}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${entry.trailName}`}
                        loading={removeLog.isPending && removeLog.variables === entry.id}
                        onClick={() => {
                          if (window.confirm(`Remove ${entry.trailName} from your logbook?`)) removeLog.mutate(entry.id)
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  ) : undefined
                }
              />
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-tile bg-surface-2 px-3 py-3 text-[12px] text-muted">
            {isSelf ? 'No hikes of your own yet. Add the last one you walked, even a short local trail.' : 'No hikes outside Adventur Next yet.'}
          </p>
        )}
      </Card>

      {master && !isSelf && (
        <section className="mt-5 rounded-card border border-line bg-surface p-4">
          <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <ShieldAlert className="size-4 text-warning" /> Master admin
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Edit this hiker's profile and safety record, email them a password change request, or delete the profile and
            everything attached to it.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => openAdminEdit(hiker)}>
              <Pencil /> Edit hiker details
            </Button>
            <Button size="sm" variant="secondary" loading={adminPending === 'password'} onClick={() => void sendPasswordRequest()}>
              <Mail /> Send password change request
            </Button>
            <Button size="sm" variant="danger" onClick={() => setAdminDeleteOpen(true)}>
              <Trash2 /> Delete hiker
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void deleteMemberGDPR()}>Delete my data</Button>
          </div>
          {hiker.email ? (
            <p className="mt-2 text-[11.5px] text-faint">Password request goes to {hiker.email}.</p>
          ) : (
            <p className="mt-2 text-[11.5px] text-warning">No contact email on file — add one before sending a password request.</p>
          )}
          {adminError && <p className="mt-2 text-[12.5px] text-danger">{adminError}</p>}
        </section>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_300px]">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold">Adventur Next hikes</h2>
            <span className="text-[12px] text-faint">
              {count(groupLogs.length)} {groupLogs.length === 1 ? 'hike' : 'hikes'}
            </span>
          </div>
          {groupLogs.length > 0 ? (
            <ul className="mt-1 divide-y divide-line">
              {groupLogs.map((entry) => (
                <LogRow key={entry.id} entry={entry} showHiker={false} />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<Mountain />}
              title="No group hikes logged yet"
              description={isSelf ? 'Join a hike and it lands here after the day.' : 'The first entry is always the hardest.'}
            />
          )}
        </Card>

        <aside className="space-y-4">
          {data.photography && (data.photography.wins > 0 || data.photography.approved > 0) && (
            <Card className="p-5">
              <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                <Award className="size-4 text-accent" /> Photo of the Month
              </h2>
              <dl className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                {[
                  { label: 'Wins', value: data.photography.wins },
                  { label: 'Podiums', value: data.photography.runnerUps },
                  { label: 'Approved', value: data.photography.approved },
                ].map((item) => (
                  <div key={item.label} className="rounded-tile bg-surface-2 py-2">
                    <dd className="text-[15px] font-semibold text-fg">{item.value}</dd>
                    <dt className="text-[10.5px] uppercase tracking-wide text-faint">{item.label}</dt>
                  </div>
                ))}
              </dl>
              {data.photography.winningPhotos.length > 0 && (
                <ul className="mt-3 grid grid-cols-2 gap-2">
                  {data.photography.winningPhotos.map((photo) => (
                    <li key={photo.monthKey} className="overflow-hidden rounded-tile border border-line">
                      <img src={photo.src} alt={photo.title} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                      <p className="truncate px-2 py-1.5 text-[11px] text-muted">{photo.monthLabel}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {nextBadge && (
            <Card className="p-5">
              <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                <Award className="size-4 text-accent" /> Next badge
              </h2>
              <p className="mt-1.5 text-[13px] font-medium">{nextBadge.label}</p>
              <p className="text-[11.5px] text-faint">{nextBadge.detail}</p>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(nextBadge.progress * 100)}%` }} />
              </div>
              <p className="mt-1.5 text-[11.5px] text-muted">
                {nextBadge.have} / {nextBadge.need} · {nextBadge.remainingLabel}
              </p>
            </Card>
          )}

          <Card className="p-5">
            <h2 className="text-[14px] font-semibold">Gear</h2>
            {hiker.gear.length > 0 ? (
              <ul className="mt-2.5 grid grid-cols-2 gap-2">
                {GEAR_ITEMS.filter((item) => hiker.gear.includes(item.key)).map((item) => (
                  <li key={item.key} className="rounded-tile border border-line bg-surface-2/60 p-2">
                    <span className="grid h-14 place-items-center text-pine dark:text-accent">
                      <GearGlyph gear={item.key} className="size-11" />
                    </span>
                    <span className="mt-1 block text-center text-[10.5px] font-medium leading-tight text-fg">{item.label}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 rounded-tile bg-surface-2 px-3 py-3 text-[12px] text-muted">
                {isSelf ? 'Tick your gear in registration to show it here.' : 'No gear listed yet.'}
              </p>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="text-[14px] font-semibold">Coming up</h2>
            {upcoming.length > 0 ? (
              <ul className="mt-2 divide-y divide-line">
                {upcoming.map((trip) => (
                  <li key={trip.id}>
                    <Link to={`/schedule/${trip.id}`} className="group -mx-1 flex items-center gap-2.5 rounded-tile px-1 py-2.5 transition-colors hover:bg-surface-2">
                      <DateBlock ts={trip.meetAt} className="w-10" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium group-hover:underline">{trip.title}</span>
                        <span className="block truncate text-[11.5px] text-faint">
                          {timeOfDay(trip.meetAt)} · {trip.organizer.sub === hiker.sub ? 'hosting' : 'going'}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 rounded-tile bg-surface-2 px-3 py-3 text-[12px] text-muted">Nothing on the calendar right now.</p>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="text-[14px] font-semibold">Trails added</h2>
            {trails.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {trails.map((trail) => (
                  <li key={trail.id}>
                    <Link to={`/hikes/${trail.id}`} className="flex items-start gap-2 text-[12.5px] hover:underline">
                      <Route className="mt-0.5 size-3.5 shrink-0 text-faint" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{trail.name}</span>
                        <span className="block truncate text-[11.5px] text-faint">
                          {hasRoute(trail) ? `${trail.region} · ${distanceLabel(trail.distanceKm)}` : NO_ROUTE_LABEL}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 rounded-tile bg-surface-2 px-3 py-3 text-[12px] text-muted">No trails added to the library yet.</p>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
              <CalendarDays className="size-4 text-muted" /> Hosted hikes
            </h2>
            <p className="mt-2 text-[12.5px] text-muted">
              {hiker.stats.hosted > 0
                ? `${hiker.name.split(' ')[0]} has put ${hiker.stats.hosted} ${hiker.stats.hosted === 1 ? 'hike' : 'hikes'} on the community calendar.`
                : `${hiker.name.split(' ')[0]} has not hosted a group hike yet.`}
            </p>
          </Card>
        </aside>
      </div>

      {/* Adventure Stories */}
      <section className="mt-7">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold">{isSelf ? 'My Adventure Stories' : 'Adventure Stories'}</h2>
          <Link to="/achievements" className="text-[12px] font-medium text-accent hover:underline">
            Open the ADVENTURE STORIES feed
          </Link>
        </div>
        {memberStories.isPending ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => <Skeleton key={n} className="h-28" />)}
          </div>
        ) : (memberStories.data?.achievements?.length ?? 0) === 0 ? (
          <p className="mt-2 text-[12.5px] text-muted">
            {isSelf ? 'No published stories yet. Share your first adventure from the ADVENTURE STORIES feed.' : 'This member has not shared any Adventure Stories yet, or keeps them private.'}
          </p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(memberStories.data?.achievements ?? []).map((story: any) => (
              <Link key={story.id} to={`/achievements/${story.id}`} className="group overflow-hidden rounded-card border border-line bg-surface shadow-card">
                {story.media?.[0] && (
                  <img src={story.media[0].src ?? story.media[0].url} alt="" className="aspect-[16/9] w-full object-cover" loading="lazy" />
                )}
                <span className="block px-3.5 py-3">
                  <span className="block truncate text-[13.5px] font-semibold text-fg group-hover:text-accent">{story.title}</span>
                  <span className="mt-0.5 block line-clamp-2 text-[12.5px] leading-relaxed text-muted">{story.body}</span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* RAMBLER history: verified completions only. The server returns this
          for the member themselves, staff, or members who opted in to public
          activity — everyone else sees only the private note below. */}
      {(memberRambler.data?.completions.length ?? 0) > 0 || isSelf ? (
        <section className="mt-7">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold">{isSelf ? 'My RAMBLER history' : 'RAMBLER history'}</h2>
            <Link to="/rambler" className="text-[12px] font-medium text-accent hover:underline">RAMBLER – The Annual Mountain Expedition</Link>
          </div>
          {(memberRambler.data?.completions.length ?? 0) === 0 ? (
            <p className="mt-2 text-[12.5px] text-muted">No verified RAMBLER completions yet. Registered or attended does not count — only an organiser-verified finish appears here.</p>
          ) : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(memberRambler.data?.completions ?? []).map((c) => (
                <Link key={`${c.year}-${c.completedOn}`} to={`/rambler/${c.editionId}`} className="group rounded-card border border-[#17352a] bg-[linear-gradient(150deg,#14352a,#081a13)] p-4 text-[#f6f1e4]">
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.24em] text-[#c9b273]">RAMBLER finisher</span>
                  <span className="mt-1 block text-[15px] font-bold group-hover:underline">{c.name}</span>
                  <span className="mt-0.5 block text-[12px] text-[#a8bdb0]">Verified completion · {fullDate(new Date(`${c.completedOn}T00:00:00Z`).getTime())}</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Achievements gallery */}
      {achievements.length > 0 && (
        <section className="mt-7">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold">Achievements</h2>
            <span className="text-[12px] text-faint">
              {achievements.length} {achievements.length === 1 ? 'achievement' : 'achievements'}
            </span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {achievements.map((a) => (
              <AchievementCard key={a.id} achievement={a} />
            ))}
          </div>
        </section>
      )}

                  {/* Similar hikers */}
      {(() => {
        const similar = (allHikers.data?.items ?? []).filter(
          (h: any) => h.sub !== hiker.sub && h.level === hiker.level && (h.homeBase === hiker.homeBase || !h.homeBase),
        ).slice(0, 6)
        if (similar.length === 0) return null
        return (
          <section className="mt-7">
            <h2 className="text-[14px] font-semibold">Similar hikers</h2>
            <p className="mt-0.5 text-[12.5px] text-muted">Hikers with similar experience level and home base.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {similar.map((h: any) => (
                <Link key={h.sub} to={`/hikers/${h.sub}`} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[12.5px] hover:bg-surface-2">
                  <Avatar name={h.name} hue={h.hue} src={h.picture} size={24} />
                  <span className="font-medium">{h.name}</span>
                  {h.homeBase && <span className="text-faint">· {h.homeBase}</span>}
                </Link>
              ))}
            </div>
          </section>
        )
      })()}

      {isSelf && (
        <LogForm
          personal
          open={personalLog.open}
          initial={personalLog.entry}
          onClose={() => setPersonalLog({ open: false })}
        />
      )}

      {canAdmin && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Past hikes for this member</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">Add a hike this member attended, or log attendance for a past group hike on their behalf. This writes to their logbook and updates their totals.</p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-tile border border-line bg-surface px-3 text-[12px] font-medium text-fg transition-colors hover:bg-surface-2"
              onClick={startManualAttendance}
            >
              <Plus className="size-3.5" /> Log attendance manually
            </button>
            {tripsToLog.length > 0 && (
              <span className="text-[12px] text-faint">
                {tripsToLog.length} past group hike{tripsToLog.length === 1 ? '' : 's'} still to log
              </span>
            )}
          </div>

          <Card className="mt-3">
            {pastHikesLoading ? (
              <div className="space-y-2 p-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-9" />
                ))}
              </div>
            ) : tripsToLog.length > 0 ? (
              <div className="divide-y divide-line">
                {tripsToLog.map((trip) => (
                  <div key={trip.id} className="flex items-center justify-between gap-2 rounded-tile bg-surface px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-medium">{trip.title}</p>
                      <p className="text-[11.5px] text-faint">
                        {fullDate(trip.meetAt)}
                        {trip.trail.name && trip.trail.name.trim().toLowerCase() !== trip.title.trim().toLowerCase()
                          ? ` · ${trip.trail.name}`
                          : ''}
                        {' · '}
                        {paceLabel(trip.pace)}
                      </p>
                    </div>
                    <Button type="button" variant="secondary" size="sm" onClick={() => startAttendance(trip)}>
                      Log attendance
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="p-4 text-[12.5px] text-muted">
                {memberPastTrips.data?.items.length
                  ? 'Every past group hike already has a logbook entry.'
                  : 'No past hikes found for this member yet.'}
              </p>
            )}
          </Card>
        </section>
      )}

      <Dialog
        open={adminEditOpen}
        onClose={() => {
          setAdminEditOpen(false)
          setAdminError(null)
        }}
        title={`Edit ${hiker.name}`}
        description="Master admin only. An emergency contact is mandatory, so one is required."
        width={640}
        footer={
          <>
            <Button onClick={() => setAdminEditOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="admin-hiker-form" loading={adminPending === 'save'}>
              Save hiker
            </Button>
          </>
        }
      >
        {adminEdit && (
          <form
            id="admin-hiker-form"
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void saveAdminEdit()
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name *">
                <Input
                  required
                  value={adminEdit.name}
                  maxLength={80}
                  onChange={(e) => setAdminEdit({ ...adminEdit, name: formatHikerNameLive(e.target.value) })}
                  onBlur={(e) => setAdminEdit({ ...adminEdit, name: formatHikerName(e.target.value) })}
                />
              </Field>
              <Field label="Home base *">
                <Select required value={adminEdit.homeBase} onChange={(e) => setAdminEdit({ ...adminEdit, homeBase: e.target.value })}>
                  <option value="">Select your emirate</option>
                  {optionsWith(adminEdit.homeBase, UAE_EMIRATES).map((emirate) => (
                    <option key={emirate} value={emirate}>
                      {emirate}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Mobile number *" hint="Choose a country code, then enter the number without spaces.">
                <InternationalPhoneInput
                  required
                  value={adminEdit.mobileNumber ?? ''}
                  onChange={(value) => setAdminEdit({ ...adminEdit, mobileNumber: value, phone: value })}
                />
              </Field>
              <Field label="WhatsApp number *" hint="Choose a country code, then enter the number without spaces.">
                <InternationalPhoneInput
                  required
                  value={adminEdit.whatsappNumber ?? ''}
                  onChange={(value) => setAdminEdit({ ...adminEdit, whatsappNumber: value })}
                />
              </Field>
              <Field label="Contact email">
                <Input
                  type="email"
                  value={adminEdit.email}
                  maxLength={160}
                  onChange={(e) => setAdminEdit({ ...adminEdit, email: e.target.value })}
                />
              </Field>
              <Field label="Years of Hiking Experience">
                <Select value={adminEdit.hikingYears ?? ''} onChange={(e) => setAdminEdit({ ...adminEdit, hikingYears: e.target.value })}>
                  <option value="">Select years of experience</option>
                  {HIKING_YEAR_LABELS.map((label) => (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Date of birth" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
                <Input
                  type="date"
                  lang="en-GB"
                  value={adminEdit.dateOfBirth}
                  onChange={(e) => setAdminEdit({ ...adminEdit, dateOfBirth: e.target.value })}
                />
              </Field>
              <Field label="Gender">
                <Select value={adminEdit.gender} onChange={(e) => setAdminEdit({ ...adminEdit, gender: e.target.value })}>
                  <option value="">Not set</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                </Select>
              </Field>
              <Field label="Photo">
                <Input
                  type="text"
                  value={adminEdit.photoURL || ''}
                  onChange={(e) => setAdminEdit({ ...adminEdit, photoURL: e.target.value })}
                  placeholder="URL to hiker photo"
                  maxLength={500}
                />
              </Field>
              <Field label="Date of joining" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
                <Input
                  type="date"
                  lang="en-GB"
                  value={adminEdit.joinedOn}
                  onChange={(e) => setAdminEdit({ ...adminEdit, joinedOn: e.target.value })}
                />
              </Field>
            </div>

            <div className="rounded-tile border border-line bg-surface-2/60 p-3">
              <p className="text-[12px] font-semibold">Emergency contact *</p>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                <Field label="Name">
                  <Input
                    required
                    value={adminEdit.emergencyName}
                    maxLength={80}
                    onChange={(e) => setAdminEdit({ ...adminEdit, emergencyName: e.target.value })}
                  />
                </Field>
                <Field label="Relationship">
                  <Select
                    value={adminEdit.emergencyRelation}
                    onChange={(e) => setAdminEdit({ ...adminEdit, emergencyRelation: e.target.value })}
                  >
                    <option value="">Select Relationship</option>
                    {optionsWith(adminEdit.emergencyRelation, RELATIONSHIPS).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Phone" hint="Choose a country code, then enter the number without spaces.">
                  <InternationalPhoneInput
                    required
                    value={adminEdit.emergencyPhone}
                    onChange={(value) => setAdminEdit({ ...adminEdit, emergencyPhone: value })}
                  />
                </Field>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Blood group">
                <Select value={adminEdit.bloodType} onChange={(e) => setAdminEdit({ ...adminEdit, bloodType: e.target.value })}>
                  <option value="">Select Blood Group</option>
                  {optionsWith(adminEdit.bloodType, BLOOD_TYPES).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Allergies">
                <Input value={adminEdit.allergies} maxLength={400} onChange={(e) => setAdminEdit({ ...adminEdit, allergies: e.target.value })} />
              </Field>
              <Field label="Insurance provider">
                <Input
                  value={adminEdit.insuranceProvider}
                  maxLength={120}
                  onChange={(e) => setAdminEdit({ ...adminEdit, insuranceProvider: e.target.value })}
                />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Policy / member number">
                <Input
                  value={adminEdit.insurancePolicy}
                  maxLength={120}
                  onChange={(e) => setAdminEdit({ ...adminEdit, insurancePolicy: e.target.value })}
                />
              </Field>
              <Field label="AN Membership Number" hint="Letters and numbers only, for example AN00125.">
                <Input
                  value={adminEdit.membershipNumber}
                  maxLength={120}
                  pattern="[A-Za-z0-9]*"
                  title="Use letters and numbers only, for example AN00125"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => setAdminEdit({ ...adminEdit, membershipNumber: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} />
              </Field>
              <Field label="Regular medications">
                <Input
                  value={adminEdit.medications}
                  maxLength={400}
                  onChange={(e) => setAdminEdit({ ...adminEdit, medications: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Medical conditions or notes *">
              <Textarea
                required
                value={adminEdit.medicalNotes}
                rows={3}
                maxLength={1000}
                onChange={(e) => setAdminEdit({ ...adminEdit, medicalNotes: e.target.value })}
              />
            </Field>
            {adminError && <p className="text-[13px] text-danger">{adminError}</p>}
          </form>
        )}
      </Dialog>

      <ConfirmDialog
        open={adminDeleteOpen}
        onClose={() => setAdminDeleteOpen(false)}
        onConfirm={() => void deleteHiker()}
        loading={adminPending === 'delete'}
        title={`Delete ${hiker.name}?`}
        description="This removes their profile, logbook, sign-ups, hosted hikes, trails they added and their photos. It cannot be undone."
        confirmLabel="Delete hiker"
      />

      <ConfirmDialog
        open={deleteAccountOpen}
        onClose={() => setDeleteAccountOpen(false)}
        onConfirm={() => void handleDeleteAccount()}
        loading={adminPending === 'delete'}
        title="Delete your account?"
        description="This permanently deletes your profile, logbook, sign-ups, hosted hikes, trails you added, photos and all associated data. It cannot be undone."
        confirmLabel="Delete account"
      />

      <Dialog
        open={adminAddOpen}
        onClose={() => {
          setAdminAddOpen(false)
          setSaveError(null)
        }}
        title={adminSavedTripTitle}
        description={adminSavedTrip ? `Log the ${fullDate(adminSavedTrip.meetAt)} group hike on ${hiker.name.split(' ')[0]}'s behalf.` : `Record a hike ${hiker.name.split(' ')[0]} attended, even if it was before they joined Adventur Next.`}
        width={520}
        footer={
          <>
            <Button onClick={() => { setAdminAddOpen(false); setSaveError(null) }}>Cancel</Button>
            <Button variant="primary" type="submit" form="admin-attendance-form" loading={adminSaving}>
              {adminSaving ? 'Saving…' : 'Save attendance'}
            </Button>
          </>
        }
      >
        <form id="admin-attendance-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); handleAdminSave(true) }}>
          {adminSavedTrip && (
            <div className="rounded-tile bg-surface-2 px-3 py-2 text-[12.5px]">
              <p className="font-medium">{adminSavedTrip.trail.name}</p>
              <p className="text-faint">{fullDate(adminSavedTrip.meetAt)} · past group hike selected</p>
            </div>
          )}
          <Field label="Trail">
            <Select value={adminForm.trailId} onChange={(e) => pickAdminTrail(e.target.value)}>
              <option value="">Something else…</option>
              {trailsToChoose?.items.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
          </Field>
          {!adminForm.trailId && (
            <Field label="Trail name">
              <Input required value={adminForm.trailName} onChange={(e) => setAdminForm((f) => ({ ...f, trailName: e.target.value }))} placeholder="The ridge above the camp" />
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
              <Input required type="date" lang="en-GB" max={new Date().toISOString().slice(0, 10)} value={adminForm.hikedOn} onChange={(e) => setAdminForm((f) => ({ ...f, hikedOn: e.target.value }))} />
            </Field>
            <Field label="Time out (hours)">
              <Input type="number" min="0" step="0.25" value={adminForm.hours} onChange={(e) => setAdminForm((f) => ({ ...f, hours: e.target.value }))} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Distance (km)">
              {/* `any`, not a 0.1 grid: a trail prefill of 9.11 km is valid, and a step
                  mismatch would block the submit with the browser's own bubble. */}
              <Input required type="number" min="0.1" step="any" value={adminForm.distanceKm} onChange={(e) => setAdminForm((f) => ({ ...f, distanceKm: e.target.value }))} />
            </Field>
            <Field label="Ascent (m)">
              <Input type="number" min="0" step="10" value={adminForm.elevationM} onChange={(e) => setAdminForm((f) => ({ ...f, elevationM: e.target.value }))} />
            </Field>
          </div>
          {saveError && <p className="text-[13px] text-danger">{saveError}</p>}
        </form>
      </Dialog>
    </div>
  )
}
