import { Clock, MapPin, Navigation, ShieldAlert, Star, Users } from 'lucide-react'
import { useEffect, useState } from 'react'

import { DateTimeInput } from './date-field'
import { Avatar, Button, Dialog, Skeleton, inputClass, useToast } from './ui'
import { api, useApiMutation, useCarpool, useDriverCarpoolPrefs, saveDriverCarpoolPrefs, useCarryForwardInfo, carryForwardCarpool, flagCarpoolRide } from '../lib/api'
import { avatarUrl, formatDateTimeDMY } from '../lib/format'
import {
  CARPOOL_BOOKING_MODES,
  CARPOOL_DIRECTIONS,
  CARPOOL_MAX_SEATS,
  CARPOOL_PICKUP_ZONES,
  RIDE_REQUEST_LABELS,
  type CarpoolBoard,
  type CarpoolDirection,
  type CarpoolOffer,
  type CarpoolSettings,
} from '../../shared/carpool'

/**
 * SMART CARPOOLING on a hike page.
 *
 * Find a Ride and Offer a Ride are two halves of one board. The seat numbers
 * come from the server on every load; this component never adds them up on its
 * own, so a pending request is never shown as a confirmed seat.
 */

const dateTime = (value: number | null) =>
  value == null ? null : formatDateTimeDMY(value)

const toLocalInput = (value: number | null) => {
  if (value == null) return ''
  const date = new Date(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function StatusChip({ status }: { status: keyof typeof RIDE_REQUEST_LABELS }) {
  const tone =
    status === 'confirmed'
      ? 'bg-accent-soft text-accent'
      : status === 'pending'
        ? 'bg-warning-soft text-warning'
        : status === 'waitlisted'
          ? 'bg-surface-2 text-muted'
          : 'bg-surface-2 text-faint'
  return <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${tone}`} role="status" aria-label={RIDE_REQUEST_LABELS[status]}>{RIDE_REQUEST_LABELS[status]}</span>
}

function Seats({ offer }: { offer: CarpoolOffer }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
      <span className="inline-flex items-center gap-1"><Users className="size-3.5" /> {offer.seatsConfirmed}/{offer.seatsOffered} seats taken</span>
      <span className={offer.seatsAvailable > 0 ? 'font-semibold text-accent' : 'font-semibold text-warning'}>
        {offer.seatsAvailable} available
      </span>
      {offer.seatsPending > 0 && <span>{offer.seatsPending} pending</span>}
    </div>
  )
}

function OfferCard({ offer, board, onRequest, onManage }: {
  offer: CarpoolOffer
  board: CarpoolBoard
  onRequest: (offer: CarpoolOffer) => void
  onManage: (offer: CarpoolOffer) => void
}) {
  const full = offer.seatsAvailable === 0
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <Avatar name={offer.driverName} hue={offer.driverHue} src={offer.driverPicture ?? undefined} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{offer.driverName}</p>
          <p className="text-[11.5px] text-muted">
            {offer.driverMembershipNumber ? `Member ${offer.driverMembershipNumber}` : 'ADVENTUR NEXT member'}
            {offer.vehicle ? ` · ${offer.vehicle}` : ''}
            {` · ${CARPOOL_DIRECTIONS.find((entry) => entry.value === offer.direction)?.label ?? 'Both ways'}`}
          </p>
        </div>
        {offer.status === 'paused' && (
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[10.5px] font-semibold text-warning">Paused</span>
        )}
      </div>

      <dl className="mt-3 space-y-1.5 text-[12.5px]">
        <div className="flex items-start gap-2">
          <dt className="sr-only">Starting from</dt>
          <Navigation className="mt-0.5 size-3.5 shrink-0 text-faint" />
          <dd className="min-w-0">Starts from <span className="font-medium">{offer.startLocation}</span></dd>
        </div>
        <div className="flex items-start gap-2">
          <dt className="sr-only">Meeting point</dt>
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-faint" />
          <dd className="min-w-0">
            {offer.meetingPoint ?? 'Meeting point to be agreed'}
            {offer.mapUrl && (
              <>
                {' · '}
                <a className="text-accent hover:underline" href={offer.mapUrl} target="_blank" rel="noreferrer">Map</a>
              </>
            )}
          </dd>
        </div>
        {offer.departureAt != null && (
          <div className="flex items-start gap-2">
            <dt className="sr-only">Departure</dt>
            <Clock className="mt-0.5 size-3.5 shrink-0 text-faint" />
            <dd>Departs {dateTime(offer.departureAt)}</dd>
          </div>
        )}
      </dl>

      {offer.stops.length > 0 && (
        <ul className="mt-2 space-y-1 rounded-tile bg-surface-2 px-3 py-2 text-[12px]">
          {offer.stops.map((stop) => (
            <li key={stop.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">Pickup: {stop.name}</span>
              {stop.pickupAt != null && <span className="shrink-0 text-[11px] text-muted">{dateTime(stop.pickupAt)}</span>}
            </li>
          ))}
        </ul>
      )}
      {offer.note && <p className="mt-2 text-[12px] italic text-muted">{offer.note}</p>}

      <div className="mt-3 border-t border-line pt-3">
        <Seats offer={offer} />
        <div className="mt-2.5">
          {offer.isMine ? (
            <Button variant="secondary" className="w-full" onClick={() => onManage(offer)}>Manage my ride</Button>
          ) : board.myRequest ? (
            <p className="text-[11.5px] text-muted">
              {board.myRequest.offerId === offer.id
                ? `Your seat: ${RIDE_REQUEST_LABELS[board.myRequest.status]}`
                : 'You already have a ride request on this hike.'}
            </p>
          ) : (
            <Button
              variant={full ? 'secondary' : 'primary'}
              className="w-full"
              disabled={board.closedReason != null || offer.status === 'paused'}
              onClick={() => onRequest(offer)}
            >
              {offer.status === 'paused' ? 'Requests paused' : full ? 'Join the waitlist' : 'Request a seat'}
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}

function OfferForm({ open, onClose, board, offer, tripId }: {
  open: boolean
  onClose: () => void
  board: CarpoolBoard
  offer: CarpoolOffer | null
  tripId: string
}) {
  const toast = useToast()
  const { preferences: prefs } = useDriverCarpoolPrefs()
  const [saveAsDefault, setSaveAsDefault] = useState(false)
  const [startLocation, setStartLocation] = useState(offer?.startLocation ?? '')
  const [startZone, setStartZone] = useState<string>(CARPOOL_PICKUP_ZONES.includes(offer?.startLocation as any) ? (offer?.startLocation ?? '') : 'Other')
  const [meetingPoint, setMeetingPoint] = useState(offer?.meetingPoint ?? '')
  const [departureAt, setDepartureAt] = useState(toLocalInput(offer?.departureAt ?? null))
  const [seats, setSeats] = useState(String(offer?.seatsOffered ?? 2))
  const [direction, setDirection] = useState<CarpoolDirection>(offer?.direction ?? 'both')
  const [make, setMake] = useState('')
  const [model, setModel] = useState('')
  const [colour, setColour] = useState('')
  const [note, setNote] = useState(offer?.note ?? '')
  const [stops, setStops] = useState((offer?.stops ?? []).map((stop) => stop.name).join(', '))
  // Pre-fill from saved preferences when creating a new offer.
  useEffect(() => {
    if (offer) return
    if (!prefs) return
    if (prefs.startLocation) { setStartLocation(prefs.startLocation); setStartZone(CARPOOL_PICKUP_ZONES.includes(prefs.startLocation as any) ? prefs.startLocation : 'Other') }
    if (prefs.meetingPoint) setMeetingPoint(prefs.meetingPoint)
    if (prefs.seats) setSeats(String(prefs.seats))
    if (prefs.direction) setDirection(prefs.direction as CarpoolDirection)
    if (prefs.vehicleMake) setMake(prefs.vehicleMake)
    if (prefs.vehicleModel) setModel(prefs.vehicleModel)
    if (prefs.vehicleColour) setColour(prefs.vehicleColour)
    if (prefs.stops?.length) setStops(prefs.stops.join(', '))
    if (prefs.note) setNote(prefs.note)
  }, [prefs, offer])
  const save = useApiMutation(
    (body: Record<string, unknown>) => api(`/carpool/hikes/${tripId}/offers`, { method: 'POST', json: body }),
    ['carpool', 'ride-offers'],
    { onSuccess: () => { toast(offer ? 'Ride updated' : 'Ride offered'); onClose() } },
  )
  const maxSeats = Math.min(board.settings.maxSeats, CARPOOL_MAX_SEATS)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={offer ? 'Edit my ride' : 'Offer a ride'}
      description="Share the ride. Share the adventure."
      footer={(
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => {
              const body = {
                startLocation: startZone === 'Other' ? (startLocation || 'Other') : startZone,
                meetingPoint: meetingPoint || null,
                departureAt: departureAt ? new Date(departureAt).getTime() : null,
                seats: Number(seats),
                direction,
                vehicleMake: make || null,
                vehicleModel: model || null,
                vehicleColour: colour || null,
                note: note || null,
                stops: stops.split(',').map((name) => name.trim()).filter(Boolean).map((name) => ({ name })),
              }
              save.mutate(body)
              if (saveAsDefault) {
                saveDriverCarpoolPrefs({
                  vehicleMake: make || null,
                  vehicleModel: model || null,
                  vehicleColour: colour || null,
                  seats: Number(seats),
                  startLocation: startZone === 'Other' ? (startLocation || 'Other') : startZone,
                  meetingPoint: meetingPoint || null,
                  direction,
                  stops: stops.split(',').map((name) => name.trim()).filter(Boolean),
                  note: note || null,
                }).catch(() => undefined)
              }
            }}
          >
            Save ride
          </Button>
        </div>
      )}
    >
      <div className="space-y-3">
        <label className="block text-[12px] font-medium">Starting zone
          <select className={inputClass + ' mt-1'} value={startZone} onChange={(e) => setStartZone(e.target.value)}>
            {CARPOOL_PICKUP_ZONES.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </select>
        </label>
        {startZone === 'Other' && (
          <label className="block text-[12px] font-medium">Starting area
            <input className={inputClass + ' mt-1'} value={startLocation} onChange={(e) => setStartLocation(e.target.value)} placeholder="e.g. Fujairah" />
          </label>
        )}
        <label className="block text-[12px] font-medium">Journey type
          <select className={inputClass + ' mt-1'} value={direction} onChange={(e) => setDirection(e.target.value as CarpoolDirection)}>
            {CARPOOL_DIRECTIONS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
          </select>
          <span className="mt-1 block text-[11px] font-normal text-muted">{CARPOOL_DIRECTIONS.find((entry) => entry.value === direction)?.hint}</span>
        </label>
        <label className="block text-[12px] font-medium">Meeting point
          <input className={inputClass + ' mt-1'} value={meetingPoint} onChange={(e) => setMeetingPoint(e.target.value)} placeholder="e.g. Al Majaz Park" />
        </label>
        <label className="block text-[12px] font-medium">Departure time
          <DateTimeInput wrapperClassName="mt-1" value={departureAt} onChange={setDepartureAt} aria-label="Departure time" />
          <span className="mt-1 block text-[11px] font-normal text-muted">Date DD/MM/YYYY · Time HH:MM (24-hour).</span>
        </label>
        <label className="block text-[12px] font-medium">Passenger seats
          <input type="number" min={1} max={maxSeats} className={inputClass + ' mt-1'} value={seats} onChange={(e) => setSeats(e.target.value)} />
          <span className="mt-1 block text-[11px] font-normal text-muted">Up to {maxSeats} on this hike. Confirmed passengers stay safe.</span>
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label className="block text-[12px] font-medium">Make
            <input className={inputClass + ' mt-1'} value={make} onChange={(e) => setMake(e.target.value)} placeholder="Toyota" />
          </label>
          <label className="block text-[12px] font-medium">Model
            <input className={inputClass + ' mt-1'} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Prado" />
          </label>
          <label className="block text-[12px] font-medium">Colour
            <input className={inputClass + ' mt-1'} value={colour} onChange={(e) => setColour(e.target.value)} placeholder="White" />
          </label>
        </div>
        <label className="block text-[12px] font-medium">Pickup stops
          <input className={inputClass + ' mt-1'} value={stops} onChange={(e) => setStops(e.target.value)} placeholder="Al Mamzar, Deira" />
          <span className="mt-1 block text-[11px] font-normal text-muted">Separate stops with commas. Use public places only.</span>
        </label>
        <label className="block text-[12px] font-medium">Note for passengers
          <input className={inputClass + ' mt-1'} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Please be on time" />
        </label>
        <label className="flex items-center gap-2 text-[12px] font-medium">
          <input type="checkbox" checked={saveAsDefault} onChange={(e) => setSaveAsDefault(e.target.checked)} />
          Save these details for next time
        </label>
        {save.error && <p className="text-[12px] text-danger">{save.error.message}</p>}
      </div>
    </Dialog>
  )
}

function RequestDialog({ open, onClose, offer, tripId }: {
  open: boolean
  onClose: () => void
  offer: CarpoolOffer | null
  tripId: string
  onReport?: () => void
}) {
  const toast = useToast()
  const [seats, setSeats] = useState('1')
  const [pickup, setPickup] = useState(offer?.stops[0]?.name ?? offer?.meetingPoint ?? '')
  const [direction, setDirection] = useState<CarpoolDirection>(offer?.direction ?? 'both')
  const send = useApiMutation(
    (body: Record<string, unknown>) => api(`/carpool/hikes/${tripId}/requests`, { method: 'POST', json: body }),
    ['carpool', 'ride-offers'],
    { onSuccess: (result) => { const status = (result as { status?: string }).status; toast(status === 'confirmed' ? 'Seat confirmed' : status === 'waitlisted' ? 'You are on the waitlist' : 'Seat request sent'); onClose() } },
  )
  if (!offer) return null
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Ride with ${offer.driverName}`}
      description={`${offer.seatsAvailable} seat${offer.seatsAvailable === 1 ? '' : 's'} available`}
      footer={(
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={send.isPending}
            onClick={() => send.mutate({ offerId: offer.id, seats: Number(seats), pickup: pickup || null, direction })}
          >
            {offer.seatsAvailable > 0 ? 'Send request' : 'Join waitlist'}
          </Button>
        </div>
      )}
    >
      <div className="space-y-3">
        <label className="block text-[12px] font-medium">Passengers
          <input type="number" min={1} max={Math.max(1, offer.seatsAvailable)} className={inputClass + ' mt-1'} value={seats} onChange={(e) => setSeats(e.target.value)} />
        </label>
        <label className="block text-[12px] font-medium">Pickup zone
          <select className={inputClass + ' mt-1'} value={pickup} onChange={(e) => setPickup(e.target.value)}>
            {CARPOOL_PICKUP_ZONES.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
            <option value="">I will agree with the driver</option>
          </select>
        </label>
        <label className="block text-[12px] font-medium">Journey type
          <select className={inputClass + ' mt-1'} value={direction} onChange={(e) => setDirection(e.target.value as CarpoolDirection)}>
            {CARPOOL_DIRECTIONS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
          </select>
          <span className="mt-1 block text-[11px] font-normal text-muted">{CARPOOL_DIRECTIONS.find((entry) => entry.value === direction)?.hint}</span>
        </label>
        {send.error && <p className="text-[12px] text-danger">{send.error.message}</p>}
      </div>
    </Dialog>
  )
}

function ManageDialog({ open, onClose, offer, tripId, onReport }: {
  open: boolean
  onClose: () => void
  offer: CarpoolOffer | null
  tripId: string
  onReport?: () => void
}) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const decide = useApiMutation(
    (body: { requestId: string; decision: 'accept' | 'decline' }) => api(`/carpool/hikes/${tripId}/requests/${body.requestId}/decide`, { method: 'POST', json: { decision: body.decision } }),
    ['carpool', 'ride-offers'],
    { onSuccess: () => toast('Request answered') },
  )
  const pause = useApiMutation(
    (paused: boolean) => api(`/carpool/hikes/${tripId}/offers/pause`, { method: 'POST', json: { paused } }),
    ['carpool', 'ride-offers'],
    { onSuccess: () => toast('Ride status updated') },
  )
  const cancel = useApiMutation(
    () => api(`/carpool/hikes/${tripId}/offers`, { method: 'DELETE', json: { reason } }),
    ['carpool', 'ride-offers'],
    { onSuccess: () => { toast('Ride cancelled'); onClose() } },
  )
  if (!offer) return null
  return (
    <Dialog open={open} onClose={onClose} title="My ride" description={`${offer.seatsConfirmed} confirmed · ${offer.seatsAvailable} free`}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => pause.mutate(offer.status !== 'paused')} loading={pause.isPending}>
            {offer.status === 'paused' ? 'Resume requests' : 'Pause requests'}
          </Button>
        </div>

        <section>
          <h3 className="text-[12px] font-semibold">Confirmed passengers</h3>
          {offer.passengers.length === 0
            ? <p className="mt-1 text-[12px] text-muted">No passengers yet.</p>
            : (
              <ul className="mt-2 space-y-2">
                {offer.passengers.map((person) => (
                  <li key={person.sub} className="flex items-center gap-2 rounded-tile bg-surface-2 px-2.5 py-2 text-[12px]">
                    <Avatar name={person.name} hue={person.hue} src={avatarUrl(person) ?? undefined} size={26} />
                    <span className="min-w-0 flex-1 truncate">
                      {person.name}{person.membershipNumber ? ` · ${person.membershipNumber}` : ''}
                      <span className="block text-[11px] text-muted">{person.pickup ?? 'Pickup not set'} · {person.seats} seat{person.seats === 1 ? '' : 's'}</span>
                      {person.emergency && (person.emergency.name || person.emergency.phone) && (
                        <span className="block text-[11px] font-medium text-fg" aria-label={`Emergency contact: ${person.emergency.name ?? 'not set'}${person.emergency.phone ? `, phone ${person.emergency.phone}` : ''}`}>Emergency contact: {person.emergency.name ?? '—'}{person.emergency.phone ? ` · ${person.emergency.phone}` : ''}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <div className="pt-2">
          <Button size="sm" variant="ghost" onClick={() => onReport?.()}>
            Report an issue
          </Button>
        </div>

        <section>
          <h3 className="text-[12px] font-semibold">Requests</h3>
          {offer.pending.length === 0
            ? <p className="mt-1 text-[12px] text-muted">No waiting requests.</p>
            : (
              <ul className="mt-2 space-y-2">
                {offer.pending.map((person) => (
                  <li key={person.sub} className="rounded-tile bg-surface-2 px-2.5 py-2">
                    <div className="flex items-center gap-2 text-[12px]">
                      <Avatar name={person.name} hue={person.hue} src={avatarUrl(person) ?? undefined} size={24} />
                      <span className="min-w-0 flex-1 truncate">{person.name} · {person.seats} seat{person.seats === 1 ? '' : 's'}</span>
                      <StatusChip status="pending" />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">{person.pickup ?? 'Pickup not set'}</p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="primary" onClick={() => decide.mutate({ requestId: person.requestId!, decision: 'accept' })}>Accept</Button>
                      <Button size="sm" variant="secondary" onClick={() => decide.mutate({ requestId: person.requestId!, decision: 'decline' })}>Decline</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          {decide.error && <p className="mt-2 text-[12px] text-danger" role="alert" aria-live="assertive">{decide.error.message}</p>}
        </section>

        <section className="border-t border-line pt-3">
          <h3 className="text-[12px] font-semibold text-danger">Cancel this ride</h3>
          <p className="mt-1 text-[11.5px] text-muted">All passengers are notified and their hike places stay. A reason is required.</p>
          {confirmCancel
            ? (
              <div className="mt-2 space-y-2">
                <input className={inputClass} placeholder="Reason, e.g. car trouble" value={reason} onChange={(e) => setReason(e.target.value)} />
                <div className="flex gap-2">
                  <Button size="sm" variant="danger" loading={cancel.isPending} disabled={!reason.trim()} onClick={() => cancel.mutate(undefined)}>Confirm cancellation</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(false)}>Keep ride</Button>
                </div>
                {cancel.error && <p className="text-[12px] text-danger" role="alert" aria-live="assertive">{cancel.error.message}</p>}
              </div>
            )
            : <Button size="sm" variant="secondary" className="mt-2" onClick={() => setConfirmCancel(true)}>Cancel ride…</Button>}
        </section>
      </div>
    </Dialog>
  )
}

function SettingsDialog({ open, onClose, settings, tripId }: {
  open: boolean
  onClose: () => void
  settings: CarpoolSettings
  tripId: string
}) {
  const toast = useToast()
  const [mode, setMode] = useState(settings.bookingMode)
  const [maxSeats, setMaxSeats] = useState(String(settings.maxSeats))
  const [waitlist, setWaitlist] = useState(settings.allowWaitlist)
  const [enabled, setEnabled] = useState(settings.enabled)
  const [deadline, setDeadline] = useState(toLocalInput(settings.bookingDeadline))
  const save = useApiMutation(
    () => api(`/carpool/hikes/${tripId}/settings`, {
      method: 'PATCH',
      json: { bookingMode: mode, maxSeats: Number(maxSeats), allowWaitlist: waitlist, enabled, bookingDeadline: deadline ? new Date(deadline).getTime() : null },
    }),
    ['carpool'],
    { onSuccess: () => { toast('Carpool settings saved'); onClose() } },
  )
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Carpool settings"
      description="These rules apply to this hike only."
      footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button>}
    >
      <div className="space-y-3">
        <label className="block text-[12px] font-medium">Booking rule
          <select className={inputClass + ' mt-1'} value={mode} onChange={(e) => setMode(e.target.value as CarpoolSettings['bookingMode'])}>
            {CARPOOL_BOOKING_MODES.map((entry) => <option key={entry.mode} value={entry.mode}>{entry.label}</option>)}
          </select>
          <span className="mt-1 block text-[11px] font-normal text-muted">{CARPOOL_BOOKING_MODES.find((entry) => entry.mode === mode)?.hint}</span>
        </label>
        <label className="block text-[12px] font-medium">Maximum seats per vehicle
          <input type="number" min={1} max={CARPOOL_MAX_SEATS} className={inputClass + ' mt-1'} value={maxSeats} onChange={(e) => setMaxSeats(e.target.value)} />
        </label>
        <label className="block text-[12px] font-medium">Booking deadline
          <DateTimeInput wrapperClassName="mt-1" value={deadline} onChange={setDeadline} aria-label="Booking deadline" />
          <span className="mt-1 block text-[11px] font-normal text-muted">Date DD/MM/YYYY · Time HH:MM (24-hour). Empty means the hike start time.</span>
        </label>
        <label className="flex items-center gap-2 text-[12px] font-medium">
          <input type="checkbox" checked={waitlist} onChange={(e) => setWaitlist(e.target.checked)} /> Allow a waitlist
        </label>
        <label className="flex items-center gap-2 text-[12px] font-medium">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Carpooling enabled for this hike
        </label>
        {save.error && <p className="text-[12px] text-danger">{save.error.message}</p>}
      </div>
    </Dialog>
  )
}

function ConcernDialog({ open, onClose, tripId }: { open: boolean; onClose: () => void; tripId: string }) {
  const toast = useToast()
  const [message, setMessage] = useState('')
  const send = useApiMutation(
    () => api(`/carpool/hikes/${tripId}/concern`, { method: 'POST', json: { message } }),
    [],
    { onSuccess: () => { toast('Concern sent to the organiser'); setMessage(''); onClose() } },
  )
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Report a carpool concern"
      description="The organiser and hike leaders see this. Use it for safety or comfort issues."
      footer={<Button variant="primary" loading={send.isPending} disabled={!message.trim()} onClick={() => send.mutate(undefined)}>Send concern</Button>}
    >
      <textarea className={inputClass + ' min-h-24 py-2'} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What happened?" />
      {send.error && <p className="mt-2 text-[12px] text-danger" role="alert" aria-live="assertive">{send.error.message}</p>}
    </Dialog>
  )
}


/** Organiser view: who has a seat, who still needs one, and a quick move. */
function OrganiserLists({ board, tripId }: { board: CarpoolBoard; tripId: string }) {
  const toast = useToast()
  const assign = useApiMutation(
    (body: { passengerSub: string; offerId: string }) =>
      api(`/carpool/hikes/${tripId}/assign`, {
        method: 'PATCH',
        json: { passengerSub: body.passengerSub, offerId: body.offerId, reason: 'Placed from the hike carpool panel' },
      }),
    ['carpool', 'ride-offers'],
    { onSuccess: () => toast('Passenger placed') },
  )
  const drivers = board.offers.filter((offer) => offer.status === 'active' && offer.seatsAvailable > 0 && !offer.isMine)
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      <div>
        <h5 className="text-[11.5px] font-semibold text-fg">Have transport ({board.withTransport.length})</h5>
        {board.withTransport.length === 0
          ? <p className="mt-1 text-[11.5px]">No one is placed in a car yet.</p>
          : (
            <ul className="mt-1.5 space-y-1">
              {board.withTransport.map((person) => (
                <li key={person.sub} className="flex flex-wrap justify-between gap-x-2">
                  <span className="min-w-0 truncate">{person.name}</span>
                  <span className="text-[11px] text-muted">with {person.driverName}{person.pickup ? ` · ${person.pickup}` : ''}{person.checkedIn ? ' · here' : ''}</span>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div>
        <h5 className="text-[11.5px] font-semibold text-warning">Need a ride ({board.needsRide.length})</h5>
        {board.needsRide.length === 0
          ? <p className="mt-1 text-[11.5px] text-success">Everyone who asked for a ride has a seat.</p>
          : (
            <ul className="mt-1.5 space-y-2">
              {board.needsRide.map((person) => (
                <li key={person.sub}>
                  <span className="block text-[12px] text-fg">
                    {person.name} · {person.seats} seat{person.seats === 1 ? '' : 's'}{person.pickup ? ` · ${person.pickup}` : ''}
                  </span>
                  {drivers.length > 0 ? (
                    <select
                      className={inputClass + ' mt-1'}
                      value=""
                      disabled={assign.isPending}
                      onChange={(event) => {
                        if (event.target.value) assign.mutate({ passengerSub: person.sub, offerId: event.target.value })
                      }}
                    >
                      <option value="">Place in a car…</option>
                      {drivers.map((offer) => (
                        <option key={offer.id} value={offer.id}>
                          {offer.driverName} · {offer.seatsAvailable} free
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="block text-[11px]">No car has a free seat. Ask a driver to add one.</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        {board.waitlist.length > 0 && (
          <p className="mt-1.5 text-[11.5px]">On the waitlist: {board.waitlist.map((person) => person.name).join(', ')}</p>
        )}
        {assign.error && <p className="mt-1 text-[11.5px] text-danger" role="alert" aria-live="assertive">{assign.error.message}</p>}
      </div>
    </div>
  )
}

export function SmartCarpool({ tripId, juniorsOnHike }: { tripId: string; juniorsOnHike?: boolean }) {
  const { board, isLoading } = useCarpool(tripId)
  const [offerForm, setOfferForm] = useState(false)
  const [manage, setManage] = useState(false)
  const [requestOffer, setRequestOffer] = useState<CarpoolOffer | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [concernOpen, setConcernOpen] = useState(false)
  const [flagOpen, setFlagOpen] = useState(false)
  const [flagMessage, setFlagMessage] = useState('')
  const [flagSubject, setFlagSubject] = useState<string | null>(null)
  const toast = useToast()
  const checkIn = useApiMutation(
    () => api(`/carpool/hikes/${tripId}/checkin`, { method: 'POST' }),
    ['carpool', tripId],
    { onSuccess: () => toast('Checked in at the meeting point') },
  )
  const { info: carryInfo } = useCarryForwardInfo(tripId)
  const carryForward = useApiMutation(
    () => carryForwardCarpool(tripId),
    ['carpool', tripId],
    { onSuccess: (r) => toast(`Carried forward ${r.carriedOffers} offer(s) and ${r.carriedAssignments} assignment(s)`) },
  )

  if (isLoading) return <Skeleton className="h-40 rounded-card" />
  if (!board) return <p className="text-[12px] text-muted">Carpooling is not available for this hike.</p>

  const mine = board.myOffer
  const myRequest = board.myRequest

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">SMART CARPOOLING</h2>
          <p className="text-[11.5px] text-muted">SHARE THE RIDE. SHARE THE ADVENTURE.</p>
        </div>
        <div className="flex gap-2">
          {board.canManage && (
            <Button size="sm" variant="ghost" onClick={() => setSettingsOpen(true)}>Settings</Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setConcernOpen(true)}>
            <ShieldAlert className="size-3.5" /> Report
          </Button>
        </div>
      </div>

      {board.closedReason && (
        <p className="rounded-tile bg-surface-2 px-3 py-2 text-[12px] text-muted">{board.closedReason}</p>
      )}

      {myRequest && (
        <div className="rounded-card border border-accent/30 bg-accent-soft p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12.5px] font-semibold">My ride</h3>
            <StatusChip status={myRequest.status} />
          </div>
          <p className="mt-1.5 text-[12.5px]">
            {myRequest.status === 'waitlisted'
              ? `Waitlist with ${myRequest.driverName}`
              : `Riding with ${myRequest.driverName}`}
          </p>
          <p className="text-[11.5px] text-muted">
            {[myRequest.startLocation, myRequest.meetingPoint, myRequest.pickup, dateTime(myRequest.departureAt), myRequest.vehicle].filter(Boolean).join(' · ')}
          </p>
          <p className="mt-1 text-[11px] text-muted">{myRequest.seats} seat{myRequest.seats === 1 ? '' : 's'} · {RIDE_REQUEST_LABELS[myRequest.status]} · {CARPOOL_DIRECTIONS.find((entry) => entry.value === myRequest.direction)?.label ?? 'Both ways'}</p>
          {myRequest.status === 'confirmed' && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => checkIn.mutate()} disabled={checkIn.isPending}>
                I am here
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { setFlagSubject(null); setFlagOpen(true) }}>
                Report an issue
              </Button>
            </div>
          )}
        </div>
      )}

      {mine && (
        <div className="rounded-card border border-line bg-surface p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12.5px] font-semibold">My ride offers</h3>
            <Button size="sm" variant="secondary" onClick={() => setManage(true)}>Manage</Button>
          </div>
          <p className="mt-1 text-[12px] text-muted">
            {mine.seatsConfirmed} confirmed · {mine.seatsPending} pending · {mine.seatsAvailable} free of {mine.seatsOffered}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => setOfferForm(true)}>Edit ride</Button>
            <Button size="sm" variant="ghost" onClick={() => setManage(true)}>Passengers ({mine.passengers.length})</Button>
            {mine.status === 'active' && (
              <Button size="sm" variant="secondary" onClick={() => checkIn.mutate()} disabled={checkIn.isPending}>
                I am here
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold"><Star className="size-4" /> Find a Ride</h3>
          {board.offers.length === 0
            ? <p className="text-[12px] text-muted">No rides offered yet. Ask the organiser or offer your own.</p>
            : (
              <div className="space-y-3">
                {board.offers.map((offer) => (
                  <OfferCard
                    key={offer.id}
                    offer={offer}
                    board={board}
                    onRequest={(selected) => setRequestOffer(selected)}
                    onManage={() => setManage(true)}
                  />
                ))}
              </div>
            )}
        </section>

        {board.canManage && (
        <section className="space-y-3 mb-4">
          <h3 className="text-[12px] font-semibold text-warning">Pre-hike capacity planning</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] text-muted">Members needing transport</p>
              <p className="text-[18px] font-semibold">{board.totals.withoutTransport ?? 0}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted">Seats available</p>
              <p className="text-[18px] font-semibold">{board.totals.seatsAvailable ?? 0}</p>
            </div>
            {(board.totals.seatsShortfall ?? 0) > 0 && (
              <div>
                <p className="text-[11px] text-muted">Shortfall</p>
                <p className="text-[18px] font-semibold text-danger">{board.totals.seatsShortfall ?? 0}</p>
              </div>
            )}
          </div>
          <p className="mt-3 text-[10px] text-warning">
            Recruit additional drivers before the hike to cover the shortfall.
          </p>
        </section>
      )}

        <section className="space-y-3">
          <h3 className="text-[13px] font-semibold">Offer a Ride</h3>
          {carryInfo?.available && board.offers.length === 0 && (
            <Button variant="secondary" className="w-full" onClick={() => carryForward.mutate()} loading={carryForward.isPending}>
              Carry forward from previous hike
            </Button>
          )}
          {board.canOffer && !mine && (
            <Button variant="primary" className="w-full" onClick={() => setOfferForm(true)}>Offer seats in my car</Button>
          )}
          {!board.canOffer && !mine && (
            <p className="rounded-tile bg-surface-2 px-3 py-2 text-[12px] text-muted">
              {board.closedReason ?? 'Join this hike to offer a ride.'}
            </p>
          )}

          <div className="rounded-card border border-line bg-surface p-3.5">
            <h4 className="text-[12px] font-semibold">Still need a seat</h4>
            {board.needsRide.length === 0 && board.waitlist.length === 0
              ? <p className="mt-1 text-[12px] text-muted">Everyone has a ride.</p>
              : (
                <ul className="mt-2 space-y-1.5 text-[12px]">
                  {board.needsRide.map((person) => (
                    <li key={person.sub} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{person.name}</span>
                      <span className="shrink-0 text-[11px] text-muted">{person.seats} seat{person.seats === 1 ? '' : 's'} · {person.pickup ?? 'no pickup'}</span>
                    </li>
                  ))}
                  {board.waitlist.map((person) => (
                    <li key={person.sub} className="flex justify-between gap-2 text-muted">
                      <span className="min-w-0 truncate">{person.name}</span>
                      <span className="shrink-0 text-[11px]">waitlisted</span>
                    </li>
                  ))}
                </ul>
              )}
          </div>

          {board.canManage && (
            <div className="rounded-card border border-line bg-surface p-3.5 text-[12px] text-muted">
              <h4 className="text-[12px] font-semibold text-fg">Organiser view</h4>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <span>{board.totals.drivers} driver{board.totals.drivers === 1 ? '' : 's'}</span>
                <span>{board.totals.seatsOffered} seat{board.totals.seatsOffered === 1 ? '' : 's'} offered</span>
                <span>{board.totals.seatsConfirmed} confirmed</span>
                <span>{board.totals.seatsPending} pending</span>
                <span>{board.totals.seatsAvailable} free</span>
                <span>{board.totals.withoutTransport} without transport</span>
                <span>{board.totals.cancellations} cancellation{board.totals.cancellations === 1 ? '' : 's'}</span>
                <span>{board.totals.incompleteReturn} incomplete return{board.totals.incompleteReturn === 1 ? '' : 's'}</span>
              </div>
              {board.totals.seatsPending > 0 && (
                <p className="mt-2 text-[11.5px] text-warning">
                  {board.totals.seatsPending} request{board.totals.seatsPending === 1 ? '' : 's'} wait for the driver.
                </p>
              )}
              <OrganiserLists board={board} tripId={tripId} />
            </div>
          )}
        </section>
      </div>

      {juniorsOnHike && (
        <p className="text-[11px] leading-relaxed text-muted">
          A Junior Hiker rides only with their parent or guardian, or with an approved alternative supervisor for this hike.
        </p>
      )}

      <p className="mt-2 text-[11px] text-muted"><strong>Free voluntary community rides. No commercial fares or payments. Use only if you are a registered ADVENTUR NEXT member.</strong></p>

      <OfferForm open={offerForm} onClose={() => setOfferForm(false)} board={board} offer={mine} tripId={tripId} />
      <RequestDialog key={requestOffer?.id ?? 'none'} open={requestOffer != null} onClose={() => setRequestOffer(null)} offer={requestOffer} tripId={tripId} />
      <ManageDialog open={manage} onClose={() => setManage(false)} offer={mine} tripId={tripId} onReport={() => { setFlagSubject(null); setFlagOpen(true) }} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={board.settings} tripId={tripId} />
      <ConcernDialog open={concernOpen} onClose={() => setConcernOpen(false)} tripId={tripId} />
      <Dialog open={flagOpen} onClose={() => setFlagOpen(false)} title="Report an issue" description="Internal flag for safety or conduct concerns. The organiser and master admin are notified.">
        <div className="space-y-3">
          <label className="block text-[12px] font-medium">What happened?
            <textarea className={inputClass + ' mt-1'} rows={4} value={flagMessage} onChange={(e) => setFlagMessage(e.target.value)} placeholder="Describe the concern" />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFlagOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={async () => {
              if (!flagMessage.trim()) return
              try {
                await flagCarpoolRide(tripId, flagMessage.trim(), flagSubject ?? undefined)
                toast('Issue reported')
                setFlagMessage('')
                setFlagOpen(false)
              } catch (e) {
                toast('Could not report issue')
              }
            }}>Submit</Button>
          </div>
        </div>
      </Dialog>

    </div>
  )
}
