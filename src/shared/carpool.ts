/**
 * SMART CARPOOLING — the shared contract.
 *
 * The seat truth stays where it always was: `rsvps.ride_seats` for a driver and
 * `rsvps.ride_driver_sub` + `rsvps.need_ride` for a passenger. The new tables
 * add the details a carpool needs (departure, stops, vehicle, requests,
 * waitlist, history) without copying a single seat count.
 */

export type CarpoolBookingMode = 'auto' | 'driver_approval' | 'organiser'

export const CARPOOL_BOOKING_MODES: { mode: CarpoolBookingMode; label: string; hint: string }[] = [
  { mode: 'auto', label: 'Instant seat', hint: 'A passenger takes a free seat at once.' },
  { mode: 'driver_approval', label: 'Driver approves', hint: 'The driver accepts or declines each request.' },
  { mode: 'organiser', label: 'Organiser assigns', hint: 'Requests wait for the organiser to place them.' },
]

export type RideRequestStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'waitlisted' | 'withdrawn'

export const RIDE_REQUEST_LABELS: Record<RideRequestStatus, string> = {
  pending: 'Request pending',
  confirmed: 'Confirmed',
  declined: 'Declined',
  cancelled: 'Cancelled',
  waitlisted: 'Waitlisted',
  withdrawn: 'Ride withdrawn',
}

export type RideOfferStatus = 'active' | 'paused' | 'cancelled'

export interface CarpoolSettings {
  enabled: boolean
  bookingMode: CarpoolBookingMode
  maxSeats: number
  bookingDeadline: number | null
  allowWaitlist: boolean
  requirePickup: boolean
}

export interface CarpoolStop {
  id: string
  name: string
  pickupAt: number | null
  note: string | null
}

export interface CarpoolPassenger {
  sub: string
  name: string
  membershipNumber: string | null
  picture: string | null
  hue: number
  seats: number
  pickup: string | null
  status: RideRequestStatus
  requestId: string | null
  isJunior: boolean
  note: string | null
}

export interface CarpoolOffer {
  id: string
  driverSub: string
  driverName: string
  driverMembershipNumber: string | null
  driverPicture: string | null
  driverHue: number
  startLocation: string
  meetingPoint: string | null
  departureAt: number | null
  vehicle: string | null
  seatsOffered: number
  seatsConfirmed: number
  seatsPending: number
  seatsAvailable: number
  status: RideOfferStatus
  note: string | null
  stops: CarpoolStop[]
  passengers: CarpoolPassenger[]
  pending: CarpoolPassenger[]
  isMine: boolean
  mapUrl: string | null
}

export interface CarpoolMyRequest {
  id: string
  offerId: string
  driverName: string
  status: RideRequestStatus
  seats: number
  pickup: string | null
  departureAt: number | null
  meetingPoint: string | null
  vehicle: string | null
  startLocation: string
  driverSub: string
}

export interface CarpoolBoard {
  settings: CarpoolSettings
  offers: CarpoolOffer[]
  myOffer: CarpoolOffer | null
  myRequest: CarpoolMyRequest | null
  needsRide: { sub: string; name: string; seats: number; pickup: string | null }[]
  waitlist: { sub: string; name: string; seats: number; pickup: string | null }[]
  /** Everyone with a confirmed seat, and the driver who holds it. */
  withTransport: { sub: string; name: string; driverName: string; pickup: string | null; seats: number }[]
  totals: {
    drivers: number
    seatsOffered: number
    seatsConfirmed: number
    seatsPending: number
    seatsAvailable: number
    needsRide: number
    waitlisted: number
    withoutTransport: number
  }
  canManage: boolean
  canOffer: boolean
  canRequest: boolean
  closedReason: string | null
}

export const CARPOOL_MAX_SEATS = 8

/** A public map link for a meeting point. No home address is ever stored. */
export function mapLink(place: string | null | undefined): string | null {
  if (!place || !place.trim()) return null
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.trim())}`
}
