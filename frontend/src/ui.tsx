import { useCallback, useEffect, useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { errorText, type Branch, type User } from './api'

/** What every page gets from the app shell */
export interface Ctx {
  user: User
  branch: Branch | null
  branches: Branch[]
  money: (v: unknown) => string
  notify: (text: string) => void
  fail: (err: unknown) => void
  openReceipt: (saleId: string) => void
  reloadBranches: () => Promise<void>
}

export const inputCls =
  'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100'
const variants = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700',
  plain: 'border border-slate-300 text-slate-700 bg-white hover:bg-slate-50',
  danger: 'bg-red-600 text-white hover:bg-red-700',
}

export function Button({ variant = 'plain', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants }) {
  return <button type="button" {...props} className={`px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-40 ${variants[variant]} ${className}`} />
}

export function Field({ label, hint, type, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId()
  const [shown, setShown] = useState(false)
  const secret = type === 'password'
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-slate-600 mb-1">{label}</label>
      <div className="relative">
        <input id={id} {...props} type={secret && shown ? 'text' : type} className={`${inputCls} ${secret ? 'pr-11' : ''}`}
          {...(secret && { autoCapitalize: 'off', spellCheck: false })} />
        {secret && (
          <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Hide password' : 'Show password'} title={shown ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 px-3 text-slate-400 hover:text-slate-700">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              {shown && <path d="M4 20 20 4" />}
            </svg>
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-slate-400 mt-1">{hint}</p>}
    </div>
  )
}

export function Select({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-slate-600 mb-1">{label}</label>
      <select id={id} {...props} className={inputCls}>{children}</select>
    </div>
  )
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  )
}

/** Dialog with a form. Stays open and shows the message when saving fails. */
export function FormModal({ title, submit, danger, wide, onSubmit, onClose, children }: {
  title: string; submit: string; danger?: boolean; wide?: boolean
  onSubmit: () => Promise<unknown>; onClose: () => void; children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Modal title={title} wide={wide} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setError('')
          try {
            await onSubmit()
          } catch (err) {
            setError(errorText(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        {children}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2 pt-1">
          <Button className="flex-1" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} className="flex-1" disabled={busy}>
            {busy ? 'Please wait…' : submit}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function Modal({ title, wide, actions, onClose, children }: {
  title: string; wide?: boolean; actions?: ReactNode; onClose: () => void; children: ReactNode
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-3">
      <div role="dialog" aria-modal="true" aria-label={title} className={`bg-white rounded-xl shadow-xl w-full max-h-[92vh] flex flex-col ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-slate-200">
          <h3 className="font-bold text-slate-800">{title}</h3>
          <div className="flex flex-wrap gap-2">{actions}<Button onClick={onClose} aria-label="Close dialog">✕</Button></div>
        </div>
        <div className="p-5 overflow-auto">{children}</div>
      </div>
    </div>
  )
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-slate-800">{title}</h2>
        <div className="flex flex-wrap gap-2 items-center">{actions}</div>
      </div>
      {children}
    </div>
  )
}

export function Table({ head, rows, empty = 'Nothing here yet' }: { head: string[]; rows: { key: string; cells: ReactNode[] }[]; empty?: string }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>{head.map((h, i) => <th key={i} className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-slate-100">
              {r.cells.map((c, i) => <td key={i} className="px-4 py-2">{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="text-sm text-slate-400 text-center py-8">{empty}</p>}
    </div>
  )
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-center gap-3 text-sm text-slate-600">
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      Page {page} of {pages}
      <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </div>
  )
}

/** Loads data when its inputs change; an old slow answer never replaces a newer one. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], onError: (err: unknown) => void) {
  const [data, setData] = useState<T | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    load().then((d) => live && setData(d), (err) => live && onError(err))
    return () => { live = false }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return [data, reload] as const
}

export function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export const qty = (v: unknown) => String(Number(Number(v).toFixed(4)))
export const when = (v: string) => new Date(v).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
