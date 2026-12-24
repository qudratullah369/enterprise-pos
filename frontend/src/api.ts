export interface Branch {
  id: string; code: string; name: string; address?: string | null; phone?: string | null
  currencyCode: string; currencySymbol: string; taxProfileId?: string | null; isActive: boolean
}
export type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'INVENTORY' | 'ACCOUNTANT'
export interface User {
  id: string; email: string; firstName: string; lastName: string; role: Role; branchId: string | null
}
export interface Product {
  id: string; sku: string; barcode?: string | null; name: string; unit: string
  sellingPrice: number | string; costPrice: number | string; taxRate: number | string
  effectiveTaxRate: number | string; taxInclusive: boolean; taxProfileId?: string | null
  trackInventory: boolean; quantityOnHand: number | string; reorderLevel: number
  categoryId?: string | null; category?: { id: string; name: string } | null
  branchId?: string | null; isActive: boolean
}
export interface CashRegister {
  id: string; openingFloat: string; openedAt: string; expectedCash?: string | null; difference?: string | null
  branch: { id: string; code: string; name: string }
}

export class ApiError extends Error {
  status: number
  code?: string
  /** The server could not be reached, so the request may not have arrived */
  network: boolean
  constructor(message: string, status = 0, code?: string) {
    super(message)
    this.status = status
    this.code = code
    this.network = status === 0
  }
}

let onSignedOut = () => {}
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn }

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const token = localStorage.getItem('token')
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new ApiError('Cannot reach the server')
  }
  if (res.ok) return res
  const json = await res.json().catch(() => null)
  // A proxy answers with its own page when the POS server is down
  if (!json) throw new ApiError('Cannot reach the server')
  if (res.status === 401 && token && path !== '/auth/login') onSignedOut()
  const fields = json.details && !json.details.code
    ? Object.entries(json.details as Record<string, string[]>).map(([k, v]) => `${k}: ${[v].flat()[0]}`).join(' · ')
    : ''
  throw new ApiError(fields || json.message || 'Request failed', res.status, json.details?.code)
}

const json = async (method: string, path: string, body?: unknown) => (await (await send(method, path, body)).json()).data

export const api = {
  get: (path: string, query: Record<string, string | number | undefined | null> = {}) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
    return json('GET', q.size ? `${path}?${q}` : path)
  },
  post: (path: string, body: unknown = {}) => json('POST', path, body),
  patch: (path: string, body: unknown) => json('PATCH', path, body),
  async download(path: string, filename: string) {
    const url = URL.createObjectURL(await (await send('GET', path)).blob())
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

/** Today in this computer's time zone */
export const today = () => new Date().toLocaleDateString('en-CA')
export const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong')
export const newRef = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
