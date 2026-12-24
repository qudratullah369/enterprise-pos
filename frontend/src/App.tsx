import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { api, ApiError, errorText, setSignedOutHandler, type Branch, type CashRegister, type Product, type Role, type User } from './api'
import { Button, Field, FormModal, Modal, when, type Ctx } from './ui'
import { flushQueue, listPending, removePending, type PendingSale } from './utils/offlineQueue'
import Terminal from './pages/Terminal'
import Sales from './pages/Sales'
import Products from './pages/Products'
import Purchases from './pages/Purchases'
import Contacts from './pages/Contacts'
import Settings from './pages/Settings'
import { Dashboard, Reports } from './pages/Overview'
import Receipt, { type ReceiptData } from './pages/Receipt'

const VIEWS = {
  pos: { label: 'Terminal', roles: ['ADMIN', 'MANAGER', 'CASHIER'] },
  dashboard: { label: 'Dashboard', roles: ['ADMIN', 'MANAGER', 'ACCOUNTANT', 'CASHIER'] },
  sales: { label: 'Sales', roles: ['ADMIN', 'MANAGER', 'CASHIER', 'ACCOUNTANT'] },
  products: { label: 'Products', roles: ['ADMIN', 'MANAGER', 'INVENTORY', 'CASHIER'] },
  purchases: { label: 'Purchases', roles: ['ADMIN', 'MANAGER', 'INVENTORY'] },
  contacts: { label: 'Contacts', roles: ['ADMIN', 'MANAGER', 'CASHIER', 'INVENTORY'] },
  reports: { label: 'Reports', roles: ['ADMIN', 'MANAGER', 'ACCOUNTANT'] },
  settings: { label: 'Settings', roles: ['ADMIN'] },
} satisfies Record<string, { label: string; roles: Role[] }>
type View = keyof typeof VIEWS
const viewsFor = (role: Role) => (Object.keys(VIEWS) as View[]).filter((v) => (VIEWS[v].roles as Role[]).includes(role))

/** Last known user, branches and register, so a till can open while the server is away */
const remember = (key: string, value: unknown) => localStorage.setItem(`pos.${key}`, JSON.stringify(value))
const recall = <T,>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(`pos.${key}`) ?? 'null') as T | null
  } catch {
    return null
  }
}
const forget = () => {
  localStorage.removeItem('token')
  for (const k of ['user', 'branches', 'register']) localStorage.removeItem(`pos.${k}`)
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [message, setMessage] = useState('')

  const signedOut = useCallback((why = '') => {
    forget()
    setUser(null)
    setMessage(why)
  }, [])

  useEffect(() => {
    setSignedOutHandler(() => signedOut('Your session has ended. Please sign in again.'))
    if (!localStorage.getItem('token')) return setReady(true)
    api.get('/auth/me')
      .then((u: User) => { remember('user', u); setUser(u) })
      .catch((err) => { if (err instanceof ApiError && err.network) setUser(recall<User>('user')) })
      .finally(() => setReady(true))
  }, [signedOut])

  if (!ready) return <p className="p-10 text-center text-slate-400">Loading…</p>
  if (!user) {
    return <SignIn message={message} onSignedIn={(token, u) => { localStorage.setItem('token', token); remember('user', u); setMessage(''); setUser(u) }} />
  }
  return <Shell key={user.id} user={user} onSignOut={() => signedOut()} />
}

function SignIn({ message, onSignedIn }: { message: string; onSignedIn: (token: string, user: User) => void }) {
  const [setup, setSetup] = useState(false)
  const [forgot, setForgot] = useState(false)
  const [code, setCode] = useState('')
  const [saved, setSaved] = useState<{ token: string; user: User; recoveryCode: string } | null>(null)
  const [error, setError] = useState(message)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ email: '', password: '', shopName: '', firstName: '', phone: '', address: '', currencyCode: 'PKR', currencySymbol: 'Rs', taxRate: '0' })
  const text = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  useEffect(() => { api.get('/setup').then((d) => setSetup(d.needsSetup), (e) => setError(errorText(e))) }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { email, password, ...shop } = f
      const res = setup
        ? await api.post('/setup', { ...shop, email, password, taxRate: Number(shop.taxRate || 0) })
        : forgot
          ? await api.post('/auth/recover', { email, recoveryCode: code, newPassword: password })
          : await api.post('/auth/login', { email, password })
      // A new code must be written down before going on
      if (res.recoveryCode) setSaved(res)
      else onSignedIn(res.token, res.user)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const change = (to: boolean) => { setForgot(to); setError(''); setCode(''); setF({ ...f, password: '' }) }

  if (saved) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
        <div className="bg-white p-8 rounded-xl shadow-lg w-full max-w-md space-y-4">
          <h1 className="text-xl font-bold text-slate-800">Your recovery code</h1>
          <CodeBox code={saved.recoveryCode} />
          <Button variant="primary" className="w-full" onClick={() => onSignedIn(saved.token, saved.user)}>I have written it down</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <div className="bg-white p-8 rounded-xl shadow-lg w-full max-w-md">
        <h1 className="text-2xl font-bold text-slate-800 mb-1">Enterprise POS</h1>
        <p className="text-slate-500 mb-6 text-sm">{setup ? 'Welcome! Set up your shop and your own account.' : forgot ? 'Set a new password with your recovery code.' : 'Sign in to start'}</p>
        <form onSubmit={submit} className="space-y-4">
          {setup && (
            <>
              <Field label="Shop name" required {...text('shopName')} />
              <Field label="Shop address" {...text('address')} />
              <Field label="Shop phone" {...text('phone')} />
              <div className="grid grid-cols-3 gap-3">
                <Field label="Currency" required minLength={3} maxLength={3} {...text('currencyCode')} />
                <Field label="Symbol" required maxLength={5} {...text('currencySymbol')} />
                <Field label="Tax %" type="number" min="0" max="100" step="0.01" {...text('taxRate')} />
              </div>
              <Field label="Your name" required {...text('firstName')} />
            </>
          )}
          <Field label="Email" type="email" autoComplete="username" required {...text('email')} />
          {forgot && <Field label="Recovery code" required autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />}
          <Field key={forgot ? 'new' : 'old'} label={forgot ? 'New password' : 'Password'} type="password" autoComplete={setup || forgot ? 'new-password' : 'current-password'}
            minLength={setup || forgot ? 8 : undefined} hint={setup || forgot ? 'At least 8 characters. Keep it safe.' : undefined} required {...text('password')} />
          {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" disabled={busy}>{busy ? 'Please wait…' : setup ? 'Create my shop' : forgot ? 'Save new password' : 'Sign In'}</Button>
        </form>
        {!setup && (
          <div className="mt-4 text-center text-sm">
            <button type="button" className="text-blue-600 hover:underline" onClick={() => change(!forgot)}>{forgot ? 'Back to sign in' : 'Forgot password?'}</button>
            {forgot && <p className="text-xs text-slate-500 mt-2">No code? An admin can set your password under Settings. If you are the only admin, run reset-password.ps1 on the POS computer.</p>}
          </div>
        )}
      </div>
    </div>
  )
}

function Shell({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const views = viewsFor(user.role)
  const [view, setView] = useState<View>(views[0])
  const [branches, setBranches] = useState<Branch[]>(() => recall<Branch[]>('branches') ?? [])
  const [branchId, setBranchId] = useState(user.branchId ?? '')
  const [register, setRegister] = useState<CashRegister | null>(() => recall<CashRegister>('register'))
  const [cart, setCart] = useState<{ product: Product; qty: number }[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; saleId?: string } | null>(null)
  const [online, setOnline] = useState(true)
  const [pending, setPending] = useState<PendingSale[]>([])
  const [receipt, setReceipt] = useState<ReceiptData | null>(null)
  const [dialog, setDialog] = useState<'open' | 'close' | 'password' | 'recovery' | 'queue' | null>(null)
  const sells = views.includes('pos')

  const branch = branches.find((b) => b.id === branchId) ?? null
  const symbol = branch?.currencySymbol ?? ''
  const money = useCallback((v: unknown) => `${symbol} ${Number(v ?? 0).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim(), [symbol])
  const notify = useCallback((text: string) => { setError(''); setNotice({ text }) }, [])
  const fail = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.network) setOnline(false)
    setNotice(null)
    setError(errorText(err))
  }, [])
  const openReceipt = useCallback((id: string) => { api.get(`/receipts/${id}`).then(setReceipt, fail) }, [fail])
  const reloadBranches = useCallback(async () => {
    const items: Branch[] = (await api.get('/branches', { limit: 100 })).items
    remember('branches', items)
    setBranches(items)
    setBranchId((id) => id || items[0]?.id || '')
  }, [])
  const ctx: Ctx = useMemo(
    () => ({ user, branch, branches, money, notify, fail, openReceipt, reloadBranches }),
    [user, branch, branches, money, notify, fail, openReceipt, reloadBranches])

  /** Checks the server and sends waiting sales */
  const sync = useCallback(async () => {
    try {
      const { synced } = (await listPending()).length ? await flushQueue() : { synced: 0 }
      await fetch('/health', { signal: AbortSignal.timeout(5000) }).then((r) => { if (!r.ok) throw new Error('away') })
      setOnline(true)
      if (synced) notify(`${synced} saved ${synced === 1 ? 'sale was' : 'sales were'} sent to the server`)
    } catch {
      setOnline(false)
    }
    setPending(await listPending().catch(() => []))
  }, [notify])

  useEffect(() => {
    reloadBranches().catch(fail)
    api.get('/cash-registers/me/open').then((r) => { remember('register', r); setRegister(r) }, () => {})
    void sync()
    const timer = setInterval(sync, 20_000)
    const offline = () => setOnline(false)
    window.addEventListener('online', sync)
    window.addEventListener('offline', offline)
    return () => { clearInterval(timer); window.removeEventListener('online', sync); window.removeEventListener('offline', offline) }
  }, [reloadBranches, fail, sync])

  const registerChanged = (r: CashRegister | null) => { remember('register', r); setRegister(r); setDialog(null) }
  const signOut = () => {
    if (cart.length && !window.confirm('The cart is not empty. Sign out anyway?')) return
    onSignOut()
  }

  return (
    <div className="min-h-screen lg:h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-xl font-bold text-blue-600">POS</span>
          <nav className="flex flex-wrap gap-1">
            {views.map((v) => (
              <button key={v} type="button" aria-current={view === v ? 'page' : undefined} onClick={() => { setView(v); setError('') }}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium ${view === v ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100'}`}>
                {VIEWS[v].label}
              </button>
            ))}
          </nav>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button type="button" onClick={() => setDialog('queue')} disabled={!pending.length}
            className={`px-2 py-0.5 rounded-full font-medium ${online ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
            {online ? 'Online' : 'Offline'}{pending.length > 0 && ` · ${pending.length} waiting`}
          </button>
          {user.role === 'ADMIN' && branches.length > 1 && (
            <select aria-label="Branch" value={branchId} className="border border-slate-200 rounded-lg px-2 py-1 bg-white max-w-44"
              onChange={(e) => {
                if (cart.length && !window.confirm('Changing the branch empties the cart. Continue?')) return
                setCart([])
                setBranchId(e.target.value)
              }}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}
            </select>
          )}
          {sells && (register ? (
            <button type="button" onClick={() => setDialog('close')} className="bg-green-50 text-green-700 px-2.5 py-1 rounded-full font-medium hover:bg-green-100">
              Close register · {register.branch.code}
            </button>
          ) : (
            <button type="button" onClick={() => setDialog('open')} className="bg-amber-50 text-amber-700 px-2.5 py-1 rounded-full font-medium hover:bg-amber-100">Open Register</button>
          ))}
          <span className="text-slate-600">{user.firstName} · {user.role.toLowerCase()}</span>
          <button type="button" onClick={() => setDialog('password')} className="text-slate-500 hover:text-slate-800">Password</button>
          <button type="button" onClick={signOut} className="text-slate-500 hover:text-red-600">Logout</button>
        </div>
      </header>

      {error && (
        <div role="alert" className="bg-red-50 text-red-700 text-sm px-4 py-2 border-b border-red-100">
          {error}<button type="button" className="ml-3 underline" onClick={() => setError('')}>dismiss</button>
        </div>
      )}
      {notice && (
        <div role="status" className="bg-green-50 text-green-700 text-sm px-4 py-2 border-b border-green-100 flex flex-wrap gap-3">
          <span>{notice.text}</span>
          {notice.saleId && <button type="button" className="underline font-medium" onClick={() => openReceipt(notice.saleId!)}>Print Receipt</button>}
          <button type="button" className="underline" onClick={() => setNotice(null)}>dismiss</button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col lg:overflow-auto">
        {view === 'pos' && (
          <Terminal ctx={ctx} cart={cart} setCart={setCart} onQueued={() => { setOnline(false); void listPending().then(setPending) }}
            onSold={(saleId, invoice) => { setError(''); setNotice({ text: `Sale completed · Invoice ${invoice}`, saleId }) }} />
        )}
        {view === 'dashboard' && <Dashboard ctx={ctx} />}
        {view === 'sales' && <Sales ctx={ctx} />}
        {view === 'products' && <Products ctx={ctx} />}
        {view === 'purchases' && <Purchases ctx={ctx} />}
        {view === 'contacts' && <Contacts ctx={ctx} />}
        {view === 'reports' && <Reports ctx={ctx} />}
        {view === 'settings' && <Settings ctx={ctx} />}
      </div>

      {dialog === 'open' && <OpenRegister ctx={ctx} onClose={() => setDialog(null)} onDone={registerChanged} />}
      {dialog === 'close' && register && <CloseRegister ctx={ctx} register={register} onClose={() => setDialog(null)} onDone={() => registerChanged(null)} />}
      {dialog === 'password' && <ChangePassword ctx={ctx} onClose={() => setDialog(null)} onRecovery={() => setDialog('recovery')} />}
      {dialog === 'recovery' && <RecoveryCode onClose={() => setDialog(null)} />}
      {dialog === 'queue' && <Queue sales={pending} canDelete={user.role === 'ADMIN' || user.role === 'MANAGER'} onRetry={sync} onClose={() => setDialog(null)} />}
      {receipt && <Receipt ctx={ctx} receipt={receipt} onClose={() => setReceipt(null)} />}
    </div>
  )
}

function OpenRegister({ ctx, onClose, onDone }: { ctx: Ctx; onClose: () => void; onDone: (r: CashRegister) => void }) {
  const [amount, setAmount] = useState('')
  return (
    <FormModal title="Open Cash Register" submit="Open" onClose={onClose}
      onSubmit={async () => { onDone(await api.post('/cash-registers/open', { branchId: ctx.branch?.id, openingFloat: Number(amount) })); ctx.notify('Cash register opened') }}>
      <Field label="Cash in the drawer now" type="number" min="0" step="0.01" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
    </FormModal>
  )
}

function CloseRegister({ ctx, register, onClose, onDone }: { ctx: Ctx; register: CashRegister; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState('')
  return (
    <FormModal title="Close Cash Register" submit="Close register" danger onClose={onClose}
      onSubmit={async () => {
        const r: CashRegister = await api.post(`/cash-registers/${register.id}/close`, { closingCash: Number(amount) })
        const diff = Number(r.difference)
        ctx.notify(`Register closed. Expected ${ctx.money(r.expectedCash)}, counted ${ctx.money(amount)}: ${diff === 0 ? 'correct' : `${ctx.money(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}`}.`)
        onDone()
      }}>
      <p className="text-xs text-slate-500">Opened {when(register.openedAt)}</p>
      <Field label="Count the cash in the drawer" type="number" min="0" step="0.01" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
    </FormModal>
  )
}

function CodeBox({ code }: { code: string }) {
  return (
    <>
      <p data-testid="recovery-code" className="font-mono text-xl text-center tracking-wider bg-amber-50 border border-amber-200 rounded-lg py-3 select-all">{code}</p>
      <p className="text-sm text-slate-600">Write it on paper and keep it safe, away from the till. With it you can set a new password if you forget yours. It is shown only now, and anyone who has it can take over your account.</p>
    </>
  )
}

function RecoveryCode({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [code, setCode] = useState('')
  if (code) {
    return (
      <Modal title="Your recovery code" onClose={onClose}>
        <div className="space-y-3"><CodeBox code={code} /><Button variant="primary" className="w-full" onClick={onClose}>I have written it down</Button></div>
      </Modal>
    )
  }
  return (
    <FormModal title="New recovery code" submit="Make code" onClose={onClose}
      onSubmit={async () => setCode((await api.post('/auth/recovery-code', { currentPassword: current })).recoveryCode)}>
      <p className="text-sm text-slate-600">An older code stops working.</p>
      <Field label="Current password" type="password" autoComplete="current-password" required autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />
    </FormModal>
  )
}

function ChangePassword({ ctx, onClose, onRecovery }: { ctx: Ctx; onClose: () => void; onRecovery: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  return (
    <FormModal title="Change password" submit="Save" onClose={onClose}
      onSubmit={async () => {
        const { token } = await api.post('/auth/change-password', { currentPassword: current, newPassword: next })
        localStorage.setItem('token', token)
        ctx.notify('Password changed. Other devices are signed out.')
        onClose()
      }}>
      <Field label="Current password" type="password" autoComplete="current-password" required autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />
      <Field label="New password" type="password" autoComplete="new-password" minLength={8} required hint="At least 8 characters" value={next} onChange={(e) => setNext(e.target.value)} />
      {ctx.user.role === 'ADMIN' && (
        <button type="button" className="text-sm text-blue-600 hover:underline" onClick={onRecovery}>Make a recovery code, for when you forget your password</button>
      )}
    </FormModal>
  )
}

function Queue({ sales, canDelete, onRetry, onClose }: { sales: PendingSale[]; canDelete: boolean; onRetry: () => Promise<void>; onClose: () => void }) {
  return (
    <Modal title="Sales waiting to be sent" onClose={onClose} actions={<Button variant="primary" onClick={() => void onRetry()}>Send now</Button>}>
      {sales.length === 0 && <p className="text-sm text-slate-500">Everything is sent.</p>}
      <ul className="space-y-3 text-sm">
        {sales.map((s) => (
          <li key={s.id} className="flex justify-between gap-3 border-b border-slate-100 pb-2">
            <div>{when(s.createdAt)} · <b>{s.total}</b>{s.lastError && <p className="text-red-600">{s.lastError}. A manager may need to sign in and send it.</p>}</div>
            {canDelete && s.lastError && (
              <Button onClick={() => window.confirm('Delete this sale for good? It will not be in any report.') && removePending(s.id).then(onRetry)}>Delete</Button>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  )
}
