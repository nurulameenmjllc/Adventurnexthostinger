// Drives one page through Browserless managed browsers instead of a local
// Chromium, so the check behaves the same on a laptop and on a machine with no
// browser installed. `playwright-core` is only the client: it connects over CDP
// and never downloads a browser binary.
//
// Usage: npm run browser:check -- https://example.com/
//
// The token comes from the environment (see .dev.vars.example) and is never
// printed: error text has it stripped before it reaches the log.
import { chromium } from 'playwright-core'

const token = (process.env.BROWSERLESS_TOKEN ?? '').trim()
const endpoint = (process.env.BROWSERLESS_ENDPOINT ?? 'wss://production-sfo.browserless.io').trim()
const target = process.argv[2] ?? 'https://example.com/'

if (!token) {
  console.error('BROWSERLESS_TOKEN is not set: copy it into .dev.vars (see .dev.vars.example) or export it.')
  process.exit(1)
}

function redact(text) {
  return String(text).split(token).join('<redacted>')
}

let browser
try {
  browser = await chromium.connectOverCDP(`${endpoint}?token=${encodeURIComponent(token)}`)
  const context = await browser.newContext()
  const page = await context.newPage()
  const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  const title = (await page.title()).trim()
  console.log(`${target} -> HTTP ${response?.status() ?? 'no response'} "${title}" via ${endpoint}`)

  // A 200 that is an error page, and a shell with no title, are both failures.
  if (!response?.ok()) {
    console.error(`expected a 2xx response from ${target}`)
    process.exitCode = 1
  } else if (!title) {
    console.error(`expected a non-empty <title> from ${target}`)
    process.exitCode = 1
  }
} catch (error) {
  console.error(`browser check failed: ${redact(error?.message ?? error)}`)
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
}