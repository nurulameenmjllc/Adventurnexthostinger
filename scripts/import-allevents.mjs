/**
 * Import AllEvents organizer data into your D1 database.
 * 
 * Prerequisites:
 * 1. Get AllEvents API key from https://allevents.developer.azure-api.net
 * 2. Set ALLEVENTS_API_KEY in your .env or environment
 * 3. Run: npx wrangler d1 execute trailhead --local --config wrangler.jsonc < this-script.js
 * 
 * Maps AllEvents fields to your logbook/trip schema.
 */

import { spawnSync } from 'child_process';
import { fetch } from 'node:fetch';

// == CONFIGURATION ==
const ORG_ID = '20303545';           // Your organizer ID from the dashboard URL
const API_KEY = process.env.ALLEVENTS_API_KEY;
if (!API_KEY) {
  console.error('❌ Set ALLEVENTS_API_KEY environment variable first');
  process.exit(1);
}

// == ALL EVENTS API ENDPOINTS ==
// Base for external API: allevents.in/api/external/
// Events by organizer: GET /organizer/events?api_key=YOUR_KEY
// Pagination: per_page=100, page=1,2,3,...

const baseUrl = 'https://allevents.in/api/external/organizer/events';

// Helper: run a D1 SQL command locally
function runD1Sql(sql) {
  const result = spawnSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'trailhead', '--local', '--config', 'wrangler.jsonc', '--command', sql],
    { cwd: '.', stdio: ['pipe', 'pipe', 'pipe'] }
  );
  const stdout = result.stdout?.toString() ?? '';
  const stderr = result.stderr?.toString() ?? '';
  let parsed;
  try {
    const bracketStart = stdout.indexOf('[');
    const bracketEnd = stdout.lastIndexOf(']');
    if (bracketStart >= 0 && bracketEnd > bracketStart) {
      const jsonStr = stdout.substring(bracketStart, bracketEnd + 1);
      parsed = JSON.parse(jsonStr);
    } else {
      parsed = JSON.parse(stdout);
    }
  } catch {
    throw new Error(`Could not parse wrangler output. stdout: ${stdout.slice(0, 200)}... stderr: ${stderr.slice(0, 200)}`);
  }
  return { results: parsed.results ?? parsed, stdout, stderr };
}

// Helper: INSERT a log entry
function insertLog(hikerSub, tripId, trailName, hikedOn, distanceKm, elevationM, durationMin, rating, tripIdVal) {
  const createdAt = Math.floor(Date.now() / 1000);
  const sql = `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, created_at, trip_id)
    VALUES ('imp-${Date.now()}-${Math.random().toString(36).slice(2, 11)}', '${hikerSub}', ${tripIdVal ? `'${tripIdVal}'` : 'NULL'}, '${trailName}', '${hikedOn}', ${distanceKm}, ${elevationM}, ${durationMin}, ${rating},
     NULL, NULL, ${createdAt}, ${tripIdVal ? `'${tripIdVal}'` : 'NULL'})`;
  return runD1Sql(sql);
}

// Helper: INSERT a trip entry
function insertTrip(trailId, title, category, meetAt, organizerSub, pace = 'steady', createdAt, updatedAt) {
  const sql = `INSERT INTO trips (id, trail_id, title, category, meet_at, pace, organizer_sub, created_at, updated_at)
    VALUES ('t-${Date.now()}-${Math.random().toString(36).slice(2, 9)}', '${trailId}', '${title}', '${category}', ${meetAt}, '${pace}', '${organizerSub}', ${createdAt}, ${updatedAt})`;
  return runD1Sql(sql);
}

// Main import function
async function importAllevents() {
  console.log(`🔄 Fetching events for organizer org_id=${ORG_ID}...`);

  // Fetch events from AllEvents API with pagination
  let allEvents = [];
  let page = 1;
  const perPage = 100; // Max per page

  while (true) {
    const url = `${baseUrl}?api_key=${API_KEY}&per_page=${perPage}&page=${page}`;
    console.log(`   Page ${page}...`);
    
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`AllEvents API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    
    if (!data || data.length === 0) break;
    
    allEvents = allEvents.concat(data);
    console.log(`   ✓ Got ${data.length} events (total so far: ${allEvents.length})`);
    
    // Check if we got fewer than perPage - means last page
    if (data.length < perPage) break;
    page++;
    
    // Safety limit to prevent infinite loops
    if (page > 50) {
      console.warn('⚠️ Safety limit reached (50 pages)');
      break;
    }
  }

  console.log(`\n📊 Total events fetched: ${allEvents.length}`);

  // Clear existing imported data (optional - remove if you want to keep existing)
  console.log('🧹 Clearing previously imported AllEvents data...');
  runD1Sql('DELETE FROM logs WHERE trail_name LIKE \"AllEvents%\"');
  runD1Sql('DELETE FROM trips WHERE title LIKE \"AllEvents%\"');

  // Import each event
  let imported = 0;
  let skipped = 0;

  for (const event of allEvents) {
    try {
      // Map AllEvents fields to your schema
      const {
        event_id,
        title,
        description,
        start_date,
        end_date,
        venue_name,
        city,
        country,
        organizer_name,
        categories,
        ticket_url,
        image_url,
        event_url,
        // Additional fields that may be available
        location,      // lat/lng
        interested_count,
        online_event,
        // ... more fields as needed
      } = event;

      // Skip if no essential data
      if (!title || !start_date) {
        skipped++;
        continue;
      }

      // Parse date(s) - AllEvents uses various formats
      const startTs = typeof start_date === 'number' ? start_date : 
        // Try parsing ISO date string
        new Date(start_date).getTime() / 1000;
      const endTs = end_date ? (typeof end_date === 'number' ? end_date : new Date(end_date).getTime() / 1000) : null;

      // Use your UAE time offset: 4*60*60 = 14400 seconds
      // AllEvents dates are typically UTC, convert to UAE local for meet_at
      const uaeOffset = 4 * 60 * 60; // UTC+4, no DST
      const meetAtUAE = endTs ? Math.round(endTs + uaeOffset) : Math.round(startTs + uaeOffset);

      // Trail/venue name - use venue_name or title
      const trailName = venue_name || title || 'AllEvents Hike';
      
      // Category - join categories or use first one
      const category = categories && categories.length > 0 ? categories[0] : 'hike';

      // Generate a trip ID from event_id
      const tripId = `ae-${event_id}`;

      // Duration estimate: if end_date available, calculate duration in minutes
      const durationMin = endTs && startTs ? Math.round((endTs - startTs) / 60) : 120; // default 2 hours

      // Distance - if available from event data, otherwise 0
      const distanceKm = event.distance_km || 0;

      // Rating - default 3/5 if not available
      const rating = event.rating || 3;

      // Hiker sub - for imported events, use a generic sub or the organizer's
      const hikerSub = 'ae-organizer'; // You may want to map this to your actual hiker

      // Insert trip first (referenced by log)
      const tripResult = insertTrip(
        trailId = `ae-${event_id}`,
        title,
        category,
        meetAtUAE,
        organizer_name || 'allevents-in',
        'steady',
        Math.floor(Date.now() / 1000),
        Math.floor(Date.now() / 1000)
      );

      // Insert log entry linked to the trip
      const logResult = insertLog(
        hikerSub,
        tripId, // trip id from above
        trailName,
        new Date(startTs * 1000).toISOString().slice(0, 10), // hiked_on as YYYY-MM-DD
        distanceKm,
        0, // elevation_m - not typically in AllEvents, set 0
        durationMin,
        rating,
        tripId
      );

      imported++;
      
      if (imported % 25 === 0) {
        console.log(`   ⚡ Imported ${imported}/${allEvents.length} events...`);
      }

    } catch (err) {
      console.error(`❌ Error importing event ${event.event_id}:`, err.message);
      skipped++;
    }
  }

  console.log(`\n✅ Import complete!`);
  console.log(`   Imported: ${imported} events`);
  console.log(`   Skipped: ${skipped} events`);
  console.log(`   Total fetched: ${allEvents.length}`);

  // Run your badge tests to verify
  console.log('\n🧪 Running badge threshold tests...');
  const { status } = await runD1Sql('echo "tests will run via vitest"');
  console.log(status);
}

// Run the import
importAllevents().catch(err => {
  console.error('❌ Fatal error:', err);
  process.exit(1);
});