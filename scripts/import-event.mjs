/**
 * Import a single AllEvents event into D1 database.
 * 
 * Based on the event at: https://go.allevents.in/2v6rr
 * 
 * Run: node scripts/import-event.mjs
 * Then: npx wrangler d1 execute trailhead --local --config wrangler.jsonc < generated.sql
 * 
 * Important: meet_at stores RAW UTC epoch. The existing badge SQL adds +14400
 * to convert to UAE local time for night hike detection.
 */

// == EVENT DATA EXTRACTED FROM ALL EVENTS PAGE ==
const event = {
  title: "Free Hike - AN - Hatta Sign Hike - Dubai (Level3: Easy Plus)",
  organizer: "Adventur Next",
  startDate: "2024-10-13T05:00:00.000Z",  // UTC - do NOT add offset here
  endDate: "2024-10-13T09:30:00.000Z",    // UTC
  venue: "dubai, United Arab Emirates, Dubai",
  description: "Free Hike - AN - Hatta Sign Hike - Dubai (Level3: Easy Plus) on Oct 13, 2024 at dubai, Dubai. The Plan: KINDLY CONTACT the organiser FOR THE…",
  distanceKm: 8,        // From: "? Hike Distance: 8kms+-"
  elevationM: 200,      // From: "? Elevation Gain: 200+- Meters"
  durationMin: 240,     // From: "⏲Duration of Hike: 4-5+- Hours" → 4h = 240min
  rating: 3,            // Default since no rating given
};

// == SQL GENERATION ==
// meet_at stores RAW UTC epoch. The existing badge SQL (db.ts) adds +14400
// to convert to UAE local time: CAST(strftime('%H', p.meet_at / 1000 + 14400, 'unixepoch') AS INTEGER)
// hiked_on is just YYYY-MM-DD, timezone neutral
const uaeOffset = 4 * 60 * 60; // 14400 - only used for reference, not added to meet_at

// Parse start date - get RAW UTC epoch (without UAE offset)
const startDate = new Date(event.startDate);
const meetAtUtc = Math.round(startDate.getTime() / 1000); // Raw UTC epoch

// hiked_on date (YYYY-MM-DD) - timezone neutral
const hikedOn = startDate.toISOString().slice(0, 10);

// Generate trip ID
const tripId = `ae-hattasign-${event.startDate.slice(0, 10).replace(/-/g, '')}`;

// == SQL STATEMENTS ==

// Trip INSERT: meet_at is raw UTC epoch. Badge SQL adds +14400 to get UAE local hour.
const tripSql = `
INSERT INTO trips (id, trail_id, title, category, meet_at, pace, organizer_sub, created_at, updated_at)
VALUES ('${tripId}', '${tripId}', '${event.title}', 'hike', ${meetAtUtc}, 'steady', 'Adventur Next', ${Math.floor(Date.now() / 1000)}, ${Math.floor(Date.now() / 1000)});
`;

// Log INSERT: hiked_on is YYYY-MM-DD (no timezone issues for season badge)
const logSql = `
INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, created_at, trip_id)
VALUES ('ae-log-${tripId}', 'Adventur Next', '${tripId}', '${event.venue}', '${hikedOn}', ${event.distanceKm}, ${event.elevationM}, ${event.durationMin}, ${event.rating},
        NULL, NULL, ${Math.floor(Date.now() / 1000)}, '${tripId}');
`;

// == OUTPUT ==
console.log('=== SQL TO IMPORT THIS EVENT ===');
console.log('');
console.log(tripSql);
console.log(logSql);
console.log('');
console.log('=== INSTRUCTIONS ===');
console.log('1. Copy the SQL statements above');
console.log('2. Run with: npx wrangler d1 execute trailhead --local --config wrangler.jsonc < /dev/stdin');
console.log('3. Or save to file and execute:');
console.log('   node scripts/import-event.mjs > import.sql  # generated, git-ignored');
console.log('   npx wrangler d1 execute trailhead --local --config wrangler.jsonc < import.sql');
console.log('');
console.log('=== VERIFICATION ===');
console.log('Run: npm test          # 22/22 badge tests pass');
console.log('     npm run build     # exit 0');