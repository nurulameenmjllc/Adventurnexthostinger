import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { MANIFEST_SQL } from './routes/trips'

/** A trip with every RSVP state, so the manifest can only pick the people going. */
function trip() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trips (id TEXT PRIMARY KEY, organizer_sub TEXT);
    CREATE TABLE rsvps (trip_id TEXT, hiker_sub TEXT, status TEXT NOT NULL DEFAULT 'accepted');
    CREATE TABLE hikers (
      sub TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, mobile_number TEXT, whatsapp_number TEXT, emergency_name TEXT, emergency_phone TEXT,
      emergency_relation TEXT, blood_type TEXT, medical_notes TEXT, gender TEXT, gear TEXT
    );
  `)
  db.exec(`
    INSERT INTO trips (id, organizer_sub) VALUES ('t1', 'leader');
    INSERT INTO hikers (sub, name, phone, mobile_number, whatsapp_number, emergency_name, emergency_phone, emergency_relation, blood_type, medical_notes, gear) VALUES
      ('z', 'Zara Khan', '+971500000001', '+971500000011', '+971500000021', 'Omar', '+971500000002', 'Brother', 'O+', 'Asthma, carries inhaler', '[]'),
      ('a', 'Aisha Noor', '+971500000003', NULL, NULL, NULL, NULL, NULL, NULL, 'None', '["poles-2"]'),
      ('m', 'Mona Said', '+971500000004', '+971500000014', '+971500000024', 'Sami', '+971500000005', NULL, 'A+', 'None', '["boots", "headlamp"]'),
      ('n', 'Not Coming', '+971500000006', NULL, NULL, 'X', '+971500000007', NULL, NULL, NULL, NULL);
    INSERT INTO rsvps (trip_id, hiker_sub, status) VALUES
      ('t1', 'z', 'accepted'),
      ('t1', 'a', 'checked_in'),
      ('t1', 'm', 'accepted'),
      ('t1', 'n', 'no_show');
  `)
  return db
}

describe('leader manifest', () => {
  it('lists only the people going, alphabetically, with what registration collected', () => {
    const rows = trip().prepare(MANIFEST_SQL).all('t1') as Record<string, unknown>[]
    expect(rows.map((row) => row.name)).toEqual(['Aisha Noor', 'Mona Said', 'Zara Khan'])
    expect(rows[2]).toMatchObject({
      phone: '+971500000001',
      mobile_number: '+971500000011',
      whatsapp_number: '+971500000021',
      emergency_name: 'Omar',
      emergency_phone: '+971500000002',
      emergency_relation: 'Brother',
      blood_type: 'O+',
      medical_notes: 'Asthma, carries inhaler',
      status: 'accepted',
    })
  })

  it('keeps a member whose emergency details are still blank, so the gap is visible', () => {
    const rows = trip().prepare(MANIFEST_SQL).all('t1') as Record<string, unknown>[]
    const aisha = rows.find((row) => row.name === 'Aisha Noor')
    expect(aisha).toMatchObject({ emergency_name: null, blood_type: null, status: 'checked_in' })
  })

  it('never lists a no-show', () => {
    const names = (trip().prepare(MANIFEST_SQL).all('t1') as { name: string }[]).map((row) => row.name)
    expect(names).not.toContain('Not Coming')
  })
})
