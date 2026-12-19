import { Award, CalendarDays, Compass, Download, Footprints, Leaf, MapPin, Mountain, Timer, TrendingUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'

import { Avatar, Button, Card, Skeleton, useToast } from '../components/ui'
import { fetchSharedPassport, type PassportSharedView } from '../lib/api'

const TAGLINE = 'LIVE • LOVE • HIKE'

const DATE = (value: string | number | null) => {
  if (value === null || value === '') return '—'
  const date = typeof value === 'number' ? new Date(value) : new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

/** Draws the same passport cover as a PNG the visitor can save or send. */
async function drawPassportImage(passport: PassportSharedView): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const W = 1200
  const H = 630
  const BADGE_ROW_H = 64
  const badgeRows = Math.max(0, Math.ceil(passport.badges.length / 5))
  canvas.width = W
  canvas.height = H + badgeRows * BADGE_ROW_H
  const ctx = canvas.getContext('2d')!

  const grad = ctx.createLinearGradient(0, 0, W, canvas.height)
  grad.addColorStop(0, '#1b4a35')
  grad.addColorStop(0.55, '#0f2a1e')
  grad.addColorStop(1, '#081a13')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, W, canvas.height)
  ctx.strokeStyle = 'rgba(217,198,141,0.55)'
  ctx.lineWidth = 5
  ctx.strokeRect(28, 28, W - 56, canvas.height - 56)

  ctx.textAlign = 'center'
  ctx.fillStyle = '#c9b273'
  ctx.font = '600 30px Georgia, serif'
  ctx.fillText('ADVENTUR NEXT', W / 2, 92)
  ctx.font = '600 21px sans-serif'
  ctx.fillStyle = '#a8bdb0'
  ctx.fillText(TAGLINE, W / 2, 124)

  // Member photo or initials, in a gold ring like the passport cover.
  const cx = W / 2
  const cy = 250
  const r = 78
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = '#0a1d15'
  ctx.fill()
  ctx.strokeStyle = '#c9b273'
  ctx.lineWidth = 4
  ctx.stroke()
  let drewPhoto = false
  if (passport.picture) {
    try {
      const img = await loadImage(passport.picture)
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, r - 5, 0, Math.PI * 2)
      ctx.clip()
      const scale = Math.max(((r - 5) * 2) / img.width, ((r - 5) * 2) / img.height)
      const dw = img.width * scale
      const dh = img.height * scale
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh)
      ctx.restore()
      drewPhoto = true
    } catch { /* initials stay */ }
  }
  if (!drewPhoto) {
    const initials = passport.name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?'
    ctx.fillStyle = '#f6f1e4'
    ctx.font = '600 52px Georgia, serif'
    ctx.fillText(initials, cx, cy + 19)
  }

  ctx.fillStyle = '#f6f1e4'
  ctx.font = '600 54px Georgia, serif'
  ctx.fillText(passport.name, cx, 392, 1000)
  ctx.font = '400 27px sans-serif'
  ctx.fillStyle = '#c9b273'
  ctx.fillText(
    `${passport.stats.hikes} completed hikes · ${passport.stats.distanceKm === null ? 'distance not recorded' : `${passport.stats.distanceKm} km`} · ${passport.stats.elevationM === null ? 'elevation not recorded' : `${passport.stats.elevationM} m climbed`}`,
    cx, 440, 1040,
  )

  let y = 500
  if (passport.badges.length) {
    ctx.font = '600 27px sans-serif'
    ctx.fillStyle = '#f6f1e4'
    passport.badges.forEach((badge, i) => {
      const col = i % 5
      const row = Math.floor(i / 5)
      const x = 160 + col * 220
      const by = y + row * BADGE_ROW_H
      ctx.strokeStyle = 'rgba(217,198,141,0.7)'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(x, by, 22, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = 'rgba(201,178,115,0.25)'
      ctx.fill()
      ctx.fillStyle = '#f6f1e4'
      ctx.font = '600 19px sans-serif'
      ctx.fillText(badge.label, x, by + 50, 200)
      ctx.font = '600 27px sans-serif'
    })
    y += badgeRows * BADGE_ROW_H - BADGE_ROW_H + 78
  }
  ctx.font = '600 22px sans-serif'
  ctx.fillStyle = '#78907f'
  ctx.fillText(`ADVENTUR NEXT · ${TAGLINE}`, W / 2, y + 22)

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create the image.'))), 'image/png'),
  )
}

export function PublicPassport() {
  const params = useParams()
  // The page sits outside the router's route table (see Gate), so the token
  // is read from the address itself.
  const token = decodeURIComponent(
    location.pathname.startsWith('/passport/shared/')
      ? location.pathname.slice('/passport/shared/'.length).split('/')[0]
      : (params['*'] ?? params.token ?? ''),
  )
  const toast = useToast()
  const [passport, setPassport] = useState<PassportSharedView | null>(null)
  const [failed, setFailed] = useState(false)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    let alive = true
    setFailed(false)
    setPassport(null)
    fetchSharedPassport(token)
      .then((data) => { if (alive) setPassport(data) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [token])

  const downloadImage = async () => {
    if (!passport) return
    setDownloading(true)
    try {
      const blob = await drawPassportImage(passport)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `adventur-next-passport-${passport.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'member'}.png`
      a.click()
      URL.revokeObjectURL(url)
      toast('Passport image downloaded.')
    } catch {
      toast('Your browser did not allow the download.')
    } finally {
      setDownloading(false)
    }
  }

  if (!passport && !failed) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (failed || !passport) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        <div className="rounded-[22px] border border-[#1d3a2c] bg-[linear-gradient(150deg,#12372a,#0b2118_60%,#081a13)] p-8 text-center text-[#f6f1e4]">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.32em] text-[#c9b273]">ADVENTUR NEXT</p>
          <h1 className="mt-2 font-serif text-3xl">This passport link is not active</h1>
          <p className="mx-auto mt-3 max-w-md text-[14px] leading-relaxed text-[#a8bdb0]">
            The member may have switched sharing off, or this link is no longer valid. Ask them for a new link if you would like to see their passport.
          </p>
          <p className="mt-5 text-[10.5px] font-semibold uppercase tracking-[0.3em] text-[#78907f]">{TAGLINE}</p>
        </div>
      </main>
    )
  }

  const { stats, badges, hikes } = passport
  const showDistance = stats.distanceKm !== null
  const showElevation = stats.elevationM !== null
  const statCards = [
    { label: 'Completed hikes', value: String(stats.hikes), icon: <Footprints className="size-4" /> },
    { label: 'Distance walked', value: showDistance ? `${stats.distanceKm} km` : 'Not recorded', icon: <Compass className="size-4" /> },
    { label: 'Elevation climbed', value: showElevation ? `${stats.elevationM} m` : 'Not recorded', icon: <Mountain className="size-4" /> },
    { label: 'Places explored', value: String(stats.places), icon: <MapPin className="size-4" /> },
    { label: 'Distinct trails', value: String(stats.trails), icon: <TrendingUp className="size-4" /> },
    { label: 'Regions', value: String(stats.regions), icon: <Leaf className="size-4" /> },
    ...(stats.ramblerCompletions && stats.ramblerCompletions > 0 ? [{ label: 'RAMBLER completions', value: String(stats.ramblerCompletions), icon: <Award className="size-4" /> }] : []),
    ...(stats.envTotal && stats.envTotal > 0 ? [{ label: 'Environmental contributions', value: String(stats.envTotal), icon: <Leaf className="size-4" /> }] : []),
  ]

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:py-10">
      <section className="relative overflow-hidden rounded-[22px] border border-[#1d3a2c] bg-[radial-gradient(120%_120%_at_10%_-10%,#1b4a35_0%,#0f2a1e_45%,#081a13_100%)] p-5 text-[#f6f1e4] shadow-[0_24px_60px_-32px_rgba(8,26,19,0.9)] sm:p-8" aria-label={`${passport.name} Adventure Passport`}>
        <div className="pointer-events-none absolute -right-10 -top-10 size-56 rounded-full border border-[#d9c68d]/25" />
        <div className="pointer-events-none absolute -right-4 top-10 size-36 rounded-full border border-[#d9c68d]/15" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-[linear-gradient(0deg,rgba(8,26,19,0.9),transparent)]" />
        <div className="relative">
          <p className="text-center text-[10.5px] font-semibold uppercase tracking-[0.32em] text-[#c9b273]">ADVENTUR NEXT</p>
          <p className="mt-1 text-center text-[10.5px] font-semibold uppercase tracking-[0.34em] text-[#a8bdb0]">{TAGLINE}</p>
          <h1 className="mt-3 text-center font-serif text-[28px] leading-tight sm:text-[36px]">Adventure Passport</h1>

          <div className="mt-6 flex flex-col items-center gap-4 text-center">
            <div className="rounded-full border-2 border-[#c9b273]/60 p-0.5">
              <Avatar name={passport.name} hue={140} src={passport.picture} size={96} />
            </div>
            <div>
              <p className="text-[24px] font-semibold leading-tight sm:text-[28px]">{passport.name}</p>
              <p className="mt-1 text-[13px] text-[#a8bdb0]">
                {passport.membershipNumber ? `AN member ${passport.membershipNumber} · ` : ''}Member since {DATE(passport.joinedAt)}
              </p>
            </div>
          </div>

          <dl className="mx-auto mt-6 grid max-w-xl grid-cols-2 gap-2.5 text-[13px] sm:grid-cols-4">
            {[
              ['Completed hikes', String(stats.hikes)],
              ['Distance', showDistance ? `${stats.distanceKm} km` : 'Not recorded'],
              ['Elevation', showElevation ? `${stats.elevationM} m` : 'Not recorded'],
              ['Badges earned', String(badges.length)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-[10px] border border-[#d9c68d]/20 bg-[#0b2118]/60 px-3 py-2 text-center">
                <dt className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#c9b273]">{label}</dt>
                <dd className="mt-0.5 font-medium">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 flex justify-center">
            <Button variant="primary" onClick={() => void downloadImage()} loading={downloading}>
              <Download className="size-4" /> Download passport image
            </Button>
          </div>
        </div>
      </section>

      <section aria-label="Passport statistics">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <TrendingUp className="size-4 text-pine" /> Hike record
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {statCards.map((card) => (
            <div key={card.label} className="rounded-[14px] border border-line bg-surface p-3.5">
              <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">{card.icon} {card.label}</p>
              <p className="mt-1.5 text-[19px] font-semibold leading-tight">{card.value}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[12px] leading-relaxed text-muted">
          Distance, elevation and hike counts come from verified completed hikes. A number the club never recorded shows as “Not recorded”.
        </p>
      </section>

      {passport.ramblerEditions && passport.ramblerEditions.length > 0 && (
        <Card className="p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Mountain className="size-4 text-pine" /> RAMBLER completions
          </h2>
          <ul className="mt-3 space-y-2">
            {passport.ramblerEditions.map((edition) => (
              <li key={`${edition.year}-${edition.completedOn}`} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                <span className="font-medium">{edition.name}</span>
                <span className="text-muted">Verified completion · {DATE(edition.completedOn)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Award className="size-4 text-pine" /> Badges earned
          </h2>
          <p className="text-[12px] text-muted">{badges.length} badge{badges.length === 1 ? '' : 's'}</p>
        </div>
        {badges.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">No badges on this passport yet.</p>
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {badges.map((badge) => (
              <li key={badge.key} className="relative overflow-hidden rounded-[14px] border border-[#d9c68d]/50 bg-[linear-gradient(160deg,#14352a,#0b2118)] p-3 text-[#f6f1e4]">
                <Award className="size-5 text-[#c9b273]" />
                <p className="mt-1.5 text-[12.5px] font-semibold leading-snug">{badge.label}</p>
                <p className="mt-0.5 text-[10.5px] leading-snug text-[#a8bdb0]">{badge.earnedOn ? `Earned ${DATE(badge.earnedOn)}` : ''}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {hikes.length > 0 && (
        <Card className="p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <CalendarDays className="size-4 text-pine" /> Hike history
          </h2>
          <ol className="mt-3 space-y-2.5">
            {hikes.map((hike, index) => (
              <li key={`${hike.date}-${hike.title}-${index}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-line pb-2.5 last:border-0 last:pb-0">
                <span className="text-[13.5px] font-medium">{hike.title}</span>
                <span className="flex items-center gap-1 text-[11.5px] text-muted"><Timer className="size-3" /> {DATE(hike.date)}</span>
                <span className="text-[11.5px] text-muted">
                  {hike.distanceKm === null ? 'Distance not recorded' : `${hike.distanceKm} km`}
                  {hike.elevationM !== null ? ` · ${hike.elevationM} m up` : ''}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      <footer className="pb-2 text-center">
        <p className="text-[13px] text-muted">Shared with love by {passport.name} · ADVENTUR NEXT</p>
        <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.28em] text-faint">{TAGLINE}</p>
        <p className="mx-auto mt-3 max-w-md text-[11.5px] leading-relaxed text-faint">
          This passport shows only what the member chose to share. Private details are never shown here.
        </p>
      </footer>
    </main>
  )
}
