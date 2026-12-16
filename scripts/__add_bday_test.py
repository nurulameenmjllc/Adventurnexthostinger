import pathlib

path = "src/worker/routes/rambler.test.ts"
old = "  it('authorised organiser-admin can manage after being linked as organiser', async () => {"
new = """  it('a finisher whose 18th birthday is today earns the badge by rule and by manual award, and shows publicly', async () => {
    await createEdition(2027, true)
    const at = Date.now()
    // 18th birthday is today. Local date maths matches ageYearsAt / SQL date('+18 years').
    const nowDate = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const b18 = new Date(nowDate.getFullYear() - 18, nowDate.getMonth(), nowDate.getDate())
    const dobToday18 = fmt(b18)
    // The day before the 18th birthday: one day short of 18.
    const b18m1 = new Date(b18.getTime() - 86400000)
    const dobDayBefore18 = fmt(b18m1)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('bday18', 'Birthday Adult', 140, 'bday18@example.com', 1, ?, 'approved', ?, ?)`, dobToday18, at - 900 * DAY_MS, at)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('daybefore18', 'Day Before', 140, 'daybefore18@example.com', 1, ?, 'approved', ?, ?)`, dobDayBefore18, at - 900 * DAY_MS, at)
    expect((await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'bday18', completedOn: '2027-01-24' }), 'master@example.com')).status).toBe(201)
    expect((await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'daybefore18', completedOn: '2027-01-24' }), 'master@example.com')).status).toBe(201)

    type Own = { stats: { ramblerCompletions: number }; ramblerCompletions: { year: number }[]; badges: { key: string; earnedOn: string | null }[]; collection: { key: string; earnedOn: string | null }[] }
    const adult = await (await req('bday18', '/api/passport')).json() as Own
    // Birthday today: 18 or older, so the badge is earned by rule on the finish date.
    expect(adult.stats.ramblerCompletions).toBe(1)
    expect(adult.badges.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
    expect(adult.collection.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
    const stored = db.prepare(`SELECT COUNT(*) AS c FROM passport_achievements WHERE hiker_sub = 'bday18' AND key = 'rambler-finisher'`).get() as { c: number }
    expect(Number(stored.c)).toBe(1)
    // Manual award on the birthday works too.
    expect((await req('master', '/api/passport/admin/badges/rambler-finisher/award', json({ sub: 'bday18', reason: 'Test', award: true }), 'master@example.com')).status).toBe(200)
    // And the finish shows publicly.
    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: { sub: string }[]; editions: { year: number; finisherCount: number }[] }
    expect(landing.hallOfFame.find((f) => f.sub === 'bday18')).toBeDefined()
    expect(landing.hallOfFame.find((f) => f.sub === 'daybefore18')).toBeUndefined()
    expect(landing.editions.find((e) => e.year === 2027)?.finisherCount).toBe(1)
    const on = await req('bday18', '/api/passport/share', json({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }))
    expect(on.status).toBe(200)
    const token = ((await on.json()) as { token: string }).token
    const shared = await (await req('bilal', `/api/passport/public/${token}`)).json() as { passport: { stats: { ramblerCompletions: number }; ramblerEditions: unknown[]; badges: { key: string }[] } }
    expect(shared.passport.stats.ramblerCompletions).toBe(1)
    expect(shared.passport.ramblerEditions).toHaveLength(1)
    expect(shared.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeDefined()

    // Day before the 18th birthday: still a junior. Finish kept, badge blocked.
    const junior = await (await req('daybefore18', '/api/passport')).json() as Own
    expect(junior.stats.ramblerCompletions).toBe(1)
    expect(junior.ramblerCompletions).toHaveLength(1)
    expect(junior.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    expect(junior.collection.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    const storedJ = db.prepare(`SELECT COUNT(*) AS c FROM passport_achievements WHERE hiker_sub = 'daybefore18' AND key LIKE 'rambler-%'`).get() as { c: number }
    expect(Number(storedJ.c)).toBe(0)
    expect((await req('master', '/api/passport/admin/badges/rambler-finisher/award', json({ sub: 'daybefore18', reason: 'Test', award: true }), 'master@example.com')).status).toBe(400)
    const onJ = await req('daybefore18', '/api/passport/share', json({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }))
    expect(onJ.status).toBe(200)
    const tokenJ = ((await onJ.json()) as { token: string }).token
    const sharedJ = await (await req('bilal', `/api/passport/public/${tokenJ}`)).json() as { passport: { stats: { ramblerCompletions: number }; ramblerEditions: unknown[]; badges: { key: string }[] } }
    expect(sharedJ.passport.stats.ramblerCompletions).toBe(0)
    expect(sharedJ.passport.ramblerEditions).toEqual([])
    expect(sharedJ.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
  })

""" + old
p = pathlib.Path(path)
t = p.read_text()
assert old in t and "bday18" not in t
p.write_text(t.replace(old, new, 1))
print("added boundary test")
