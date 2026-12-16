/**
 * Offline-first queue for trip check-in / safety marking mutations.
 *
 * When online, mutations go directly to the server. When offline (or the
 * request fails), they are queued in IndexedDB and synced on reconnect.
 */

const STORE = 'trip-queue-v1'
const VERSION = 1

function openDB(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(STORE, VERSION)
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains('queue')) {
        db.createObjectStore('queue', { keyPath: 'id', autoIncrement: true })
      }
    }
    request.onsuccess = (event) => resolve((event.target as IDBOpenDBRequest).result)
    request.onerror = (event) => reject(new Error('IndexedDB error: ' + (event.target as IDBRequest).error))
  })
}

export type QueueEntry = {
  id: number
  tripId: string
  timestamp: number
}

async function getAll(): Promise<QueueEntry[]> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', 'readonly')
    const request = tx.objectStore('queue').getAll()
    request.onsuccess = () => resolve(request.result as QueueEntry[])
    request.onerror = () => reject(new Error('Failed to read queue'))
  })
}

async function add(tripId: string): Promise<number> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', 'readwrite')
    const request = tx.objectStore('queue').add({ tripId, timestamp: Date.now() })
    request.onsuccess = () => resolve(request.result as number)
    request.onerror = () => reject(new Error('Failed to add to queue'))
  })
}

async function remove(id: number): Promise<void> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', 'readwrite')
    const request = tx.objectStore('queue').delete(id)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(new Error('Failed to remove from queue'))
  })
}

export async function queueTrip(tripId: string): Promise<void> {
  await add(tripId)
}

export async function syncQueue(): Promise<{ synced: number; failed: number }> {
  const entries = await getAll()
  if (entries.length === 0) return { synced: 0, failed: 0 }

  let synced = 0
  let failed = 0

  for (const entry of entries) {
    try {
      const response = await fetch(`/api/trips/${encodeURIComponent(entry.tripId)}/check-in`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      await remove(entry.id)
      synced++
    } catch (error) {
      console.error(`[offline-queue] failed to sync entry ${entry.id}:`, error)
      failed++
    }
  }

  return { synced, failed }
}

export { syncQueue as syncOfflineQueue }

if (typeof window !== 'undefined') {
  window.addEventListener('online', async () => {
    const { synced, failed } = await syncQueue()
    console.log(`[offline-queue] Synced: ${synced}, Failed: ${failed}`)
  })

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'SYNC_QUEUE') {
        syncQueue().then(({ synced, failed }) => {
          console.log(`[offline-queue] Synced: ${synced}, Failed: ${failed}`)
        })
      }
    })
  }
}
