// ADVENTUR NEXT — PARTICIPANT UNDERTAKING, ASSUMPTION OF RISK & LIABILITY DISCLAIMER
//
// ADVENTUR NEXT is an informal, unregistered community of individuals who hike
// together in the United Arab Emirates. It is NOT a registered adventure-tourism
// company, licensed guide service, or commercial operator. Hike leads and
// organisers are volunteers with personal hiking experience; they are NOT
// certified mountain guides, wilderness first responders, or licensed
// professionals. No certification, accreditation, or professional qualification
// is claimed by the group or any of its members.
//
// Drafted with reference to the laws of the United Arab Emirates, including the
// UAE Civil Transactions Law (Federal Law No. 5 of 1985, as amended by Federal
// Decree-Law No. 25 of 2025 effective 1 June 2026), Federal Law No. 15 of 2020
// (Consumer Protection), Federal Decree-Law No. 45 of 2021 (Personal Data
// Protection), Federal Decree-Law No. 34 of 2021 (Cybercrime), applicable
// environmental, heritage and wildlife protection rules, and applicable
// emirate-level rules. This is a community risk acknowledgment and informed
// consent; it is not legal advice and does not create a solicitor–client
// relationship. The community should have it reviewed by a UAE-qualified lawyer
// before relying on it.
//
// Guidance for editors: nothing here may claim a licence, certification, paid
// service or professional relationship the community does not have, and no
// clause may purport to exclude liability that UAE law does not allow to be
// excluded. Keep the "to the extent permitted by UAE law" qualifiers.

export const DISCLAIMER_TITLE = 'Participant undertaking, assumption of risk & liability disclaimer'

/** The one thing to bump when any wording below changes. Members' records keep the
 *  version they ticked, so what they accepted stays identifiable after an edit. */
export const DISCLAIMER_VERSION = '1.0'

/** Shown on the page itself, so self-drafted terms are never mistaken for
 *  lawyer-reviewed ones. */
export const DISCLAIMER_REVIEW_NOTE =
  'Written by the community, not a lawyer. It is awaiting review by a UAE-qualified lawyer, so read it as a good-faith statement of how we hike together — not settled legal terms.'

export const DISCLAIMER_SECTIONS: { heading: string; body: string }[] = [
  {
    heading: '1. Nature of ADVENTUR NEXT',
    body: 'ADVENTUR NEXT is an informal, unregistered community of individuals who hike and meet together in the United Arab Emirates. It is not a registered adventure-tourism company, licensed guide service, tour operator, transport provider, or commercial operator. Hike leads, organisers, administrators, moderators and event hosts are volunteers with personal experience; they are not certified mountain guides, wilderness first responders, or licensed professionals, and no certification, accreditation, or professional qualification is claimed. Activities are organised in good faith for the enjoyment of the community and are provided free of charge.',
  },
  {
    heading: '2. Membership, guests and authority',
    body: 'Membership of the community is a privilege granted at the community’s discretion and may be suspended or withdrawn at any time. A member who brings a guest, family member or minor is responsible for that person: for ensuring they have read and accepted this undertaking, for their conduct, and for their safety. No member, volunteer or hike lead has authority to bind ADVENTUR NEXT, to enter into any contract, to accept payment, or to make any representation on its behalf beyond what is published by the community itself.',
  },
  {
    heading: '3. Inherent risks of hiking and outdoor activity',
    body: 'Hiking and outdoor activity involve inherent risks that cannot be eliminated even with care. These include, without limitation: falls, trips and slips on uneven, loose or exposed ground; rockfall and scree; heat exhaustion, heatstroke, dehydration and hyponatraemia; cold exposure and hypothermia at altitude or at night; flash floods in wadis and sudden weather changes including fog, wind and sandstorms; wildlife, snakes, scorpions, insects and vegetation; navigation errors and becoming lost; equipment failure; medical emergencies including cardiac events, asthma, allergic reactions and injuries; remote locations with limited or no mobile coverage and delayed emergency response; and risks arising from the conduct of other participants. The Participant voluntarily assumes all of these inherent risks.',
  },
  {
    heading: '4. Additional risks of camping, water, scrambling and off-road activity',
    body: 'Where an activity includes camping, overnight stays, wadi walking, swimming or water crossings, scrambling, bouldering, via ferrata, abseiling, desert driving, dune driving or travel in a private vehicle, further risks apply. These include drowning, flash flooding, cold at night, fire, burns, gas and fuel hazards, bites and stings, sand collapse, vehicle rollover, collision, being stranded or stuck, tyre and mechanical failure, and injury while boarding, alighting or loading equipment. Water depth, currents, rock stability and sand conditions are not surveyed or marked, and no lifeguard, marshal or recovery service is provided. Participants must be able to swim unaided for any water activity, must not enter water alone, and enter water, scramble or drive off-road entirely at their own risk.',
  },
  {
    heading: '5. No warranty of safety',
    body: 'ADVENTUR NEXT, its founders, organisers, hike leads, volunteers, members, administrators and any person connected to the group (collectively "the Group") make no representation or warranty that any activity is safe, suitable for any particular person, or free from risk. Routes, pace, timing and conditions are planned in good faith but may change without notice, and a planned route may be altered, shortened or abandoned. The Group does not guarantee rescue, medical care, evacuation, transport, water, food or shelter, and does not undertake to provide professional supervision, instruction or training.',
  },
  {
    heading: '6. Voluntary participation, fitness and health disclosure',
    body: 'Participation is entirely voluntary. The Participant confirms that they are physically and mentally fit to undertake the activity, have disclosed all relevant medical conditions, allergies and medications, and will carry any personal medication required. The Participant must not attend while ill, injured, intoxicated, sleep-deprived or taking medication that impairs judgement or physical performance, and must tell the hike lead about any condition that could affect them or others during the activity. The Participant is responsible for assessing their own ability and for turning back if they are unable to continue safely. The Group may decline or terminate a person’s participation at any time for safety, fitness or conduct reasons.',
  },
  {
    heading: '7. Personal preparation, equipment and supplies',
    body: 'Each Participant is responsible for their own preparation and equipment, including suitable footwear and clothing, sun and cold protection, sufficient water, food, headtorch, navigation aids, charged phone and power bank, first-aid supplies and any personal medication. The Group does not inspect, provide, maintain or certify equipment, and does not guarantee that water, food or supplies can be shared or replenished. Borrowed or shared equipment is used entirely at the Participant’s own risk and remains the responsibility of its owner.',
  },
  {
    heading: '8. Assumption of risk',
    body: 'The Participant voluntarily assumes all risks associated with the activity and with attendance at any community event, including risks that are not specifically listed in this document, whether known or unknown, foreseeable or unforeseeable, and including risks arising from the acts, omissions or negligence of other participants.',
  },
  {
    heading: '9. Release and limitation of liability (to the extent permitted by UAE law)',
    body: 'To the maximum extent permitted by the laws of the United Arab Emirates, the Participant, on behalf of themselves, their guests, heirs and any minors in their care, releases and holds harmless the Group — including every volunteer hike lead, organiser, administrator, moderator, photographer and member — from any claim, demand, loss, damage, injury or death arising out of or in connection with the activity or event, including claims arising from or contributed to by the Group’s negligence, insofar as such a release is enforceable. Nothing in this document is intended to exclude or limit liability that cannot be excluded or limited under UAE law, including liability for fraud or gross negligence as provided under Article 383 of the UAE Civil Transactions Law and any successor legislation, and any liability that may not be waived under Article 296 of that Law. The Participant acknowledges that under UAE law a condition purporting to exempt a person from liability for a harmful act may be void, and that this document is therefore an acknowledgment of risk and informed consent rather than an absolute release.',
  },
  {
    heading: '10. Indemnity',
    body: 'The Participant agrees to indemnify and hold harmless the Group, to the extent permitted by UAE law, against any loss, cost, claim, fine, damage or expense (including reasonable legal fees) arising from the Participant’s own acts or omissions, their guests or minors in their care, their breach of this undertaking, their failure to follow instructions, or their breach of any law, permit condition, protected-area rule or third-party property right.',
  },
  {
    heading: '11. Minors',
    body: 'No person under 18 may participate without a parent or legal guardian who (a) accepts this undertaking on the minor’s behalf, (b) accompanies the minor on the activity, and (c) accepts full responsibility for the minor’s safety and conduct. The Group does not accept unaccompanied minors. The Participant acknowledges that a parental signature may not fully release claims on behalf of a minor under UAE law, and that the Group relies on the guardian’s supervision. Age limits published for a specific event must be respected.',
  },
  {
    heading: '12. Emergency medical treatment',
    body: 'In an emergency the Group may arrange or request medical assistance, rescue or evacuation at the Participant’s cost. The Participant authorises the Group to seek emergency medical care on their behalf where they are unable to consent, and accepts responsibility for all associated costs, including ambulance, helicopter, hospital and repatriation costs. UAE emergency numbers: 998 (ambulance), 999 (police), 995 (search and rescue).',
  },
  {
    heading: '13. Insurance',
    body: 'The Group does not provide insurance of any kind. The Participant is strongly advised to hold valid personal accident, medical, evacuation and, where available, search-and-rescue or repatriation insurance covering hiking and any other activity they join in the UAE, and to carry their insurance details on every hike. A vehicle used to reach or support an activity must be insured for that use by its owner, and passengers travel in it at their own risk.',
  },
  {
    heading: '14. Transport, lifts and carpooling',
    body: 'Transport to and from activities is arranged privately between participants. The Group does not provide transport, does not operate a transport or tour service, does not hold or claim any transport licence, and does not vet drivers or vehicles. A lift is a private favour between individuals: the driver is responsible for their own vehicle, licence, insurance and road-worthiness, and every passenger accepts the risks of travelling in another person’s vehicle, including the risk of collision, breakdown, delay or being left behind. Seat belts must be worn. The Group is not liable for missed departures, late arrivals, route changes, parking fines, tolls, fuel costs or any loss arising from shared travel. Any contribution towards fuel or costs is a private arrangement between those travelling and is not a fare or a commercial service.',
  },
  {
    heading: '15. Social events, gatherings and third-party venues',
    body: 'The community also arranges and announces social events such as dinners, barbecues, camps, city walks, talks and meet-ups. These carry their own risks, including travel to and from a venue, food poisoning or allergic reactions, slips, burns, crowding, and the conduct of other attendees or members of the public. Where an event is held at a venue, cafe, campsite, farm, park or other third-party premises, the venue’s own rules, closing times, consumption rules and liability terms apply, and the Participant must comply with them. The Group does not control third-party premises or their staff and is not responsible for them.',
  },
  {
    heading: '16. Third-party operators, guides and bookings',
    body: 'Where a participant books or pays a third party — a licensed guide, adventure operator, campsite, equipment rental, transport company, restaurant or venue — that arrangement is solely between the participant and that third party. The Group is not a party to it, does not act as agent, does not receive commission, and does not warrant the third party’s licensing, insurance, safety standards or performance. Mentioning or linking a provider is not an endorsement. Complaints, refunds and claims in relation to such bookings must be pursued against that provider.',
  },
  {
    heading: '17. Alcohol, substances and behaviour',
    body: 'The Participant must not consume alcohol or any intoxicating or unlawful substance before or during a hiking or outdoor activity, must never drive under the influence, and must respect any event that is alcohol-free. Possession, use or supply of illegal drugs is prohibited in all circumstances. Alcohol is only permitted at a social event where it is lawful, appropriate to the venue and the audience, and not prohibited by the organisers. Drunk, aggressive, harassing, discriminatory or reckless behaviour is grounds for immediate removal and for suspension from the community, and may be reported to the authorities where the law requires or permits it.',
  },
  {
    heading: '18. Food, water and shared supplies',
    body: 'Food and drink at social events may be prepared by members or volunteers in home or outdoor kitchens and is not inspected by any authority. The Participant is responsible for their own allergies, intolerances and dietary requirements, must ask what is in shared food, and consumes anything provided by others at their own risk. Water sources in the outdoors are not tested; untreated water must not be assumed to be safe to drink.',
  },
  {
    heading: '19. Conduct, instructions and group decisions',
    body: 'The Participant must follow the reasonable instructions of hike leads and organisers, stay with the group or the agreed group, avoid unnecessary risks, keep the group informed if they leave, and not endanger others. Decisions about route, pace, timing, turning back, splitting the group or cancelling are made by the hike lead in good faith and are final for that activity. The Participant remains responsible for their own decisions and may leave or turn back at any time, but does so alone at their own risk and should tell the lead first. The Group may remove a participant from an activity or from the community for safety or conduct reasons without further obligation.',
  },
  {
    heading: '20. Environment, wildlife and heritage',
    body: 'The Participant must respect the UAE’s natural environment and cultural heritage: take all litter out, leave rocks, plants, shells, fossils and archaeological objects undisturbed, light fires only where permitted and never in protected areas, avoid disturbing or feeding wildlife, keep to marked tracks and permitted areas, and comply with applicable federal and emirate environmental, wildlife, desert-reserve and heritage rules. Graffiti, vandalism, damage to signs or trails, and driving off designated tracks in protected areas are prohibited.',
  },
  {
    heading: '21. Compliance with laws, permits and protected areas',
    body: 'The Participant must comply with all applicable UAE federal and emirate laws and with local rules, including any permit, notification, group-size, camping, access or route requirements imposed by authorities or land managers (for example Ras Al Khaimah Tourism Development Authority group-notification rules, Fujairah Adventures permit terms, Dubai Municipality trail rules and protected-area rules such as the Dubai Desert Conservation Reserve). The Group will make reasonable efforts to comply, but the Participant is responsible for their own compliance and for verifying route-specific requirements. For activities outside the UAE, the Participant is responsible for their passport, visas, entry requirements, local laws, permits and insurance, and must not join an activity they are not lawfully entitled to enter.',
  },
  {
    heading: '22. Photography, filming, drones and social media',
    body: 'The Participant consents to being photographed or filmed during activities and to the use of such media for non-commercial community purposes (website, social media, community materials), unless they notify the organisers in writing before the activity that they do not consent. To protect privacy, children’s images will not be identified by full name or personal details without prior written consent from a parent or guardian. Participants must respect others when filming or photographing: no close-ups of strangers, no images of people in private or restricted settings, no photography of police, military, government or critical infrastructure sites, and no image that would expose another person to ridicule or harm. Drones may only be flown by a person holding the permits and approvals required in the UAE, and never on a community activity without the organisers’ prior agreement. The Participant is responsible for their own posts, comments and messages, and must comply with UAE law on online conduct, including Federal Decree-Law No. 34 of 2021 on combatting rumours and cybercrimes; defamatory, harassing or privacy-infringing posts about members are prohibited.',
  },
  {
    heading: '23. Use of media by third parties',
    body: 'No individual or organisation unaffiliated with ADVENTUR NEXT may use, reproduce, alter or distribute any photographs, videos or other media content from our events without prior written permission from an authorised representative of ADVENTUR NEXT. The name, logo, branding and event names of the community may not be used to promote goods, services, events or causes, or in any way that suggests sponsorship, partnership or endorsement, without that permission.',
  },
  {
    heading: '24. Personal data and privacy',
    body: 'The Participant consents to the collection, storage and use of their personal data (name, contact details, emergency contacts, medical information and photographs) for the purposes of organising hikes and events, emergency response and community communication, in accordance with UAE Federal Decree-Law No. 45 of 2021 (Personal Data Protection Law) and any applicable emirate rules. Data is used only for these purposes, kept secure and not sold. Participants must not copy, harvest or reuse other members’ contact details, medical information, location or photographs for any other purpose, including marketing. The Participant may request access, correction or deletion of their data.',
  },
  {
    heading: '25. Cost sharing, payments and refunds',
    body: 'Community activities are free. Where an activity involves shared costs such as campsite fees, permits, equipment hire or transport contributions, these are cost-sharing arrangements between participants and are not a price, fee or subscription for a service, and do not create a consumer or commercial relationship with the Group. The Group does not hold funds on behalf of participants and is not responsible for money paid directly to a third party or to another member. Unless an organiser states otherwise in writing for a specific event, contributions are non-refundable, and no refund, credit or compensation is owed for cancellation, no-show, weather, illness, injury, late arrival or early departure.',
  },
  {
    heading: '26. Incidents, reporting and cooperation',
    body: 'The Participant must report any injury, near-miss, accident, lost person, vehicle incident or damage to property to the hike lead as soon as it is safe to do so, and must cooperate honestly with any subsequent inquiry, insurance claim or official investigation. The Participant must not make statements to insurers, authorities, media or on social media on behalf of ADVENTUR NEXT, and must not admit liability on the community’s behalf. Where an incident involves a third party, emergency services or a report to the police, the Participant is responsible for their own statement and for complying with UAE law, including any duty to report.',
  },
  {
    heading: '27. No professional or advisory relationship',
    body: 'Nothing in the community’s activities, messages, route notes, gear lists, first-aid advice, weather comments or training suggestions constitutes medical, legal, financial, safety-engineering or other professional advice, and the Participant must not rely on it as such. No doctor–patient, guide–client, trainer–trainee, fiduciary or agency relationship is created between the Group and any Participant. Where the Participant needs medical clearance, a permit, legal advice or a licensed guide, they must obtain it themselves from a qualified professional.',
  },
  {
    heading: '28. Membership suspension and removal',
    body: 'The community may refuse, suspend or end a person’s membership or participation, with or without notice, where it reasonably considers this necessary for the safety, lawful operation, reputation or harmony of the community — including for breach of this undertaking, repeated no-shows, harassment, discrimination, unsafe conduct, misuse of members’ data or media, or behaviour that brings the community into disrepute. Removal does not affect any right or obligation that has already accrued, including the release, indemnity and data clauses of this undertaking.',
  },
  {
    heading: '29. Governing law and jurisdiction',
    body: 'This undertaking is governed by the laws of the United Arab Emirates. Any dispute shall be subject to the exclusive jurisdiction of the UAE courts (or the courts of the emirate in which the activity took place), without prejudice to any mandatory consumer or data-protection forum that cannot lawfully be excluded.',
  },
  {
    heading: '30. Changes, severability and entire undertaking',
    body: 'The community may update this undertaking as its activities, the law or its risk practices change; the version in force at the time of an activity applies to that activity, and continued participation after an update is acceptance of it. If any clause is held invalid or unenforceable under UAE law, it shall be read down to the minimum extent necessary and the remaining clauses continue in full force and effect. This undertaking, together with the community’s published rules for a specific event, is the entire agreement on risk between the Participant and the Group and replaces any earlier understanding on the same subject.',
  },
  {
    heading: '31. Acknowledgment',
    body: 'The Participant confirms that they have read and understood this undertaking, that they had the opportunity to ask questions and to take independent legal advice, and that they accept it voluntarily and without duress. The Participant confirms that they are at least 18 years old, or that a parent or legal guardian has accepted it on their behalf and will accompany them. The Participant understands that by accepting it they give up certain legal rights, including the right to sue for some kinds of loss, to the extent UAE law allows, and that they are assuming the risks of the activity themselves.',
  },
]
