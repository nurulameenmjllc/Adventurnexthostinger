export function normalizeLocation(str: string): string {
  return str.toLowerCase().trim().replace(/^\s*the\s+/i, '').replace(/\s+/g, ' ')
}

export function directionsCompatible(offerDir: string, reqDir: string): boolean {
  const offer = offerDir || 'both'
  const req = reqDir || 'both'
  // A both-direction offer covers any request direction.
  if (offer === 'both') return true
  // A both-direction request only matches a both-direction offer.
  if (req === 'both') return false
  // Single-direction offer matches only the same single direction.
  return offer === req
}

export function locationsCompatible(offer: any, req: any): boolean {
  const offerPickup = normalizeLocation(offer?.pickup_location ?? offer?.pickupLocation ?? '')
  const reqPickup = normalizeLocation(req?.pickup ?? '')
  if (offerPickup && reqPickup) {
    if (!offerPickup.includes(reqPickup) && !reqPickup.includes(offerPickup)) return false
  }
  const offerMeeting = normalizeLocation(offer?.meeting_point ?? offer?.meetingPoint ?? '')
  const reqMeeting = normalizeLocation(req?.meeting_point ?? req?.meetingPoint ?? '')
  if (offerMeeting && reqMeeting) {
    if (!offerMeeting.includes(reqMeeting) && !reqMeeting.includes(offerMeeting)) return false
  }
  const offerStart = normalizeLocation(offer?.start_location ?? offer?.startLocation ?? '')
  const reqStart = normalizeLocation(req?.start_location ?? req?.startLocation ?? '')
  if (offerStart && reqStart) {
    if (!offerStart.includes(reqStart) && !reqStart.includes(offerStart)) return false
  }
  return true
}