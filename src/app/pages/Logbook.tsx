import { Mountain, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { AchievementCard } from '../components/achievement-card'
import { LogForm } from '../components/forms'
import { LogRow } from '../components/logs'
import { StatTile } from '../components/trail'
import { Button, Card, ConfirmDialog, EmptyState, Menu, PageHeader, Skeleton } from '../components/ui'
import { api, useApiMutation, useLogs, useMe, useMemberAchievements } from '../lib/api'
import { count, duration, hikedOnLabel, km, metres, yearOf } from '../lib/format'
import type { LogEntry } from '../../shared/types'

export function Logbook() {
  const { data, isLoading } = useLogs()
  const { data: me } = useMe()
  const memberAchievements = useMemberAchievements(me?.hiker.sub)
  // This section promises things the member has shared, so pending and rejected
  // submissions must not appear in it as if they were public.
  const achievements = (memberAchievements.data?.achievements ?? []).filter(
    (achievement) => achievement.status === 'published',
  )
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<LogEntry | undefined>()
  const [removing, setRemoving] = useState<LogEntry | undefined>()

  const remove = useApiMutation((id: string) => api(`/logs/${id}`, { method: 'DELETE' }), ['logs', 'me', 'hiker', 'home', 'trail', 'hikers'], {
    onSuccess: () => setRemoving(undefined),
  })

  const groups = new Map<string, LogEntry[]>()
  for (const entry of data?.items ?? []) {
    const year = yearOf(entry.hikedOn)
    groups.set(year, [...(groups.get(year) ?? []), entry])
  }
  const stats = me?.hiker.stats

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="My logbook"
        subtitle="Every walk you have recorded, newest first. The numbers add up on your profile."
        actions={
          <>
            {me?.hiker.sub ? (
              <Link to={`/hikers/${encodeURIComponent(me.hiker.sub)}`}>
                <Button size="md">View profile</Button>
              </Link>
            ) : (
              <Button size="md" disabled>View profile</Button>
            )}
            <Button
              variant="primary"
              onClick={() => {
                setEditing(undefined)
                setFormOpen(true)
              }}
            >
              <Plus /> Log a hike
            </Button>
          </>
        }
      />

      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatTile
          label="Hikes"
          value={stats ? count(stats.hikes) : '—'}
          hint={stats?.lastHikeOn ? `Last on ${hikedOnLabel(stats.lastHikeOn)}` : 'Nothing logged yet'}
        />
        <StatTile label="Distance" value={stats ? km(stats.distanceKm) : '—'} hint={stats ? `${stats.trails} trails` : undefined} />
        <StatTile label="Climbed" value={stats ? metres(stats.elevationM) : '—'} hint="Total ascent" />
        <StatTile label="Time outside" value={stats ? duration(stats.durationMin) : '—'} hint="Moving time" />
      </div>

      {isLoading ? (
        <div className="mt-5 space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 rounded-card" />
          ))}
        </div>
      ) : groups.size === 0 ? (
        <Card className="mt-5">
          <EmptyState
            icon={<Mountain />}
            title="Your logbook is empty"
            description="Add the last hike you did, even if it was a short one. Future you will want the record."
            action={
              <Button variant="primary" onClick={() => setFormOpen(true)}>
                <Plus /> Log your first hike
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="mt-5 space-y-5">
          {[...groups.entries()].map(([year, entries]) => {
            const distance = entries.reduce((sum, entry) => sum + entry.distanceKm, 0)
            return (
              <section key={year}>
                <div className="flex items-baseline justify-between px-1">
                  <h2 className="display text-[19px] font-semibold tracking-[-0.02em]">{year}</h2>
                  <span className="text-[11.5px] text-faint">
                    {entries.length} {entries.length === 1 ? 'hike' : 'hikes'} · {km(distance)}
                  </span>
                </div>
                <Card className="mt-2 px-5 py-1">
                  <ul className="divide-y divide-line">
                    {entries.map((entry) => (
                      <LogRow
                        key={entry.id}
                        entry={entry}
                        showHiker={false}
                        actions={
                          <Menu
                            align="end"
                            trigger={
                              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${entry.trailName}`}>
                                <Pencil />
                              </Button>
                            }
                            items={[
                              {
                                label: 'Edit entry',
                                icon: <Pencil />,
                                onSelect: () => {
                                  setEditing(entry)
                                  setFormOpen(true)
                                },
                              },
                              { label: 'Delete entry', icon: <Trash2 />, danger: true, onSelect: () => setRemoving(entry) },
                            ]}
                          />
                        }
                      />
                    ))}
                  </ul>
                </Card>
              </section>
            )
          })}
        </div>
      )}

      <section className="mt-7">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold">Achievements</h2>
          <Link to="/achievements" className="text-[12px] text-faint hover:underline">
            View all
          </Link>
        </div>
        {achievements.length ? (
          <>
            <p className="mt-0.5 text-[12.5px] text-muted">Badges and moments you shared from your hikes.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {achievements.map((a) => (
                <AchievementCard key={a.id} achievement={a} />
              ))}
            </div>
          </>
        ) : (
          <p className="mt-2 rounded-card border border-line bg-surface p-3 text-[12.5px] text-muted">
            No achievements shared yet. Add a badge or moment from a hike and it will appear here once approved.
          </p>
        )}
      </section>

      <LogForm open={formOpen} onClose={() => setFormOpen(false)} initial={editing} />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(undefined)}
        onConfirm={() => removing && remove.mutate(removing.id)}
        loading={remove.isPending}
        title="Delete this entry?"
        description={
          removing
            ? `${removing.trailName} on ${hikedOnLabel(removing.hikedOn)} will be removed from your logbook and your totals.`
            : ''
        }
        confirmLabel="Delete entry"
      />
    </div>
  )
}
