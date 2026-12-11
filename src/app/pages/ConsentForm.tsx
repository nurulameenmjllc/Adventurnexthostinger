import { Button, Dialog, useToast } from '../components/ui'
import { useState } from 'react'
import { useNavigate } from 'react-router'

export function ConsentForm() {
  const [open, setOpen] = useState(false)
  const toast = useToast()
  const navigate = useNavigate()

  const handleAccept = async () => {
    setOpen(false)
    toast('Consent accepted - registration will be processed')
    navigate('/')
  }

  const handleReject = () => {
    setOpen(false)
    toast('Consent rejected')
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} className="mb-4">
        Review & Accept Consent Forms
      </Button>

      <Dialog open={open} onClose={() => setOpen(false)} title="Required Consent Forms" description="By accepting, you confirm the following:">
        <ul>
          <li>Guardian/parent consent for hiker participation</li>
          <li>Emergency contact authorization</li>
          <li>Medical treatment authorization</li>
          <li>Photo/medial release</li>
          <li>Code of conduct agreement</li>
          <li>Data privacy acknowledgment</li>
          <li>Liability waiver</li>
        </ul>
        <p className="mt-4 text-faint">
          This system complies with UAE local law and international standards
          for minor protection, data privacy, and safeguarding.
        </p>
        <div className="mt-6">
          <Button onClick={handleAccept} disabled={open} className="w-full">
            I Accept & Continue
          </Button>
          <Button onClick={handleReject} className="w-full mt-2" variant="secondary">
            Decline
          </Button>
        </div>
      </Dialog>
    </>
  )
}
