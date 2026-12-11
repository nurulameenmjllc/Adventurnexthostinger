-- Preview only: SELECT the trips that still carry the stale 'allowed' default.
-- These rows predate the under-18 choice being introduced, so nobody deliberately
-- opted in. They already read as null (unset) on the UI, but the source value is
-- wrong and any re-import or direct DB read would re-surface the assumption.
SELECT
  id,
  title,
  organizer_sub,
  meet_at,
  under_18,
  created_at,
  updated_at
FROM trips
WHERE under_18 = 'allowed'
ORDER BY meet_at DESC
