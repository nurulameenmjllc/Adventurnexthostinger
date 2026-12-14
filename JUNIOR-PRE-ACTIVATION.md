# Junior Hiker — pre-activation checklist

Do these steps in order before the first real Junior Hiker registers.
Do not switch the system on for real members until every box is ticked.

## 1. UAE legal review of the consent wording

- [ ] Send the full consent text to a UAE-qualified lawyer: title
  "ADVENTUR NEXT – JUNIOR HIKER PARENTAL/GUARDIAN CONSENT, PARTICIPATION &
  SAFETY ACKNOWLEDGEMENT", sections A–F, and the confirmation statement.
- [ ] Also send the hike-specific alternative consent (title
  "ADVENTUR NEXT – JUNIOR HIKER ALTERNATIVE SUPERVISION CONSENT", sections
  A–E, version from `JUNIOR_ALTERNATIVE_CONSENT_VERSION`): mandatory
  accompaniment rule, supervisor duties, specific-consent-only effect, and
  the no-complete-exemption wording. The general consent is now version
  `1.1` and already covers mandatory accompaniment, withdrawal of
  alternative consents, and record-keeping.
- [ ] Ask the lawyer to check, in particular: the liability wording in
  section E (it must not read as protection against negligence), parental
  authority and electronic signature rules in the UAE, child-protection and
  safeguarding duties, and medical-consent authority in section D.
- [ ] Apply every wording change the lawyer requires.
- [ ] Remove or shorten the warning note on the approval page
  ("Written by the community, not a lawyer…") once the review is done and
  recorded. That note is `JUNIOR_CONSENT_REVIEW_NOTE` in
  `src/shared/junior.ts`.

## 2. Bump the document version

- [ ] Change `JUNIOR_CONSENT_VERSION` in `src/shared/junior.ts` from its
  current value `'1.1'` to the next version (for example `'1.2'` for a small
  change, `'2.0'` for a full rewrite). Do the same for
  `JUNIOR_ALTERNATIVE_CONSENT_VERSION` if its wording changes.
- [ ] Do this before real consents exist, or get fresh consent from every
  junior who signed an older version. Each signed consent stores the
  version it was signed under, so old and new consents stay provable.
- [ ] Run `npm test` and `npm run typecheck`. Both must pass.
- [ ] Rebuild with `npm run build` and `npm run build:server`.

## 3. Email configuration

- [ ] In Sites → Secrets, set `RESEND_API_KEY`.
- [ ] Set `EMAIL_FROM` styles used value with a verified sending domain.
  Until the domain is verified, mail goes out from the test sender
  `onboarding@resend.dev`, which only reaches the account owner's address.
- [ ] Set `APP_ORIGIN` to the live site address. Approval links are built
  from it.
- [ ] Send one test: register a test junior with a real guardian email and
  confirm the approval link arrives, opens, and signs correctly.
- [ ] Note: without these settings the approval email is not sent. The
  junior stays "Pending Parent Approval" and only the in-app note and the
  audit record show the invitation was made.

## 4. Backup check

- [ ] Take a full backup from the admin backups area.
- [ ] Confirm the backup file contains the tables `junior_consents` and
  `junior_approval_tokens` (both are in the backup list,
  `BACKUP_TABLES` in `src/worker/backup.ts`).
- [ ] Download one signed-consent PDF from Admin → Junior Hiker Management
  and confirm it opens. The signed PDFs live in file storage under
  `junior-consents/…`; a backup of the database alone does not carry them.
- [ ] Restore the backup into the local test copy once, and confirm the
  junior list and a consent PDF still work there.

## 5. Final go / no-go

- [ ] Consent wording (general v1.1 and alternative) reviewed for UAE law and version bumped (step 2).
- [ ] Mandatory parent/guardian accompaniment verified end to end: junior alone blocked, with parent allowed, approved alternative allowed for that hike only, parent leaving cancels the junior.
- [ ] Test approval link sent and signed end to end on the live site with
  a test junior, then the test junior removed or suspended.
- [ ] Backup taken and checked (step 4).
- [ ] Master admin confirms guardian contact fields are hidden from
  non-master admins in the Junior Hiker Management list.
