import { Link } from 'react-router'

import { Button, Card } from '../components/ui'
import { usePublicView } from '../lib/publicView'

/**
 * The page for a path the app does not answer. The worker sends a real 404 with
 * the shell, so this is what a visitor sees instead of being bounced to the
 * schedule as though the link had worked.
 */
export function NotFound() {
  const publicView = usePublicView()
  return (
    <Card className="mx-auto mt-6 max-w-[520px] p-8 text-center">
      <p className="text-[15px] font-semibold">Page not found</p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
        The link may be broken, or the page may have moved.
      </p>
      <Link to={publicView ? '/schedule' : '/'} className="mt-4 inline-flex">
        <Button>{publicView ? 'Back to the schedule' : 'Back to home'}</Button>
      </Link>
    </Card>
  )
}
