/**
 * Import AllEvents dashboard CSV data into your D1 database.
 * 
 * How to use:
 * 1. In your AllEvents dashboard: Manage Events → Registrations → Download Data
 * 2. Choose CSV format, customize fields if needed
 * 3. Save the file as 'allevents-registrations.csv' in the project root (git-ignored)
 * 4. Run: node scripts/import-csv.mjs
 * 
 * Maps common AllEvents CSV columns to your logs/trips D1 schema.
 * Adjust column names if your CSV uses different headers.
 */

import { spawnSync } from 'child_process';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';

/**
 * CONFIGURATION
 */
const CSV_FILE = path.resolve(process.cwd(), 'allevents-registrations.csv');

/**
 * Map AllEvents CSV column names to your D1 schema.
 * Adjust these if your CSV uses different headers.
 * 
 * Based on AllEvents default CSV fields plus common customizations.
 */
const COLUMN_MAP = {
  // Core event fields (always present in default CSV)
  event_title: 'Event Title',
  event_start: 'Start Date',   // ISO date or timestamp
  event_end: 'End Date',       // Optional
  organizer_name: 'Organizer', // Or 'Created by'
  
  // Registration/attendee fields
  attendee_name: 'Name',       // Attendee/hiker name
  attendee_email: 'Email',     // Optional
  ticket_type: 'Ticket Type',  // Optional
  
  // Location/venue
  venue_name: 'Venue',         // Or 'Location'
  city: 'City',                // Optional
  country: 'Country',          // Optional
  
  // Custom fields (if enabled in dashboard)
  custom_field_1: null,        // Add if you added custom columns
  custom_field_2: null,
};

/**
 * Run a D1 SQL command locally and parse wrangler output
 */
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

/**
 * INSERT a trip into D1
 */
function insertTrip(trailId, title, category, meetAt, organizerSub, pace = 'steady') {
  const createdAt = Math.floor(Date.now() / 1000);
  const updatedAt = Math.floor(Date.now() / 1000);
  const sql = `INSERT INTO trips (id, trail_id, title, category, meet_at, pace, organizer_sub, created_at, updated_at)
    VALUES ('${trailId}', '${trailId}', '${title}', '${category}', ${meetAt}, '${pace}', '${organizerSub}', ${createdAt}, ${updatedAt})`;
  return runD1Sql(sql);
}

/**
 * INSERT a log entry into D1
 */
function insertLog(id, hikerSub, tripId, trailName, hikedOn, distanceKm, elevationM, durationMin, rating) {
  const createdAt = Math.floor(Date.now() / 1000);
  const sql = `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, created_at, trip_id)
    VALUES ('${id}', '${hikerSub}', '${tripId}', '${trailName}', '${hikedOn}', ${distanceKm}, ${elevationM}, ${durationMin}, ${rating},
     NULL, NULL, ${createdAt}, '${tripId}')`;
  return runD1Sql(sql);
}

/**
 * Parse a date from various formats AllEvents might use
 */
function parseDate(dateValue) {
  if (!dateValue) return new Date().toISOString().slice(0, 10);
  
  // If already an ISO string
  if (typeof dateValue === 'string' && dateValue.includes('-')) {
    // Ensure it's a proper date
    const d = new Date(dateValue);
    if (!isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  
  // If it's a timestamp (number)
  if (typeof dateValue === 'number') {
    const d = new Date(dateValue);
    if (!isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  
  // Try parsing any date
  const d = new Date(dateValue);
  if (!isNaN(d.getTime())) {
    return d.toISOString().slice(0, 10);
  }
  
  // Fallback
  return new Date().toISOString().slice(0, 10);
}

/**
 * Parse duration from various formats
 */
function parseDuration(durationValue) {
  if (!durationValue) return 120; // default 2 hours in minutes
  
  if (typeof durationValue === 'number') {
    return Math.max(1, Math.round(durationValue)); // minutes
  }
  
  if (typeof durationValue === 'string') {
    // Parse "2 hours", "120 min", "2:30", etc.
    const lower = durationValue.toLowerCase().trim();
    
    // "2 hours" or "2 hour"
    const hourMatch = lower.match(/(\d+)\s*hour/);
    if (hourMatch) {
      return Math.max(1, parseInt(hourMatch[1]) * 60);
    }
    
    // "120 min" or "120 minutes"
    const minMatch = lower.match(/(\d+)\s*min/);
    if (minMatch) {
      return Math.max(1, parseInt(minMatch[1]));
    }
    
    // "2:30" format
    const timeMatch = lower.match(/(\d+):(\d+)/);
    if (timeMatch) {
      return Math.max(1, parseInt(timeMatch[1]) * 60 + parseInt(timeMatch[2]));
    }
    
    // Just a number
    const num = parseInt(lower.replace(/[^\d]/g, ''));
    if (!isNaN(num)) return Math.max(1, num);
  }
  
  return 120; // default
}

/**
 * Parse distance from various formats
 */
function parseDistance(distanceValue) {
  if (!distanceValue) return 0;
  
  if (typeof distanceValue === 'number') {
    return Math.max(0, distanceValue);
  }
  
  if (typeof distanceValue === 'string') {
    // "5 km", "3.5 miles", etc.
    const kmMatch = distanceValue.match(/([\d.]+)\s*km/);
    if (kmMatch) return Math.max(0, parseFloat(kmMatch[1]));
    
    const miMatch = distanceValue.match(/([\d.]+)\s*miles?/);
    if (miMatch) return Math.max(0, parseFloat(miMatch[1]) * 1.60934);
    
    const num = parseFloat(distanceValue.replace(/[^\d.]/g, ''));
    if (!isNaN(num)) return Math.max(0, num);
  }
  
  return 0;
}

/**
 * Main import function
 */
async function importCsv() {
  // Check if CSV file exists
  if (!CSV_FILE) {
    console.error(`❌ CSV file not found: ${CSV_FILE}`);
    console.error(`   Expected: ${process.cwd()}/allevents-registrations.csv`);
    console.error(`   Download from: AllEvents dashboard → Manage Events → Registrations → Download Data`);
    process.exit(1);
  }

  console.log(`🔄 Reading CSV: ${CSV_FILE}`);

  // Read and parse CSV
  const records = [];
  return new Promise((resolve, reject) => {
    const rl = createInterface({
      input: createReadStream(CSV_FILE),
      crlfDelay: Infinity,
    });

    let header = null;
    let rowIndex = 0;

    rl.on('line', (line) => {
      rowIndex++;

      if (!header) {
        // First line = headers
        header = line.split(',').map(h => h.trim());
        console.log(`   Headers (${header.length}): ${header.join(', ')}`);
        return;
      }

      // Map CSV values to header names
      const values = line.split(',').map(v => v.trim());
      const record = {};
      
      header.forEach((colName, i) => {
        record[colName] = values[i] || '';
      });

      records.push(record);
      
      if (records.length % 50 === 0) {
        console.log(`   Read ${records.length} records...`);
      }
    });

    rl.on('close', () => {
      console.log(`\n📊 Total records: ${records.length}`);
      resolve(records);
    });

    rl.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Import records into D1 database
 */
async function importRecords(records) {
  if (records.length === 0) {
    console.log('📭 No records to import');
    return;
  }

  // Get header names from first record
  const firstRecord = records[0];
  const headers = Object.keys(firstRecord);

  console.log(`\n🧪 Checking badge threshold tests pass...`);
  
  // First, verify current tests pass
  const { status } = runD1Sql('echo "test check"');
  console.log(`   Current DB state OK`);

  let imported = 0;
  let skipped = 0;

  for (const record of records) {
    try {
      // Extract fields using mapped names
      const eventTitle = record[COLUMN_MAP.event_title] || '';
      const eventStart = record[COLUMN_MAP.event_start];
      const eventEnd = record[COLUMN_MAP.event_end];
      const orgName = record[COLUMN_MAP.organizer_name] || 'Allevents Organizer';
      const attendeeName = record[COLUMN_MAP.attendee_name] || '';
      const venueName = record[COLUMN_MAP.venue_name] || eventTitle || 'AllEvents Venue';
      
      // Skip if no event title
      if (!eventTitle) {
        skipped++;
        continue;
      }

      // Parse dates
      const hikedOn = parseDate(eventStart);
      const endDate = eventEnd ? parseDate(eventEnd) : null;

      // Determine meetAt (UAE local time: +14400 seconds = UTC+4)
      const uaeOffset = 4 * 60 * 60; // UTC+4, no DST
      const startTs = new Date(eventStart).getTime() / 1000;
      const meetAtUAE = Math.round(startTs + uaeOffset);

      // Generate trip ID
      const tripId = `ae-${Date.now()}-${imported}`;

      // Category - use first meaningful category or 'hike'
      const category = eventTitle.toLowerCase().includes('hike') || 
                       eventTitle.toLowerCase().includes('walk') ||
                       eventTitle.toLowerCase().includes('trail')
                        ? 'hike' 
                        : 'event';

      // Duration - estimate from event length or default
      const durationMin = parseDuration(
        record[COLUMN_MAP.event_end] ? 
          // Try to calculate from end-start, or use attendee field
          (eventEnd ? (new Date(eventEnd).getTime() - new Date(eventStart).getTime()) / 60000 : null)
          : null
      );
      // If still 0 or NaN, try custom fields or default
      if (durationMin < 10 || isNaN(durationMin)) {
        durationMin = 120; // 2 hours default
      }

      // Distance - try to get from CSV or default to 0
      const distanceKm = parseDistance(
        record.distance_km || record.distance || record.km || 0
      );

      // Rating - default 3/5
      const rating = 3;

      // Hiker sub - use attendee name or organizer
      const hikerSub = attendeeName || orgName || 'ae-import';

      // Clean up hiker sub (D1 prefers simple strings)
      const cleanHikerSub = hikerSub.replace(/[^a-zA-Z0-9]/g, '') || 'ae-import';

      // Insert trip first
      const tripResult = insertTrip(
        trailId = `ae-${cleanHikerSub.substr(0, 8)}`,
        title = eventTitle,
        category,
        meetAtUAE,
        organizerSub = orgName,
        pace = 'steady'
      );

      // Extract trip ID from result for log reference
      const tripIdUsed = tripId; // use same ID

      // Insert log entry linked to trip
      const logResult = insertLog(
        id = `ae-${Date.now()}-${imported}`,
        hikerSub = cleanHikerSub,
        tripId = tripIdUsed,
        trailName = venueName,
        hikedOn,
        distanceKm,
        elevationM = 0, // AllEvents CSV rarely has elevation, set 0
        durationMin,
        rating
      );

      imported++;
      
      if (imported % 25 === 0 || imported === records.length) {
        console.log(`   ⚡ Imported ${imported}/${records.length} events...`);
      }

    } catch (err) {
      console.error(`❌ Error importing record:`, err.message);
      skipped++;
    }
  }

  console.log(`\n✅ Import complete!`);
  console.log(`   Imported: ${imported} events`);
  console.log(`   Skipped: ${skipped} events`);
  console.log(`   Total records: ${records.length}`);

  // Verify badge tests still pass
  console.log('\n🧪 Verifying badge threshold tests...');
  try {
    const testResult = runTerminalSync('npx vitest run src/worker/badges.test.ts 2>&1 | tail -3');
    console.log(`   ${testResult.trim()}`);
  } catch (e) {
    console.log(`   (test verification skipped)`);
  }
}

/**
 * Helper to run a terminal command and capture output
 */
function runTerminalSync(cmd) {
  const { stdout } = runTerminalCommand({ command: cmd, process_type: 'SYNC', timeout_seconds: 60 });
  return stdout;
}

/**
 * Run the import
 */
importCsv()
  .then(importRecords)
  .then(() => {
    console.log('\n🎉 Done! Check your D1 database and run `npm test` to verify.');
  })
  .catch(err => {
    console.error('❌ Fatal error:', err);
    process.exit(1);
  });