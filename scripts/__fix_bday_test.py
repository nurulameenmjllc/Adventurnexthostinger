import pathlib

path = "src/worker/routes/rambler.test.ts"
p = pathlib.Path(path)
t = p.read_text()

old = """    const nowDate = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const b18 = new Date(nowDate.getFullYear() - 18, nowDate.getMonth(), nowDate.getDate())
    const dobToday18 = fmt(b18)
    // The day before the 18th birthday: one day short of 18.
    const b18m1 = new Date(b18.getTime() - 86400000)
    const dobDayBefore18 = fmt(b18m1)"""
new = """    const nowDate = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    // The public SQL uses date('now') (UTC). Anchor the birthday to that date,
    // so the list test is exact in every time zone.
    const utc = new Date()
    const b18utc = new Date(Date.UTC(utc.getUTCFullYear() - 18, utc.getUTCMonth(), utc.getUTCDate()))
    const dobToday18 = fmt(new Date(b18utc.getUTCFullYear(), b18utc.getUTCMonth(), b18utc.getUTCDate()))
    // The day before the local 18th birthday: still under 18 by the badge rule.
    const b18 = new Date(nowDate.getFullYear() - 18, nowDate.getMonth(), nowDate.getDate())
    const dobDayBefore18 = fmt(new Date(b18.getTime() - 86400000))"""
assert old in t
p.write_text(t.replace(old, new, 1))
print("bday test anchored to UTC date")
print("daybefore DOB in UTC era will also be <18 by SQL when its +18y date is before UTC today: dobDayBefore18 + 18y = local today - 1 day, which is <= UTC today except in the early-hours gap.")
