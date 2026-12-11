import { Check, CloudRain, Snowflake, TriangleAlert, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'

import { api } from '../lib/api'
import { useMe } from '../lib/api'

import { cx } from '../lib/cx'

type Condition = {
  id: string
  tripId: string
  reporterSub: string
  reporterName: string
  condition: string
  note: string | null
  createdAt: number
}

const CONDITIONS = [
  { key: 'clear', label: 'Clear', icon: Check, color: 'text-success' },
  { key: 'muddy', label: 'Muddy', icon: CloudRain, color: 'text-warning' },
  { key: 'icy', label: 'Icy', icon: Snowflake, color: 'text-danger' },
  { key: 'closed', label: 'Closed', icon: XCircle, color: 'text-danger' },
  { key: 'hazard', label: 'Hazard', icon: TriangleAlert, color: 'text-warning' },
]

function conditionIcon(condition: string) {
  const found = CONDITIONS.find((c) => c.key === condition)
  return found ? found.icon : Check
}

function conditionColor(condition: string) {
  const found = CONDITIONS.find((c) => c.key === condition)
  return found ? found.color : 'text-muted'
}

type Props = {
  tripId: string
}

export function TrailConditions({ tripId }: Props) {
  const { data: me } = useMe()
  const [conditions, setConditions] = useState<Condition[]>([])
  const [loading, setLoading] = useState(true)
  const [posting, setPosting] = useState(false)
  const [selectedCondition, setSelectedCondition] = useState<string>('')
  const [note, setNote] = useState('')

  useEffect(() => {
    let alive = true
    api<{ conditions: Condition[] }>(`/trips/${tripId}/conditions`)
      .then((data) => {
        if (alive) setConditions(data.conditions)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [tripId])

  const handleSubmit = async () => {
    if (!selectedCondition) return
    setPosting(true)
    try {
      await api(`/trips/${tripId}/conditions`, {
        method: 'POST',
        json: { condition: selectedCondition, note: note.trim() || undefined },
      })
      // Refresh
      const data = await api<{ conditions: Condition[] }>(`/trips/${tripId}/conditions`)
      setConditions(data.conditions)
      setSelectedCondition('')
      setNote('')
    } catch (e) {
      console.error('Failed to post condition:', e)
    } finally {
      setPosting(false)
    }
  }

  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <h3 className="text-[13px] font-semibold mb-3">Trail conditions</h3>

      {loading ? (
        <p className="text-[12px] text-muted">Loading conditions…</p>
      ) : conditions.length === 0 ? (
        <p className="text-[12px] text-muted">No recent trail reports. Be the first!</p>
      ) : (
        <ul className="space-y-2 mb-4">
          {conditions.slice(0, 5).map((c) => {
            const Icon = conditionIcon(c.condition)
            return (
              <li key={c.id} className="flex items-start gap-2 text-[12.5px]">
                <Icon className={cx('size-4 shrink-0 mt-0.5', conditionColor(c.condition))} />
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{c.reporterName}</span>
                  <span className="text-muted"> · {c.condition}</span>
                  {c.note && <p className="text-[11.5px] text-muted mt-0.5">{c.note}</p>}
                </div>
                <span className="text-[10.5px] text-faint shrink-0">
                  {new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      {me && (
        <div className="border-t border-line pt-3 mt-3">
          <p className="text-[11.5px] text-muted mb-2">Report trail condition:</p>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {CONDITIONS.map((cond) => {
              const Icon = cond.icon
              return (
                <button
                  key={cond.key}
                  type="button"
                  onClick={() => setSelectedCondition(cond.key)}
                  className={cx(
                    'inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11.5px] transition-colors',
                    selectedCondition === cond.key
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface-2 text-muted hover:text-fg',
                  )}
                >
                  <Icon className="size-3" /> {cond.label}
                </button>
              )
            })}
          </div>
          {selectedCondition && (
            <>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note (e.g., 'muddy near the dam')"
                className="w-full rounded-[6px] border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] mb-2"
              />
              <button
                type="button"
                onClick={handleSubmit}
                disabled={posting}
                className="inline-flex items-center gap-1.5 rounded-control bg-pine px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-pine-2 disabled:opacity-50"
              >
                {posting ? 'Posting…' : 'Post'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}