// Copies the newest daily backup off a Node host, so a lost data volume does
// not lose every copy.
//
// Usage:
//   node dist-server/copy-backup.mjs --to <folder> [--data-dir <folder>] [--with-media]
//
// The tool copies the newest backups/backup-<ISO timestamp>.json from the file
// folder into <folder>, keeping its name, so later runs add to the folder
// instead of replacing the copy. With --with-media it also copies
// backups/media/, the image copies a restore puts back. Settings: DATA_DIR and
// FILES_DIR, the same as the server. It exits non-zero when there is no backup
// yet or the copy is short, so a cron job can report a failure.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const USAGE = 'Usage: node dist-server/copy-backup.mjs --to <folder> [--data-dir <folder>] [--with-media]'

interface Args {
  /** Folder that receives the copy. */
  to: string
  /** Folder that holds the backups, beside the database and the uploads. */
  filesDir: string
  withMedia: boolean
}

export function parseArgs(argv: string[]): Args {
  let dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data')
  let to = ''
  let withMedia = false
  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--to') to = argv[++index] ?? ''
    else if (arg === '--data-dir') dataDir = argv[++index] ?? dataDir
    else if (arg === '--with-media') withMedia = true
    else throw new Error(`Unknown option: ${arg}\n${USAGE}`)
  }
  if (!to) throw new Error(`Missing --to <folder>\n${USAGE}`)
  return { to: resolve(to), filesDir: resolve(process.env.FILES_DIR ?? join(dataDir, 'files')), withMedia }
}

/** The newest backup file name. The ISO timestamp in the name sorts by time. */
export function newestBackup(backupsDir: string): string | null {
  if (!existsSync(backupsDir)) return null
  const names = readdirSync(backupsDir)
    .filter((name) => /^backup-.*\.json$/.test(name))
    .sort()
  return names.at(-1) ?? null
}

function copyFile(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, readFileSync(source))
}

/** Copies every file below a folder, keeping the folder shape. */
function copyTree(sourceDir: string, targetDir: string): number {
  let copied = 0
  for (const relativePath of readdirSync(sourceDir, { recursive: true })) {
    const source = join(sourceDir, relativePath)
    if (!statSync(source).isFile()) continue
    copyFile(source, join(targetDir, relativePath))
    copied += 1
  }
  return copied
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv)
  const backupsDir = join(args.filesDir, 'backups')
  const name = newestBackup(backupsDir)
  if (!name) throw new Error(`No backup in ${backupsDir}. The daily run writes one at 03:00 UTC.`)

  const source = join(backupsDir, name)
  const target = join(args.to, name)
  copyFile(source, target)

  const size = statSync(source).size
  if (statSync(target).size !== size) throw new Error(`Copy is short: ${target}`)
  console.log(`copied ${name} (${size} bytes) to ${target}`)

  if (!args.withMedia) return
  const media = join(backupsDir, 'media')
  if (!existsSync(media)) {
    console.log('no backups/media yet; the records are copied')
    return
  }
  const copied = copyTree(media, join(args.to, 'media'))
  console.log(`copied backups/media (${copied} file${copied === 1 ? '' : 's'}) to ${join(args.to, 'media')}`)
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
