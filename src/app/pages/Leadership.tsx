import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Command } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { LEVEL_LABEL, type HikerLevel } from '../../shared/types'
import { Button, Field, Select } from '../components/ui'
import { adminUpdateHiker, useHikers, useMe } from '../lib/api'
import { usePublicView } from '../lib/publicView'

// The four leadership ranks, in order. Labels come from LEVEL_LABEL so the rank
// cards and the leader cards below cannot drift apart.
const LEADERSHIP_LEVELS = ['commander', 'captain', 'marshal', 'pathfinder'] as const satisfies readonly HikerLevel[]
type LeadershipLevel = (typeof LEADERSHIP_LEVELS)[number]

const isLeadership = (level: HikerLevel) =>
  (LEADERSHIP_LEVELS as readonly HikerLevel[]).includes(level)

// Keyed by rank, so adding a rank above fails typecheck until it has a
// description rather than silently rendering nothing.
const LEVEL_DESCRIPTIONS: Record<LeadershipLevel, string> = {
  commander: 'Overall head of the hiking team; leads strategy and major decisions',
  captain: 'Leads hiking operations and manages team members',
  marshal: 'Maintains team discipline, coordination, and safety',
  pathfinder: 'Guides the group through routes and assists with navigation',
}

export function Leadership() {
  const publicView = usePublicView()
  const { data: hikers, isLoading } = useHikers('', publicView)
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const [hikerSub, setHikerSub] = useState('')
  // Starts empty on purpose: a prefilled rank would let a submit that only chose
  // a hiker quietly assign whichever rank happened to be selected.
  const [level, setLevel] = useState<LeadershipLevel | ''>('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const allHikers = hikers?.items ?? []
  const leaders = allHikers.filter((hiker) => isLeadership(hiker.level))

  // The endpoint is master-admin only, so the form is hidden for everyone else
  // instead of letting them fill it in and collect a 403.
  const canPromote = Boolean(me?.user.isMasterAdmin)

  async function promote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!hikerSub) {
      setNotice({ tone: 'error', text: 'Choose the hiker you want to promote.' })
      return
    }
    if (!level) {
      setNotice({ tone: 'error', text: 'Choose the rank to promote them to.' })
      return
    }
    const name = allHikers.find((hiker) => hiker.sub === hikerSub)?.name ?? 'That hiker'
    setSaving(true)
    setNotice(null)
    try {
      // Levels are set through the master-only profile patch: it already owns the
      // hikers write path, so promoting needs no second endpoint.
      await adminUpdateHiker(hikerSub, { level })
      setNotice({ tone: 'ok', text: `${name} is now ${LEVEL_LABEL[level]}.` })
      setHikerSub('')
      await queryClient.invalidateQueries({ queryKey: ['hikers'] })
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not promote that hiker.',
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-bold text-fg mb-6">
        Leadership Hierarchy
      </h1>

      {/* Leadership Ranks — each rank shows its leaders directly below */}
      {isLoading ? (
        <div className="mt-4 text-center">
          <span className="text-[12px] text-muted">Loading leaders...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {LEADERSHIP_LEVELS.map((rank) => {
            const rankLeaders = leaders.filter((h) => h.level === rank)
            return (
              <div key={rank} className="rounded-card bg-surface p-4 shadow-card">
                <div className="text-center mb-3">
                  <div className="w-12 h-12 mx-auto mb-2 flex items-center justify-center rounded-full bg-pine/[0.1] text-pine">
                    <Command className="size-5" />
                  </div>
                  <h3 className="text-sm font-medium text-fg mb-1">{LEVEL_LABEL[rank]}</h3>
                  <p className="text-[11px] text-muted line-clamp-2">
                    {LEVEL_DESCRIPTIONS[rank]}
                  </p>
                </div>
                {rankLeaders.length === 0 ? (
                  <p className="text-[11px] text-muted text-center mt-2">No leaders yet</p>
                ) : (
                  <div className="space-y-2 mt-3 border-t border-line pt-3">
                    {rankLeaders.map((hiker) => (
                      <div
                        key={hiker.sub}
                        className="rounded-[8px] bg-surface-2 p-2.5 transition duration-200 hover:bg-surface-2/80"
                      >
                        <div className="flex items-center gap-2">
                          <Link to={`/hikers/${hiker.sub}`} className="flex w-full items-center justify-center rounded-[8px] bg-info px-2.5 py-1 text-[12px] font-medium text-white transition-colors hover:bg-info/90">{hiker.name}</Link>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {canPromote && (
        <form onSubmit={promote} className="mb-8 rounded-card bg-surface p-4 shadow-card">
          <h2 className="mb-3 text-sm font-medium text-fg">Promote a hiker</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Hiker">
              <Select value={hikerSub} onChange={(event) => setHikerSub(event.target.value)}>
                <option value="">Choose a hiker…</option>
                {allHikers.map((hiker) => (
                  <option key={hiker.sub} value={hiker.sub}>
                    {hiker.name} — {LEVEL_LABEL[hiker.level]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Leadership level">
              <Select value={level} onChange={(event) => setLevel(event.target.value as LeadershipLevel | '')}>
                <option value="">Choose a rank…</option>
                {LEADERSHIP_LEVELS.map((rank) => (
                  <option key={rank} value={rank}>
                    {LEVEL_LABEL[rank]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {notice && (
            <p
              className={
                notice.tone === 'ok'
                  ? 'mt-3 rounded-card border border-accent/30 bg-accent-soft p-2.5 text-[12px] text-accent'
                  : 'mt-3 rounded-card border border-danger/30 bg-danger-soft p-2.5 text-[12px] text-danger'
              }
            >
              {notice.text}
            </p>
          )}
          <Button type="submit" variant="primary" size="sm" className="mt-3" loading={saving}>
            Promote hiker
          </Button>
        </form>
      )}

      <div className="mt-6 text-center">
        <Link
          to="/hikers"
          className="inline-flex items-center gap-2 rounded-control border border-line-strong bg-surface px-4 text-[13px] font-medium transition-colors hover:bg-surface-2"
        >
          View all hikers <ArrowRight className="size-4" />
        </Link>
      </div>
    </div>
  )
}