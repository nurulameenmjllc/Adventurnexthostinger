import { Copy, MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
  buildWhatsAppWelcomeMessage,
  isWhatsAppInviteUrl,
  normalizeWhatsAppInvite,
  suggestedWhatsAppGroupName,
  type WhatsAppGroupInfo,
} from '../../shared/whatsapp'
import { api, useApiMutation } from '../lib/api'
import { Button, Dialog, Field, Input, useToast } from './ui'

function openWhatsApp() {
  window.open('https://web.whatsapp.com/', '_blank', 'noopener,noreferrer')
}

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    return `${what} copied`
  } catch {
    return null
  }
}

/**
 * Prepared group name and welcome message, with copy buttons, the WhatsApp
 * shortcut and the steps the organiser follows in WhatsApp. WhatsApp does not
 * let a website create a group or make its invite link, so the organiser does
 * that in the app and pastes the real link back.
 */
export function WhatsAppGroupPreview({ info }: { info: WhatsAppGroupInfo }) {
  const toast = useToast()
  const groupName = suggestedWhatsAppGroupName(info)
  const message = buildWhatsAppWelcomeMessage(info)

  const copy = async (text: string, what: string) => {
    const done = await copyText(text, what)
    toast(done ?? 'Copy failed — select the text and copy it by hand', done ? 'neutral' : 'danger')
  }

  return (
    <div className="grid gap-3 rounded-tile border border-[#25D366]/35 bg-[#25D366]/5 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">Suggested group name</p>
          <p className="mt-0.5 break-words text-[13px] font-semibold">{groupName}</p>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => void copy(groupName, 'Group name')}>
          <Copy className="size-3.5" /> Copy
        </Button>
      </div>
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">Welcome message</p>
          <Button type="button" size="sm" variant="secondary" onClick={() => void copy(message, 'Welcome message')}>
            <Copy className="size-3.5" /> Copy
          </Button>
        </div>
        <pre className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-tile border border-line bg-surface p-2.5 font-sans text-[12.5px] leading-relaxed text-fg">
          {message}
        </pre>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="primary" onClick={openWhatsApp}>
          <MessageCircle className="size-3.5" /> Open WhatsApp
        </Button>
        <span className="text-[11.5px] text-muted">Opens WhatsApp Web in a new tab.</span>
      </div>
      <ol className="list-decimal space-y-1 pl-4 text-[12px] leading-relaxed text-muted">
        <li>Open WhatsApp and create a new group.</li>
        <li>Paste the suggested group name and add the hikers.</li>
        <li>Paste the welcome message into the group.</li>
        <li>Open the group info and copy its invite link.</li>
        <li>Paste the invite link below and save it.</li>
      </ol>
    </div>
  )
}

type WhatsAppTrip = Pick<WhatsAppGroupInfo, 'title' | 'meetAt' | 'timezone' | 'meetingPoint' | 'details' | 'pace'> & {
  id: string
  trail: NonNullable<WhatsAppGroupInfo['trail']>
}

/**
 * Organiser dialog on the hike page: shows the prepared details and saves or
 * removes the real invitation link through the existing whatsappUrl field.
 */
export function WhatsAppGroupDialog({
  trip,
  currentUrl,
  onClose,
}: {
  trip: WhatsAppTrip
  currentUrl: string | null
  onClose: () => void
}) {
  const toast = useToast()
  const [link, setLink] = useState(currentUrl ?? '')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setLink(currentUrl ?? '')
    setError(null)
  }, [currentUrl])

  const save = useApiMutation(
    (value: string | null) => api(`/trips/${encodeURIComponent(trip.id)}`, { method: 'PATCH', json: { whatsappUrl: value } }),
    ['trip', 'trips', 'home'],
    {
      onSuccess: () => {
        toast(link.trim() ? 'WhatsApp group link saved' : 'WhatsApp group link removed')
        onClose()
      },
      onError: (err) => toast(err.message, 'danger'),
    },
  )

  const submit = () => {
    const raw = link.trim()
    if (raw && !isWhatsAppInviteUrl(raw)) {
      setError('Paste the invite link WhatsApp gave you, e.g. https://chat.whatsapp.com/…')
      return
    }
    setError(null)
    save.mutate(raw ? normalizeWhatsAppInvite(raw) : null)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Create WhatsApp Group"
      description="WhatsApp does not let the website create the group or its invite link. Prepare the text here, create the group in WhatsApp, then paste the real invite link back."
      width={540}
      footer={
        <>
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" loading={save.isPending} onClick={submit}>
            Save link
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <WhatsAppGroupPreview info={trip} />
        <Field
          label="WhatsApp group invitation link"
          hint="Paste the link from WhatsApp's group invite. Leave it blank to remove the link."
          error={error ?? undefined}
        >
          <Input
            value={link}
            maxLength={300}
            inputMode="url"
            placeholder="https://chat.whatsapp.com/…"
            onChange={(e) => setLink(e.target.value)}
          />
        </Field>
        {currentUrl && (
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={save.isPending}
              onClick={() => {
                setError(null)
                save.mutate(null)
              }}
            >
              Remove invitation link
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
