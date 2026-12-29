/**
 * SQL for a verified group-hike attendance mark. A mark counts when the
 * organiser completed the trip, or when an admin approved the attendance
 * verification request for the same member and trip.
 */
export const approvedAttendanceTripSql = (tripAlias: string, attendanceAlias: string) => `(
  ${tripAlias}.completed_at IS NOT NULL
  OR EXISTS (
    SELECT 1 FROM ascent_claims c
    WHERE c.trip_id = ${tripAlias}.id AND c.hiker_sub = ${attendanceAlias}.hiker_sub
      AND c.request_type = 'attendance_verification'
      AND c.status IN ('accepted', 'approved')
  )
)`
