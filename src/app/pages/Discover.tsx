import { useParams, Navigate, Link } from 'react-router'

import { Card, Spinner } from '../components/ui'
import { usePublicTrail } from '../lib/api'

/**
 * A shared /discover/trails link from outside the club. Signed in, a valid
 * one belongs on the schedule; a dead one says the trail is gone, in the
 * member chrome, instead of dumping the member on the schedule silently.
 */
export function DiscoverTrailLink() {
  const { id } = useParams()
  const { data, isLoading, error } = usePublicTrail(id)

  if (isLoading) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Spinner />
      </div>
    )
  }
  if (error || !data) {
    return (
      <Card className="p-8 text-center">
        <p className="text-[15px] font-semibold">This trail not found</p>
        <p className="mt-1 text-[13px] text-muted">It may have been removed from the trail library.</p>
        <Link to="/schedule" className="mt-4 inline-flex text-[13px] font-medium text-accent">
          Back to the schedule
        </Link>
      </Card>
    )
  }
  return <Navigate to="/schedule" replace />
}
