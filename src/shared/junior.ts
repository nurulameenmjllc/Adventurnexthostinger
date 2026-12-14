// Junior Hiker status, age rules and the parental consent document.
// One place for the definitions, shared by the registration form, the
// parental approval page, the hike join checks and the admin panel, so the
// wording and the age maths read the same everywhere.

export type JuniorStatus =
  | 'pending_parent_approval'
  | 'pending_verification'
  | 'approved'
  | 'rejected'
  | 'consent_withdrawn'
  | 'suspended'
  | 'admin_override'
  | 'adult'

export const JUNIOR_STATUS_LABELS: Record<JuniorStatus, string> = {
  pending_parent_approval: 'Pending Parent Approval',
  pending_verification: 'Pending Verification',
  approved: 'Approved Junior Hiker',
  rejected: 'Rejected',
  consent_withdrawn: 'Consent Withdrawn',
  suspended: 'Suspended',
  admin_override: 'Admin Override (not parent-approved)',
  adult: 'Adult (18+)',
}

/** The statuses that still count as a Junior Hiker (until the 18th birthday). */
export const JUNIOR_ACTIVE_STATUSES: JuniorStatus[] = [
  'pending_parent_approval',
  'pending_verification',
  'approved',
  'rejected',
  'consent_withdrawn',
  'suspended',
  'admin_override',
]

/** Exact messages the hike page and the join checks must show. */
export const JUNIOR_ADULTS_ONLY_MESSAGE =
  'This hike is restricted to participants aged 18 and above. Junior Hikers cannot register for this activity.'
export const JUNIOR_NOT_APPROVED_MESSAGE =
  'Your Junior Hiker registration is not yet approved. Please ask your parent or legal guardian to complete the consent process before registering.'
export const JUNIOR_REGISTER_MESSAGE =
  'Your date of birth indicates that you are under 18. You must register as a Junior Hiker and obtain approval from your parent or legal guardian before participating in ADVENTUR NEXT activities.'
export const JUNIOR_GUARDIAN_ACCOMPANY_MESSAGE =
  'A parent or legal guardian must accompany this Junior Hiker on this hike.'

export const JUNIOR_CONSENT_TITLE =
  'ADVENTUR NEXT – JUNIOR HIKER PARENTAL/GUARDIAN CONSENT, PARTICIPATION & SAFETY ACKNOWLEDGEMENT'

/** Bump this whenever any consent wording below changes. Signed records keep the version they accepted. */
export const JUNIOR_CONSENT_VERSION = '1.1'

export const JUNIOR_ALTERNATIVE_CONSENT_VERSION = '1.0'

export const JUNIOR_PARENT_ACCOMPANY_MESSAGE =
  'This hike requires a parent or legal guardian to be registered for the same hike. Your parent or legal guardian must join this hike first, and stay registered, before you can register.'
export const JUNIOR_SUPERVISION_APPROVAL_REQUIRED_MESSAGE =
  'This hike uses an alternative supervision arrangement. A Junior Hiker may register only after the organiser has approved the arrangement for this specific hike and the parent or legal guardian has signed specific consent for this hike.'
export const JUNIOR_SUPERVISION_NOT_APPROVED_MESSAGE =
  'Alternative supervision is not yet fully approved for this hike. Junior Hiker registration is paused until the organiser completes the approval and the parent or legal guardian signs consent for this specific hike.'

export const JUNIOR_ALTERNATIVE_CONSENT_TITLE =
  'ADVENTUR NEXT – JUNIOR HIKER ALTERNATIVE SUPERVISION CONSENT (THIS HIKE ONLY)'

export const JUNIOR_ALTERNATIVE_CONSENT_SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: 'A. This consent is for this one hike only',
    body: [
      'This consent covers only the named Junior Hiker on the one hike named above. It does not approve supervision on any other hike, date or activity, and a new consent is needed for every hike that uses an alternative arrangement.',
      'The parent or legal guardian stays responsible for the Junior Hiker unless the organiser has approved the alternative arrangement in writing for this hike and this specific consent is signed.',
    ],
  },
  {
    heading: 'B. The designated responsible adult',
    body: [
      'The organiser names one designated responsible adult for this hike. That adult must attend the same hike, stay with the Junior Hiker, and remain responsible for the Junior Hiker throughout the activity.',
      'The Junior Hiker must follow that adult and the hike leader. The designated adult must know the meeting point, the route plan, the emergency contact details and when to stop the activity.',
    ],
  },
  {
    heading: 'C. Emergency arrangements',
    body: [
      'The parent or legal guardian authorises organisers and the designated adult to contact emergency services and the emergency contacts on the Junior Hiker record if an emergency occurs.',
      'Response may depend on local services, mobile coverage and how remote the area is. The parent or legal guardian remains responsible for medical and healthcare decisions for the child, and must keep the emergency contacts on the record up to date.',
    ],
  },
  {
    heading: 'D. Withdrawal and changes',
    body: [
      'The parent or legal guardian may refuse this arrangement, or withdraw this consent at any time before the hike. Withdrawal stops this route at once: the Junior Hiker may then join only if the parent or legal guardian attends the same hike.',
      'If the hike is cancelled, postponed or materially changed, this consent must be checked again. A material change means a new date, meeting point, route, leader or designated adult.',
    ],
  },
  {
    heading: 'E. Responsibility',
    body: [
      'Outdoor activities carry risks that cannot be removed, including slips, falls, heat, dehydration, weather change and delayed access to help. This consent does not protect ADVENTUR NEXT, its organisers, volunteers or hike leaders from negligence, and it does not exclude liability that UAE law does not allow to be excluded.',
    ],
  },
]

export const JUNIOR_ALTERNATIVE_CONSENT_CONFIRMATION =
  'I confirm that I am the parent or legally authorised guardian of the named Junior Hiker. I have read this hike-specific alternative supervision consent, I understand the named responsible adult and the emergency arrangements, and I voluntarily consent to this arrangement for this one hike only.'

export const JUNIOR_CONSENT_REVIEW_NOTE =
  'Written by the community, not a lawyer. This document must be reviewed for compliance with applicable UAE law before it is relied on. It is an informed-consent and safety acknowledgement: it does not exclude liability that UAE law does not allow to be excluded, and it is not protection against negligence.'

export const JUNIOR_CONSENT_CONFIRMATION =
  'I confirm that I am the parent or legally authorised guardian of the named Junior Hiker. I have read and understood this consent document, had the opportunity to review the risks and safety requirements, and voluntarily provide consent for participation subject to the restrictions and approvals applicable to each activity.'

export const JUNIOR_CONSENT_SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: 'A. Nature of ADVENTUR NEXT activities',
    body: [
      'ADVENTUR NEXT is a volunteer-led hiking community organising outdoor activities in the UAE, including mountains, wadis, rocky terrain, trails and other natural environments. It is not a registered adventure-tourism company, licensed guide service or commercial operator, and its hike leaders and organisers are volunteers.',
      'Hiking and outdoor activities involve inherent risks, including slips, trips and falls; uneven, steep, rocky and unstable terrain; heat, dehydration and sun exposure; rain, flash floods and changing weather; fatigue, physical exhaustion and injury; limited mobile network coverage; delayed access to medical assistance or emergency services; wildlife, insects and other natural hazards; and risks associated with transportation, group movement and remote locations.',
    ],
  },
  {
    heading: 'B. Parent/guardian responsibility',
    body: [
      'I confirm that I have the legal authority to provide this consent; that the Junior Hiker’s date of birth and registration information are accurate; and that I have assessed the child’s physical ability, maturity and suitability for ADVENTUR NEXT activities.',
      'I will disclose the information reasonably necessary for safe participation, ensure the child understands and follows hike instructions, safety rules and leader directions, and provide appropriate clothing, footwear, food, water and mandatory safety equipment. I will ensure the child arrives at the designated meeting point on time, will remain reachable during activities, and will provide an up-to-date emergency contact.',
      'By default a parent or legal guardian must attend the same hike and stay responsible for the Junior Hiker throughout the activity. Signed general consent alone is not permission for a Junior Hiker to attend without the parent or legal guardian. The only exception is an approved alternative supervision arrangement for that specific hike, with specific parent consent for that hike, as described below.',
      'I understand that participation in a particular hike is subject to its difficulty, age restrictions, equipment requirements and organiser approval, and that I may withdraw this consent at any time.',
    ],
  },
  {
    heading: 'C. Supervision and safeguarding',
    body: [
      'A parent or legal guardian must attend the same hike and stay responsible for the Junior Hiker throughout the activity, unless the organiser has approved an alternative supervision arrangement for that specific hike and the parent or legal guardian has signed specific consent for that hike. General consent alone never allows a Junior Hiker to attend alone. An approval for one hike never applies to another hike.',
      'If an alternative arrangement is approved for a specific hike, the designated responsible adult named by the organiser must attend that hike, stay with the Junior Hiker and follow the emergency plan. The Junior Hiker must follow that adult and the hike leader.',
      'A hike leader may refuse or discontinue a Junior Hiker’s participation if the terrain, weather, behaviour, equipment, fitness or other circumstances make participation unsuitable. Junior Hikers must follow the instructions of designated hike leaders and organisers.',
      'ADVENTUR NEXT follows appropriate child safeguarding and respectful conduct standards. Adult members are not permitted to privately communicate with a Junior Hiker through the website without appropriate safeguarding controls.',
    ],
  },
  {
    heading: 'D. Medical and emergency acknowledgement',
    body: [
      'I confirm that I have provided accurate emergency contact details and the relevant medical and allergy information necessary for safe participation.',
      'I authorise organisers to contact emergency services and me, as parent or legal guardian, if an emergency occurs. I understand that emergency response and medical treatment may be subject to the availability of local services, and that I remain responsible for making appropriate medical and healthcare decisions for the child.',
    ],
  },
  {
    heading: 'E. Responsibility and liability acknowledgement',
    body: [
      'I understand that voluntary outdoor activities carry inherent risks that cannot be removed, and I accept those inherent risks on behalf of the Junior Hiker to the extent permitted by UAE law. Participants and parents are responsible for their own conduct, for complying with safety instructions, and for bringing the equipment the hike requires.',
      'Nothing in this document excludes or limits liability that cannot legally be excluded under UAE law, and nothing in it protects any person against negligence or against obligations that cannot legally be excluded. This document does not claim that ADVENTUR NEXT, its organisers, volunteers, hike leaders or associated persons are completely exempt from all liability. The responsibility of ADVENTUR NEXT, its organisers, volunteers and hike leaders is limited to what applicable UAE law provides.',
      'The parent or legal guardian is responsible during the hike for the Junior Hiker’s conduct, equipment and readiness, unless an approved alternative arrangement for that specific hike names another responsible adult.',
    ],
  },
  {
    heading: 'F. Consent validity and withdrawal',
    body: [
      'This consent is specific to the named Junior Hiker. ADVENTUR NEXT records the date and time of approval, the parent or guardian’s verified identity and relationship, and the exact version of this document accepted.',
      'I may withdraw this consent at any time. Withdrawal immediately suspends the Junior Hiker’s eligibility for future hikes until valid consent is obtained again. Cancelled places are removed from future hikes.',
      'ADVENTUR NEXT keeps only the records needed for safety, consent and audit. A Junior Hiker’s date of birth, medical information and parent contact details are not shown to ordinary members. General consent is recorded with its document version and the date and time it was accepted; each alternative arrangement is recorded for one hike only, with its own consent version and date.',
    ],
  },
]

/** Whole years of age on a date, from a YYYY-MM-DD date of birth. Null when the date is not usable. */
export function ageYearsAt(dateOfBirth: string | null | undefined, at: Date = new Date()): number | null {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null
  const [y, m, d] = dateOfBirth.split('-').map(Number)
  if (!y || !m || !d) return null
  let age = at.getFullYear() - y
  const monthDiff = at.getMonth() + 1 - m
  if (monthDiff < 0 || (monthDiff === 0 && at.getDate() < d)) age -= 1
  return age
}

export function isUnder18(dateOfBirth: string | null | undefined, at: Date = new Date()): boolean {
  const age = ageYearsAt(dateOfBirth, at)
  return age !== null && age < 18
}

/**
 * The display name rule: a Junior Hiker's legal name in the database never
 * changes, but every screen shows "Jr." after it while they are under 18.
 * Names already ending in "Jr." are left alone so the suffix never doubles.
 */
export function isJuniorForDisplay(
  dateOfBirth: string | null | undefined,
  juniorStatus: string | null | undefined,
  at: Date = new Date(),
): boolean {
  if (juniorStatus === 'adult') return false
  if (juniorStatus && JUNIOR_ACTIVE_STATUSES.includes(juniorStatus as JuniorStatus)) {
    // A stored junior status ends at the 18th birthday even before the
    // record is reclassified, so the suffix follows the date of birth.
    return ageYearsAt(dateOfBirth, at) === null || ageYearsAt(dateOfBirth, at)! < 18
  }
  return isUnder18(dateOfBirth, at)
}

export function displayNameWithJr(
  name: string,
  dateOfBirth: string | null | undefined,
  juniorStatus?: string | null,
  at: Date = new Date(),
): string {
  const clean = String(name ?? '').trim()
  if (!clean || !isJuniorForDisplay(dateOfBirth, juniorStatus, at)) return clean
  if (/\bJr\.?$/i.test(clean)) return clean
  return `${clean} Jr.`
}
