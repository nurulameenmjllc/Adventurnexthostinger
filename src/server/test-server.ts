// Shared helpers for the Node integration tests (smoke and move). Both boot
// the bundled server on a free port, so the wait and the port probe live here.
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

export interface TestServer {
  baseUrl: string
  log: () => string
  stop: () => void
}

export async function startServer(
  bundle: string,
  root: string,
  env: Record<string, string>,
  /** Settings to leave unset, as an operator who set none would. */
  unset: string[] = [],
): Promise<TestServer> {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  let log = ''
  let exited = false
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_ORIGIN: baseUrl,
    ...env,
  }
  for (const name of unset) delete childEnv[name]
  const child = spawn(process.execPath, [bundle], {
    cwd: root,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.on('data', (chunk: Uint8Array) => {
    log += new TextDecoder().decode(chunk)
  })
  child.stderr?.on('data', (chunk: Uint8Array) => {
    log += new TextDecoder().decode(chunk)
  })
  child.on('exit', () => {
    exited = true
  })
  child.on('error', () => {
    exited = true
  })
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (exited) throw new Error(`server exited early\n${log}`)
    try {
      const response = await fetch(`${baseUrl}/api/health?deep=1`)
      if (response.ok) {
        return {
          baseUrl,
          log: () => log,
          stop: () => {
            try {
              child.kill('SIGTERM')
            } catch {
              // Already gone.
            }
          },
        }
      }
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`server did not answer the health check in time\n${log}`)
}
