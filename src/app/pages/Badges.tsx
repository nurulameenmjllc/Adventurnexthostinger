import {
  Award,
  Bell,
  Footprints,
  CalendarDays,
  Compass,
  Flag,
  HandHeart,
  Leaf,
  Lock,
  Mountain,
  Route,
  Share2,
  Star,
  Sun,
  TrendingUp,
  Waves,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'

import type { PassportBadge } from '../../shared/types'
import { Button, Card, PageHeader, Skeleton, useToast } from '../components/ui'
import {
  celebrateBadge,
  saveBadgePrefs,
  uploadBadgeArtwork,
  useBadgeAdmin,
  useMe,
  usePassport,
} from '../lib/api'
import { api } from '../lib/api'

const TAGLINE = 'LIVE • LOVE • HIKE'
const CATEGORIES: { key: string; title: string }[] = [
  { key: 'milestone', title: 'Hiking milestones' },
  { key: 'exploration', title: 'Exploration' },
  { key: 'distance', title: 'Distance' },
  { key: 'elevation', title: 'Elevation' },
  { key: 'community', title: 'Community' },
  { key: 'rambler', title: 'RAMBLER' },
  { key: 'environment', title: 'Nature Guardians' },
]

const DATE = (value: string | null) => {
  if (!value) return '—'
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

function BadgeIcon({ badge, size = 40 }: { badge: PassportBadge; size?: number }) {
  if (badge.artworkUrl) {
    return <img src={badge.artworkUrl} alt="" className="rounded-full object-cover" style={{ width: size, height: size }} />
  }
  const cls = 'text-[#c9b273]'
  const props = { className: cls, style: { width: size, height: size } }
  switch (badge.icon) {
    case 'mountain': return <Mountain {...props} />
    case 'summit': return <Flag {...props} />
    case 'sun': return <Sun {...props} />
    case 'wadi': return <Waves {...props} />
    case 'route': return <Route {...props} />
    case 'climb': return <TrendingUp {...props} />
    case 'trail': return <Compass {...props} />
    case 'compass': return <Compass {...props} />
    case 'calendar': return <CalendarDays {...props} />
    case 'hand': return <HandHeart {...props} />
    case 'leader': return <Flag {...props} />
    case 'leaf': return <Leaf {...props} />
    case 'rambler': return <Flag {...props} />
    default: return <Footprints {...props} />
  }
}

const METAL_RING: Record<string, string> = {
  bronze: 'border-[#b08d57]/70 bg-[linear-gradient(160deg,#3a2a1a,#171008)]',
  silver: 'border-[#c7ccd1]/70 bg-[linear-gradient(160deg,#2e353b,#14181c)]',
  gold: 'border-[#d9c68d]/80 bg-[linear-gradient(160deg,#14352a,#0b2118)]',
  special: 'border-[#e6d5a8] bg-[radial-gradient(120%_120%_at_20%_0%,#2a5a40,#0b2118)]',
}

function BadgeCard({
  badge,
  isFavourite,
  onToggleFavourite,
  onShare,
  onCelebrate,
}: {
  badge: PassportBadge
  isFavourite: boolean
  onToggleFavourite?: (badge: PassportBadge) => void
  onShare?: (badge: PassportBadge) => void
  onCelebrate?: (badge: PassportBadge) => void
}) {
  const earned = Boolean(badge.earnedOn)
  const progress = badge.progress ?? 0
  const pct = badge.threshold > 0 ? Math.min(100, Math.round((progress / badge.threshold) * 100)) : 0
  return (
    <li
      className={`relative overflow-hidden rounded-[16px] border p-4 ${METAL_RING[badge.metal ?? 'gold'] ?? METAL_RING.gold} ${
        earned ? 'text-[#f6f1e4] shadow-[0_16px_36px_-24px_rgba(8,26,19,0.9)]' : 'text-[#c4d2c8] opacity-90'
      }`}
    >
      <div className="flex items-start gap-3">
        <span className={`shrink-0 rounded-full border p-2 ${earned ? 'border-[#d9c68d]/50 bg-[#0a1d15]' : 'border-white/15 bg-black/30 grayscale'}`}>
          <BadgeIcon badge={badge} size={36} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-snug">{badge.label}</p>
          <p className="mt-0.5 text-[11.5px] leading-snug opacity-80">{badge.detail}</p>
          {earned ? (
            <p className="mt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#c9b273]">
              Earned {DATE(badge.earnedOn)}
              {badge.qualifyingTitle ? ` · ${badge.qualifyingTitle}` : ''}
            </p>
          ) : (
            <p className="mt-1.5 flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.1em] opacity-70">
              <Lock className="size-3" /> Not yet earned
            </p>
          )}
          {!earned && (
            <div className="mt-2">
              <div className="h-1.5 overflow-hidden rounded-full bg-black/40" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${badge.label} progress`}>
                <span className="block h-full rounded-full bg-[#c9b273]" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-[11px] opacity-80">
                {progress.toLocaleString('en-GB')} of {badge.threshold.toLocaleString('en-GB')} {badge.unit ?? ''}
              </p>
            </div>
          )}
        </div>
        {onToggleFavourite && earned && (
          <button
            type="button"
            onClick={() => onToggleFavourite(badge)}
            aria-pressed={isFavourite}
            title={isFavourite ? 'Remove from profile favourites' : 'Show on your profile'}
            className={`shrink-0 rounded-full border p-1.5 ${isFavourite ? 'border-[#c9b273] bg-[#c9b273]/20 text-[#c9b273]' : 'border-white/20 text-white/60 hover:text-white'}`}
          >
            <Star className="size-4" fill={isFavourite ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>
      {earned && (onShare || onCelebrate) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {onShare && (
            <Button size="sm" variant="secondary" onClick={() => onShare(badge)}>
              <Share2 className="size-3.5" /> Share card
            </Button>
          )}
          {onCelebrate && (
            <Button size="sm" variant="secondary" onClick={() => onCelebrate(badge)}>
              <Award className="size-3.5" /> Celebrate in Adventure Stories
            </Button>
          )}
        </div>
      )}
      <p className="mt-3 text-[8.5px] font-semibold uppercase tracking-[0.22em] opacity-50">ADVENTUR NEXT · {TAGLINE}</p>
    </li>
  )
}

function nextMilestone(collection: PassportBadge[]): PassportBadge | null {
  const hikes = collection.filter((b) => b.stat === 'hikes' && !b.earnedOn).sort((a, b) => a.threshold - b.threshold)
  return hikes[0] ?? null
}

async function drawShareCard(badge: PassportBadge, memberName: string): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 900
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createLinearGradient(0, 0, 1200, 900)
  grad.addColorStop(0, '#1b4a35'); grad.addColorStop(0.5, '#0f2a1e'); grad.addColorStop(1, '#081a13')
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 1200, 900)
  ctx.strokeStyle = 'rgba(217,198,141,0.55)'; ctx.lineWidth = 6; ctx.strokeRect(48, 48, 1104, 804)
  ctx.fillStyle = '#c9b273'; ctx.textAlign = 'center'
  ctx.font = '600 34px Georgia, serif'; ctx.fillText('ADVENTUR NEXT', 600, 150)
  ctx.font = '600 26px sans-serif'; ctx.fillStyle = '#a8bdb0'; ctx.fillText(TAGLINE, 600, 192)
  // badge circle
  ctx.beginPath(); ctx.arc(600, 360, 120, 0, Math.PI * 2)
  ctx.fillStyle = '#0a1d15'; ctx.fill(); ctx.strokeStyle = '#d9c68d'; ctx.lineWidth = 4; ctx.stroke()
  if (badge.artworkUrl) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image(); i.crossOrigin = 'anonymous'
        i.onload = () => resolve(i); i.onerror = reject; i.src = badge.artworkUrl!
      })
      ctx.save(); ctx.beginPath(); ctx.arc(600, 360, 116, 0, Math.PI * 2); ctx.clip()
      ctx.drawImage(img, 484, 244, 232, 232); ctx.restore()
    } catch { /* fall through to the label */ }
  } else {
    ctx.fillStyle = '#f6f1e4'; ctx.font = '600 44px Georgia, serif'
    ctx.fillText(badge.label, 600, 360, 200)
    ctx.font = '400 24px sans-serif'; ctx.fillStyle = '#c9b273'
    ctx.fillText('badge earned', 600, 400)
  }
  ctx.fillStyle = '#f6f1e4'; ctx.font = '600 52px Georgia, serif'
  ctx.fillText(badge.label, 600, 560, 1000)
  ctx.font = '400 34px sans-serif'; ctx.fillStyle = '#a8bdb0'
  ctx.fillText(`${memberName} earned this ADVENTUR NEXT badge${badge.earnedOn ? ` on ${DATE(badge.earnedOn)}` : ''}`, 600, 622, 1000)
  ctx.font = 'italic 30px sans-serif'; ctx.fillStyle = '#c9b273'
  ctx.fillText('Congratulations! Keep exploring.', 600, 690)
  ctx.font = '600 24px sans-serif'; ctx.fillStyle = '#78907f'
  ctx.fillText('LIVE • LOVE • HIKE', 600, 790)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create the card image.'))), 'image/png'))
}

export function Badges() {
  const me = useMe()
  const { passport, isLoading } = usePassport()
  const toast = useToast()
  const client = useQueryClient()
  const isMaster = Boolean(me.data?.user?.isMasterAdmin)
  const { rules: adminRules } = useBadgeAdmin(isMaster)
  const [busy, setBusy] = useState<string | null>(null)
  const [artworkFor, setArtworkFor] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const collection = useMemo(() => passport?.collection ?? passport?.badges ?? [], [passport])
  const earned = collection.filter((b) => b.earnedOn)
  const recent = [...earned].sort((a, b) => String(b.earnedOn).localeCompare(String(a.earnedOn))).slice(0, 3)
  const next = nextMilestone(collection)
  const favourites = collection.filter((b) => b.favourite)

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }
  if (!passport) {
    return <PageHeader title="MY ACHIEVEMENTS & BADGES" subtitle="We could not load your badges. Reload the page to try again." />
  }

  const invalidate = () => client.invalidateQueries({ queryKey: ['passport'] })

  const toggleFavourite = async (badge: PassportBadge) => {
    const current = collection.filter((b) => b.favourite).map((b) => b.key)
    const nextFavs = current.includes(badge.key) ? current.filter((k) => k !== badge.key) : [...current, badge.key].slice(-5)
    try {
      await saveBadgePrefs({ favourites: nextFavs })
      toast(badge.favourite ? 'Removed from your profile favourites.' : 'Added to your profile favourites.')
      invalidate()
    } catch (error) {
      toast((error as Error).message)
    }
  }

  const toggleNotify = async (on: boolean) => {
    try {
      await saveBadgePrefs({ notifyBadges: on })
      toast(on ? 'Achievement notifications are on.' : 'Achievement notifications are off.')
      invalidate()
    } catch (error) {
      toast((error as Error).message)
    }
  }

  const shareCard = async (badge: PassportBadge) => {
    setBusy(badge.key)
    try {
      const blob = await drawShareCard(badge, passport.identity.name)
      const file = new File([blob], `adventur-next-${badge.key}.png`, { type: 'image/png' })
      const text = `🏅 I earned the ADVENTUR NEXT "${badge.label}" badge! ${TAGLINE}`
      if (navigator.share) {
        try { await navigator.share({ title: 'ADVENTUR NEXT badge', text, files: [file] }); return } catch { /* fall back to download */ }
      }
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click()
      URL.revokeObjectURL(url)
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const celebrate = async (badge: PassportBadge) => {
    if (!window.confirm(`Publish a celebration for "${badge.label}" to Adventure Stories? It appears after an admin approves it.`)) return
    setBusy(badge.key)
    try {
      const result = await celebrateBadge(badge.key, true)
      toast(result.already ? 'This celebration is already in Adventure Stories.' : 'Celebration sent for admin approval.')
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="MY ACHIEVEMENTS & BADGES"
        subtitle="Every badge you earn with ADVENTUR NEXT, earned on verified completed hikes. LIVE • LOVE • HIKE"
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/passport"><Button variant="secondary">My Adventure Passport</Button></Link>
            <Link to="/logbook"><Button variant="secondary">My Hike Logbook</Button></Link>
          </div>
        }
      />

      <section className="relative overflow-hidden rounded-[22px] border border-[#1d3a2c] bg-[radial-gradient(120%_120%_at_10%_-10%,#1b4a35_0%,#0f2a1e_45%,#081a13_100%)] p-5 text-[#f6f1e4] sm:p-7">
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.32em] text-[#c9b273]">ADVENTUR NEXT</p>
        <h2 className="mt-1 font-serif text-[24px] leading-tight sm:text-[30px]">{passport.identity.name}</h2>
        <p className="mt-1 text-[12.5px] text-[#a8bdb0]">
          {earned.length} badge{earned.length === 1 ? '' : 's'} earned · {passport.stats.hikes} verified completed hikes · {TAGLINE}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
          {[
            ['Badges earned', String(earned.length)],
            ['Kilometres recorded', passport.stats.distanceKm === null ? 'Not recorded' : `${passport.stats.distanceKm} km`],
            ['Emirates explored', String(passport.stats.emirates ?? 0)],
            ['Next hiking milestone', next ? `${next.label} — ${next.progress ?? 0} of ${next.threshold} hikes` : 'All milestones earned'],
          ].map(([label, value]) => (
            <div key={label} className="rounded-[10px] border border-[#d9c68d]/20 bg-[#0b2118]/60 px-3 py-2">
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#c9b273]">{label}</dt>
              <dd className="mt-0.5 font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {recent.length > 0 && (
          <p className="mt-4 flex items-center gap-2 text-[12.5px] text-[#a8bdb0]">
            <Award className="size-4 text-[#c9b273]" /> Recently earned: {recent.map((b) => `${b.label} (${DATE(b.earnedOn)})`).join(' · ')}
          </p>
        )}
        <label className="mt-4 flex items-center gap-2 text-[12.5px] text-[#c4d2c8]">
          <input type="checkbox" checked={passport.notifyBadges !== false} onChange={(e) => void toggleNotify(e.target.checked)} className="size-4 accent-[#c9b273]" />
          <Bell className="size-4 text-[#c9b273]" /> Notify me when I earn a badge
        </label>
        {favourites.length > 0 && (
          <p className="mt-2 text-[12.5px] text-[#a8bdb0]">On your profile: {favourites.map((b) => b.label).join(', ')}</p>
        )}
      </section>

      {earned.length === 0 ? (
        <Card className="p-5">
          <p className="text-[13.5px] text-muted">No badges yet — your first badge, <strong>First Hike</strong>, unlocks with your first verified completed hike.</p>
        </Card>
      ) : null}

      {CATEGORIES.map((group) => {
        const items = collection.filter((b) => (b.category ?? 'milestone') === group.key)
        if (!items.length) return null
        return (
          <section key={group.key}>
            <h2 className="flex items-center gap-2 text-[15px] font-semibold">
              {group.key === 'milestone' ? <Footprints className="size-4 text-pine" /> : group.key === 'community' ? <HandHeart className="size-4 text-pine" /> : group.key === 'environment' ? <Leaf className="size-4 text-pine" /> : <Mountain className="size-4 text-pine" />}
              {group.title}
            </h2>
            <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((badge) => (
                <BadgeCard key={badge.key} badge={badge} isFavourite={Boolean(badge.favourite)} onToggleFavourite={toggleFavourite} onShare={shareCard} onCelebrate={celebrate} />
              ))}
            </ul>
          </section>
        )
      })}

      <p className="text-[11.5px] leading-relaxed text-faint">
        Badges are awarded automatically from verified completed hikes in your Passport record. A hike counts once, repeat visits to the same
        mountain, wadi or trail count once, and sunrise badges count only hikes the organiser classified as sunrise hikes.
      </p>

      {isMaster && (
        <Card className="p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Award className="size-4 text-pine" /> Achievement &amp; Badge Management</h2>
          <p className="mt-1 text-[12.5px] text-muted">Master admin only. Activating, editing or awarding a badge is recorded in the audit log with your name, the reason and the previous status.</p>
          <div className="mt-3 space-y-2">
            {(adminRules.length ? adminRules : collection).map((rule: PassportBadge) => (
              <BadgeAdminRow
                key={rule.key}
                rule={rule}
                onArtwork={() => { setArtworkFor(rule.key); fileRef.current?.click() }}
              />
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            onChange={async (event) => {
              const file = event.target.files?.[0]
              const key = artworkFor
              event.target.value = ''
              if (!file || !key) return
              setBusy(`art-${key}`)
              try {
                await uploadBadgeArtwork(key, file)
                toast(`Artwork updated for ${key}.`)
                invalidate()
              } catch (error) {
                toast((error as Error).message)
              } finally {
                setBusy(null)
              }
            }}
          />
          {busy && <p className="mt-2 text-[12px] text-muted">Working…</p>}
        </Card>
      )}
    </div>
  )
}

function BadgeAdminRow({ rule, onArtwork }: { rule: PassportBadge; onArtwork: () => void }) {
  const toast = useToast()
  const client = useQueryClient()
  const [threshold, setThreshold] = useState(rule.threshold)
  const [label, setLabel] = useState(rule.label)
  const [detail, setDetail] = useState(rule.detail)
  const [saving, setSaving] = useState(false)
  const active = rule.active ?? rule.activeByDefault ?? true

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true)
    try {
      await api(`/passport/admin/badges/${encodeURIComponent(rule.key)}`, { method: 'PATCH', json: patch })
      toast(`Saved ${rule.label}.`)
      client.invalidateQueries({ queryKey: ['passport'] })
      client.invalidateQueries({ queryKey: ['passportBadgeAdmin'] })
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-[12px] border border-line bg-surface-2/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <BadgeIcon badge={rule} size={28} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{rule.label}</span>
        <span className="text-[11px] text-muted">{(rule as PassportBadge & { earners?: number }).earners ?? 0} earned</span>
        <label className="flex items-center gap-1.5 text-[12px] text-muted">
          <input type="checkbox" checked={active} disabled={saving} onChange={(e) => void save({ active: e.target.checked })} className="size-4 accent-pine" />
          Active
        </label>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_110px_auto]">
        <input className="h-8 rounded-lg border border-line bg-surface px-2 text-[12.5px]" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Badge name" />
        <input className="h-8 rounded-lg border border-line bg-surface px-2 text-[12.5px]" value={detail} onChange={(e) => setDetail(e.target.value)} aria-label="Badge description" />
        <input type="number" min={1} className="h-8 rounded-lg border border-line bg-surface px-2 text-[12.5px]" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} aria-label="Threshold" />
        <div className="flex gap-1.5">
          <Button size="sm" variant="secondary" loading={saving} onClick={() => void save({ threshold, label, detail })}>Save</Button>
          <Button size="sm" variant="secondary" onClick={onArtwork}>Artwork</Button>
        </div>
      </div>
    </div>
  )
}
