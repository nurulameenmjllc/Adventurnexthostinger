import { Link } from 'react-router'

export function SocialEvents() {
  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <p className="text-center text-[14px] text-muted">
        Social Events has been removed from the Schedule menu.
        <br />
        <Link to="/schedule" className="text-accent font-medium hover:underline">Go to Schedule</Link>
      </p>
    </div>
  )
}
