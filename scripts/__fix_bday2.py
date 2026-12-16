import pathlib

path = "src/worker/routes/rambler.test.ts"
p = pathlib.Path(path)
t = p.read_text()
start = t.index("    const nowDate = new Date()")
end = t.index("    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('bday18'")
new_block = """    // The badge rule uses the local date; the public SQL uses date('now')
    // (UTC). Near midnight the two can differ by a day, so anchor the pair
    // to both: the birthday adult is 18 by the earlier date, and the day-
    // before junior is under 18 by the later date. When the dates agree
    // this is just today and tomorrow, 18 years ago.
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const localToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    const utcToday = now.toISOString().slice(0, 10)
    const [early, late] = localToday <= utcToday ? [localToday, utcToday] : [utcToday, localToday]
    const minus18y = (iso: string, plusDays: number) => {
      const [y, m, d] = iso.split('-').map(Number)
      const target = Date.UTC(y - 18, m - 1, d) + plusDays * 86400000
      const dt = new Date(target)
      // Feb 29 into a non-leap year rolls to Mar 1; use Feb 28 so SQL
      // (date('+18 years')) and the local age maths agree.
      if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0)
      return dt.toISOString().slice(0, 10)
    }
    const dobToday18 = minus18y(early, 0)
    // One day short of 18: birthday is tomorrow, so the date of birth is
    // one day after the birthday date above.
    const dobDayBefore18 = minus18y(late, 1)
"""
p.write_text(t[:start] + new_block + t[end:])
print("bday dates fixed")
