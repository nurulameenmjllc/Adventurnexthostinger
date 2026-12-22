import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  BarChart3,
  Bell,
  Car,
  Flag,
  Globe,
  LayoutDashboard,
  Lock,
  Mountain,
  Settings2,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'

import { AdminBackupPanel } from '../components/AdminBackupPanel'
import { AdminCommunityPanel } from '../components/AdminCommunityPanel'
import { AdminMasterPanel } from '../components/AdminMasterPanel'
import { AdminNewsPanel } from '../components/AdminNewsPanel'
import { AdminRamblerPanel } from '../components/AdminRamblerPanel'
import { AdminReviewsPanel } from '../components/AdminReviewsPanel'
import { AdminStoragePanel } from '../components/AdminStoragePanel'
import { Button, ConfirmDialog, PageHeader, useToast } from '../components/ui'
import { api, sendWhatsAppTest, useAdminRequestSummary, useHikers, useMe } from '../lib/api'
import { cx } from '../lib/cx'
import { AdminDashboard } from './AdminDashboard'
import { AdminRegistrationFormPage } from './AdminRegistrationForm'
import { AdminRequests } from './AdminRequests'
import { AdminSite } from './AdminSite'
import { AnalyticsDashboard } from './AnalyticsDashboard'
import { CarpoolUtilization } from './CarpoolUtilization'
import { ImportExportAdmin } from './ImportExportAdmin'
import { SafetyReview } from './SafetyReview'
import { Settings } from './Settings'

type TabKey =
  | 'overview'
  | 'website'
  | 'members'
  | 'hikes'
  | 'rambler'
  | 'carpool'
  | 'community'
  | 'requests'
  | 'reports'
  | 'system'

interface TabDef {
  key: TabKey
  label: string
  icon: typeof LayoutDashboard
  /** Master Admin only tab: hidden from ordinary Admins. */
  masterOnly?: boolean
}

const TABS: TabDef[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'website', label: 'Website & Customisation', icon: Globe },
  { key: 'members', label: 'Members & Access', icon: Users },
  { key: 'hikes', label: 'Hikes & Activities', icon: Mountain },
  { key: 'rambler', label: 'RAMBLER', icon: Flag, masterOnly: true },
  { key: 'carpool', label: 'Carpool', icon: Car },
  { key: 'community', label: 'Community & Safety', icon: ShieldCheck },
  { key: 'requests', label: 'Requests & Notifications', icon: Bell },
  { key: 'reports', label: 'Reports & Data', icon: BarChart3 },
  { key: 'system', label: 'System Settings', icon: Settings2, masterOnly: true },
]

function MasterBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#f2e3bd]/60 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6b531f]">
      <Lock className="size-3" aria-hidden /> Master Admin only
    </span>
  )
}

function TabIntro({ title, description, master }: { title: string; description: string; master?: boolean }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[16px] font-semibold">{title}</h2>
        {master && <MasterBadge />}
      </div>
      <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">{description}</p>
    </div>
  )
}

function SectionTitle({ title, description, master }: { title: string; description?: string; master?: boolean }) {
  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-semibold">{title}</h3>
        {master && <MasterBadge />}
      </div>
      {description && <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">{description}</p>}
    </div>
  )
}

function LinkCard({ to, title, hint, action }: { to: string; title: string; hint: string; action: string }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-pine/25"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold">{title}</span>
        <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted">{hint}</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent">
        {action} <ArrowRight className="size-3.5" aria-hidden />
      </span>
    </Link>
  )
}

function MasterOnlyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-card border border-line bg-surface-2/50 p-4 text-[12.5px] leading-relaxed text-muted">
      <span className="font-semibold text-fg">Master Admin only: </span>
      {children}
    </p>
  )
}

/** Restore or remove the starter sample content. Admin-level, same as Settings. */
function StarterContentCard() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [confirm, setConfirm] = useState<'restore' | 'clear' | null>(null)
  const sample = useMutation({
    mutationFn: (kind: 'restore' | 'clear') =>
      api('/community/sample-data', { method: kind === 'restore' ? 'POST' : 'DELETE' }),
    onSuccess: async (_data, kind) => {
      await queryClient.invalidateQueries()
      toast(kind === 'restore' ? 'Starter content restored.' : 'Starter content removed.')
    },
    onError: (error: Error) => toast(error.message, 'danger'),
  })
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
      <SectionTitle
        title="Starter community content"
        description="Sample trails, members and scheduled hikes. Restoring keeps your own records; removing only deletes the sample data."
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setConfirm('restore')}>
          Restore starter content
        </Button>
        <Button variant="danger" size="sm" onClick={() => setConfirm('clear')}>
          Remove starter content
        </Button>
      </div>
      <ConfirmDialog
        open={confirm === 'restore'}
        onClose={() => setConfirm(null)}
        onConfirm={() => sample.mutate('restore')}
        loading={sample.isPending}
        title="Restore starter content?"
        description="The sample trails, members and scheduled hikes are added back. Anything you have already added stays."
        confirmLabel="Restore"
      />
      <ConfirmDialog
        open={confirm === 'clear'}
        onClose={() => setConfirm(null)}
        onConfirm={() => sample.mutate('clear')}
        loading={sample.isPending}
        title="Remove starter content?"
        description="Sample trails, members and their scheduled hikes are deleted. Your own hike history entries keep the trail names they were logged with."
        confirmLabel="Remove sample data"
      />
    </section>
  )
}

export function AdminPanel() {
  const { data: me } = useMe()
  const isMaster = Boolean(me?.user.isMasterAdmin)
  const [searchParams, setSearchParams] = useSearchParams()
  const toast = useToast()
  const summary = useAdminRequestSummary(true)
  const hikers = useHikers('')

  const visibleTabs = TABS.filter((tab) => !tab.masterOnly || isMaster)
  const requested = searchParams.get('tab') ?? ''
  const activeTab: TabKey = visibleTabs.some((tab) => tab.key === requested) ? (requested as TabKey) : 'overview'

  const selectTab = (key: TabKey) => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', key)
    if (key !== 'requests') {
      next.delete('status')
      next.delete('type')
      next.delete('request')
    }
    setSearchParams(next, { replace: true })
  }

  const whatsappTest = useMutation({
    mutationFn: sendWhatsAppTest,
    onSuccess: () => toast('Test alert sent — check the admin phone.'),
    onError: (error: Error) => toast(error.message, 'danger'),
  })

  const pendingCount = summary.data?.pendingCount ?? 0

  const renderTab = () => {
    switch (activeTab) {
      case 'overview':
        return (
          <div className="space-y-6">
            {summary.data && (
              <section className="rounded-card border border-warning/40 bg-warning-soft p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold">Pending requests</p>
                    <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
                      {pendingCount === 0
                        ? 'No member requests are waiting for a decision.'
                        : `${pendingCount} member request${pendingCount === 1 ? '' : 's'} waiting for a decision.`}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => selectTab('requests')}>
                    Open requests <ArrowRight className="size-3.5" aria-hidden />
                  </Button>
                </div>
              </section>
            )}
            <AdminDashboard embedded only={['overview', 'safety', 'gender']} />
            {!isMaster && (
              <MasterOnlyNote>
                safety-gap details and gender-gap reports are shown to the Master Admin only.
              </MasterOnlyNote>
            )}
          </div>
        )
      case 'website':
        return (
          <div className="space-y-8">
            <TabIntro
              title="Website copy, colours & menus"
              description="Change the words, colours and sidebar menu across the website. Press Save changes at the bottom of the section to publish them."
            />
            <AdminSite embedded />
            <div>
              <SectionTitle
                title="Branding & images"
                description="The logo, homepage hero image, photo band, about gallery, adventure tiles, featured trip card and homepage lockup. Master Admin-only controls are marked."
              />
              <Settings onlyBranding />
            </div>
            <div>
              <SectionTitle
                title="Homepage news"
                description="Add, edit or remove news items shown on the homepage. Saved changes are live straight away."
              />
              <AdminNewsPanel />
            </div>
          </div>
        )
      case 'members':
        return (
          <div className="space-y-8">
            <TabIntro
              title="Members & Access"
              description="Member profiles, admin accounts, the registration form, junior hikers and starter content."
            />
            <div>
              <SectionTitle
                title="Member directory"
                description="Open a member profile to edit details, badges, safety information and membership number."
              />
              <LinkCard
                to="/hikers"
                title="Hikers"
                hint="Search all members and open their profiles."
                action="Open directory"
              />
            </div>
            {isMaster ? (
              <div>
                <SectionTitle
                  title="Admin accounts & duplicate profiles"
                  description="Promote or remove admins, and merge two profiles of the same person."
                  master
                />
                <AdminMasterPanel
                  master={isMaster}
                  ownEmail={me?.user.email ?? ''}
                  hikerList={hikers.data?.items ?? []}
                  parts={['admins', 'merge']}
                />
              </div>
            ) : (
              <MasterOnlyNote>
                promoting or removing admins and merging duplicate profiles are done by the Master Admin.
              </MasterOnlyNote>
            )}
            <div>
              <SectionTitle
                title="Hiker registration form"
                description="Add, rename, reorder, enable or hide registration fields. Save a draft, preview it and publish when ready."
              />
              <AdminRegistrationFormPage embedded />
            </div>
            {isMaster && (
              <div>
                <SectionTitle title="Junior hikers" description="Review junior registrations, parental approvals and alternatives." />
                <AdminDashboard embedded only={['juniors']} />
              </div>
            )}
            <StarterContentCard />
          </div>
        )
      case 'hikes':
        return (
          <div className="space-y-8">
            <TabIntro
              title="Hikes & Activities"
              description="Plan and manage hikes, edit the trails library, and (for the Master Admin) repair hike records and duplicates."
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <LinkCard
                to="/schedule"
                title="Hike schedule"
                hint="Plan a new hike, or edit, cancel or reopen a scheduled hike."
                action="Open schedule"
              />
              <LinkCard
                to="/hikes"
                title="Trails library"
                hint="Add a trail, or edit route details, distance, difficulty and maps."
                action="Open trails"
              />
            </div>
            {isMaster ? (
              <div>
                <SectionTitle
                  title="Hike records, duplicates & hidden trails"
                  description="Merge duplicate hikes, reconcile hike history with the trail library, repair a member's hike history, and restore trails hidden from the library."
                  master
                />
                <AdminDashboard embedded only={['duplicates', 'reconciliation', 'logrepair', 'hidden']} />
              </div>
            ) : (
              <MasterOnlyNote>
                merging duplicate hikes, reconciling hike history, repairing a member&rsquo;s hike history and restoring
                hidden trails are done by the Master Admin.
              </MasterOnlyNote>
            )}
          </div>
        )
      case 'rambler':
        return (
          <div className="space-y-4">
            <TabIntro
              title="RAMBLER"
              description="Create and edit RAMBLER editions, publish or archive them, and manage organisers, photos, announcements and finishers."
              master
            />
            <AdminRamblerPanel />
          </div>
        )
      case 'carpool':
        return (
          <div className="space-y-6">
            <TabIntro
              title="Carpool"
              description="Seats offered, confirmed and needed across the hikes you operate, with the pickup zones members use most."
            />
            <CarpoolUtilization embedded />
            <LinkCard
              to="/schedule"
              title="Hike schedule"
              hint="Open a scheduled hike to manage its carpool details."
              action="Open schedule"
            />
          </div>
        )
      case 'community':
        return (
          <div className="space-y-8">
            <TabIntro
              title="Community & Safety"
              description="Moderate reviews and community stories, and (for the Master Admin) review open safety records."
            />
            <AdminReviewsPanel />
            <AdminCommunityPanel />
            {isMaster ? (
              <div>
                <SectionTitle
                  title="Safety review"
                  description="Every hike with a safety record still open: a missing closing checklist, someone not accounted for, an incident, or a follow-up action that still needs work."
                  master
                />
                <SafetyReview embedded />
              </div>
            ) : (
              <MasterOnlyNote>the safety review of open hike safety records is shown to the Master Admin.</MasterOnlyNote>
            )}
          </div>
        )
      case 'requests':
        return <AdminRequests embedded />
      case 'reports':
        return (
          <div className="space-y-8">
            <TabIntro
              title="Reports & Data"
              description="Image storage reports for every admin. Analytics, hike import and export, and records backup are Master Admin tools."
            />
            <div>
              <SectionTitle
                title="Image storage & optimisation"
                description="How much space uploaded images use and which large images are not optimised yet."
              />
              <AdminStoragePanel />
            </div>
            {isMaster ? (
              <>
                <div>
                  <SectionTitle title="Analytics" description="Hikers, hikes, RSVPs, trail popularity and homepage traffic." master />
                  <AnalyticsDashboard embedded />
                </div>
                <div>
                  <SectionTitle
                    title="Hikes import & export"
                    description="Add many hikes from a spreadsheet, and download the whole schedule as a CSV file."
                    master
                  />
                  <ImportExportAdmin embedded />
                </div>
                <div>
                  <SectionTitle
                    title="Records backup"
                    description="Download a full backup of the site records, or restore from an earlier backup."
                    master
                  />
                  <AdminBackupPanel master={isMaster} />
                </div>
              </>
            ) : (
              <MasterOnlyNote>
                analytics, hikes import and export, and records backup are available to the Master Admin.
              </MasterOnlyNote>
            )}
          </div>
        )
      case 'system':
        return (
          <div className="space-y-8">
            <TabIntro
              title="System Settings"
              description="Starter demo content, leftover-record cleanup, the sign-in funnel, the audit log and the WhatsApp test alert."
              master
            />
            <div>
              <SectionTitle
                title="Demo content, leftover records & sign-in funnel"
                description="Remove the starter demo profiles, clean rows left behind by deleted profiles, and check how sign-in and registration convert."
                master
              />
              <AdminMasterPanel
                master={isMaster}
                ownEmail={me?.user.email ?? ''}
                hikerList={hikers.data?.items ?? []}
                parts={['demo', 'orphans', 'funnel']}
              />
            </div>
            <div>
              <SectionTitle
                title="Audit log"
                description="Append-only oversight log, newest first. It includes master-only changes and organizer edits to scheduled hikes."
                master
              />
              <AdminDashboard embedded only={['audit']} />
            </div>
            <div>
              <SectionTitle
                title="WhatsApp test alert"
                description="Sends one test message to the configured admin number, so you can verify the Sent API key, template and phone number without changing anything on the site."
                master
              />
              <Button size="sm" loading={whatsappTest.isPending} onClick={() => whatsappTest.mutate()}>
                Send test alert
              </Button>
            </div>
          </div>
        )
      default:
        return null
    }
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Admin Panel"
        subtitle={
          isMaster
            ? 'Everything for running ADVENTUR NEXT in one place. You are signed in as Master Admin and can see every tab and control.'
            : 'Everything your admin role allows, in one place. Tabs marked with a lock are for the Master Admin only.'
        }
      />

      <div
        role="tablist"
        aria-label="Admin Panel sections"
        className="mt-5 flex items-center gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible"
      >
        {visibleTabs.map((tab) => {
          const Icon = tab.icon
          const active = tab.key === activeTab
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={`admin-tab-${tab.key}`}
              aria-selected={active}
              aria-controls="admin-panel-tabpanel"
              onClick={() => selectTab(tab.key)}
              className={cx(
                'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control border px-3 text-[12.5px] font-medium transition-colors',
                active ? 'border-pine bg-pine text-white' : 'border-line bg-surface text-muted hover:text-fg',
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {tab.label}
              {tab.masterOnly && <Lock className="size-3" aria-hidden />}
            </button>
          )
        })}
      </div>

      <div id="admin-panel-tabpanel" role="tabpanel" aria-labelledby={`admin-tab-${activeTab}`} className="mt-6">
        {renderTab()}
      </div>
    </div>
  )
}
