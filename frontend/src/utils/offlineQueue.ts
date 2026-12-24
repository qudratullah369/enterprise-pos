/** Sales made while the server was away. They are sent again until the server takes them. */
import { api, ApiError, errorText } from '../api'
import { run } from './offlineDb'

export interface PendingSale {
  /** Also the sale's clientRef: the server stores each one only once */
  id: string
  payload: Record<string, unknown>
  createdAt: string
  attempts: number
  total?: string
  lastError?: string
}

export const enqueueSale = (clientRef: string, payload: Record<string, unknown>, total: string) =>
  run('pendingSales', 'readwrite', (s) =>
    s.put({ id: clientRef, payload, total, createdAt: new Date().toISOString(), attempts: 0 } satisfies PendingSale))

export const listPending = async (): Promise<PendingSale[]> =>
  (await run<PendingSale[]>('pendingSales', 'readonly', (s) => s.getAll())).sort((a, b) => a.createdAt.localeCompare(b.createdAt))

export const removePending = (id: string) => run('pendingSales', 'readwrite', (s) => s.delete(id))

let flushing: Promise<{ synced: number; failed: number }> | null = null

/** Sends the queue, oldest first. Stops at once when the server is still away. */
export function flushQueue() {
  flushing ??= (async () => {
    let synced = 0
    let failed = 0
    for (const item of await listPending()) {
      try {
        await api.post('/sales', { ...item.payload, clientRef: item.id, soldAt: item.createdAt })
        await removePending(item.id)
        synced++
      } catch (err) {
        if (err instanceof ApiError && (err.network || err.status === 401)) break
        failed++
        await run('pendingSales', 'readwrite', (s) => s.put({ ...item, attempts: item.attempts + 1, lastError: errorText(err) }))
      }
    }
    return { synced, failed }
  })().finally(() => { flushing = null })
  return flushing
}
