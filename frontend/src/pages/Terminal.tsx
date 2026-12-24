import { useEffect, useRef, useState } from 'react'
import { api, ApiError, newRef, type Product } from '../api'
import { Button, inputCls, qty as showQty, useDebounced, type Ctx } from '../ui'
import { getCachedByCode, getCachedProducts, syncCatalog } from '../utils/offlineProducts'
import { enqueueSale } from '../utils/offlineQueue'
import { priceLine, sumMoney } from '../utils/pricing'

interface CartItem { product: Product; qty: number }
interface Customer { id: string; name: string; phone?: string | null }
const METHODS = ['CASH', 'CARD', 'MOBILE'] as const

const lineOf = ({ product: p, qty }: CartItem) =>
  priceLine({ quantity: qty, unitPrice: Number(p.sellingPrice), rate: Number(p.effectiveTaxRate), inclusive: p.taxInclusive })

export default function Terminal({ ctx, cart, setCart, onQueued, onSold }: {
  ctx: Ctx
  cart: CartItem[]
  setCart: React.Dispatch<React.SetStateAction<CartItem[]>>
  onQueued: () => void
  onSold: (saleId: string, invoice: string) => void
}) {
  const { branch, money, fail, notify, user } = ctx
  const branchId = branch?.id
  const [products, setProducts] = useState<Product[]>([])
  const [search, setSearch] = useState('')
  const query = useDebounced(search)
  const [method, setMethod] = useState<(typeof METHODS)[number]>('CASH')
  const [paid, setPaid] = useState('')
  const [discount, setDiscount] = useState('')
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const scanner = useRef<HTMLInputElement>(null)
  // The same reference is sent again if a sale has to be retried
  const saleRef = useRef(newRef())
  const isManager = user.role === 'ADMIN' || user.role === 'MANAGER'

  useEffect(() => {
    if (!branchId) return
    let live = true
    api.get('/products', { branchId, search: query, limit: 60 })
      .then((d) => d.items as Product[])
      .catch((err) => {
        if (err instanceof ApiError && err.network) return getCachedProducts(branchId, query)
        throw err
      })
      .then((items) => live && setProducts(items))
      .catch((err) => live && fail(err))
    return () => { live = false }
  }, [branchId, query, version, fail])

  useEffect(() => {
    if (branchId) syncCatalog(branchId).catch(() => {}) // keeps the last copy when it cannot refresh
  }, [branchId, version])

  const add = (p: Product) =>
    setCart((prev) =>
      prev.some((c) => c.product.id === p.id)
        ? prev.map((c) => (c.product.id === p.id ? { ...c, qty: c.qty + 1 } : c))
        : [...prev, { product: p, qty: 1 }])
  const setQty = (id: string, q: number) =>
    setCart((prev) => prev.map((c) => (c.product.id === id ? { ...c, qty: q } : c)))
  const remove = (id: string) => setCart((prev) => prev.filter((c) => c.product.id !== id))

  const scan = async (code: string) => {
    if (!branchId) return
    try {
      add(await api.get(`/products/barcode/${encodeURIComponent(code)}`, { branchId }))
    } catch (err) {
      const cached = err instanceof ApiError && err.network ? await getCachedByCode(branchId, code) : undefined
      if (cached) add(cached)
      else fail(new Error(`Product not found: ${code}`))
    }
  }

  const lines = cart.map(lineOf)
  const subtotal = sumMoney(lines.map((l) => l.net))
  const tax = sumMoney(lines.map((l) => l.tax))
  const off = isManager ? Number(discount) || 0 : 0
  const total = sumMoney([subtotal, tax, -off])
  const tendered = method === 'CASH' && paid !== '' ? Number(paid) : total
  const badQty = cart.some((c) => !(c.qty > 0))

  const reset = () => {
    setCart([])
    setPaid('')
    setDiscount('')
    setCustomer(null)
    saleRef.current = newRef()
    scanner.current?.focus()
  }

  const complete = async () => {
    if (!branchId || !cart.length || busy) return
    if (total < 0) return fail(new Error('Discount is more than the total'))
    if (tendered < total) return fail(new Error('Paid amount is less than total'))
    const payload = {
      branchId,
      customerId: customer?.id,
      items: cart.map((c) => ({ productId: c.product.id, quantity: c.qty, unitPrice: Number(c.product.sellingPrice) })),
      paymentMethod: method,
      paidAmount: tendered,
      discountAmount: off || undefined,
    }
    setBusy(true)
    try {
      const sale = await api.post('/sales', { ...payload, clientRef: saleRef.current })
      reset()
      setVersion((v) => v + 1)
      onSold(sale.id, sale.invoiceNumber)
    } catch (err) {
      if (err instanceof ApiError && err.network) {
        try {
          await enqueueSale(saleRef.current, payload, money(total))
          reset()
          notify('The server is away. The sale is saved on this computer and will be sent automatically.')
          onQueued()
        } catch (e) {
          fail(e)
        }
      } else {
        fail(err)
        if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
          const fresh = await Promise.all(cart.map((c) =>
            api.get(`/products/sku/${encodeURIComponent(c.product.sku)}`, { branchId }).catch(() => c.product)))
          setCart(cart.map((c, i) => ({ ...c, product: fresh[i] })))
          setVersion((v) => v + 1)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  if (!branch) return <p className="p-8 text-slate-500">Choose a branch to start selling.</p>

  return (
    <div className="flex flex-col lg:flex-row flex-1 min-h-0">
      <main className="flex-1 p-4 overflow-auto">
        <div className="flex flex-col sm:flex-row gap-2 mb-4">
          <input type="search" aria-label="Search products" placeholder="Search products…" value={search}
            onChange={(e) => setSearch(e.target.value)} className={inputCls} />
          <input ref={scanner} type="text" aria-label="Scan barcode" placeholder="Scan barcode ↵" autoFocus
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const code = e.currentTarget.value.trim()
              e.currentTarget.value = ''
              if (code) void scan(code)
            }}
            className={`${inputCls} sm:max-w-52 font-mono`} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
          {products.map((p) => {
            const left = Number(p.quantityOnHand)
            return (
              <button key={p.id} type="button" onClick={() => add(p)}
                className="bg-white border border-slate-200 rounded-xl p-3 text-left hover:border-blue-400 hover:shadow transition">
                <div className="font-medium text-slate-800 text-sm leading-tight line-clamp-2">{p.name}</div>
                <div className="text-xs text-slate-400 mt-1">{p.sku}</div>
                <div className="text-blue-600 font-semibold mt-1.5">{money(p.sellingPrice)}</div>
                {p.trackInventory && (
                  <div className={`text-xs mt-0.5 ${left <= 0 ? 'text-red-600' : left <= p.reorderLevel ? 'text-amber-600' : 'text-slate-400'}`}>
                    {left <= 0 ? 'Out of stock' : `${showQty(left)} ${p.unit} left`}
                  </div>
                )}
              </button>
            )
          })}
          {products.length === 0 && (
            <p className="col-span-full text-slate-400 text-sm text-center py-12">
              No products found{!search && isManager ? '. Add your first one under Products.' : ''}
            </p>
          )}
        </div>
      </main>

      <aside className="w-full lg:w-96 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col shrink-0">
        <div className="p-3 border-b border-slate-200 space-y-2">
          <div className="font-semibold text-slate-800">Current Sale</div>
          <CustomerPicker branchId={branch.id} customer={customer} onPick={setCustomer} />
        </div>
        <div className="flex-1 overflow-auto p-3 space-y-2">
          {cart.length === 0 && <p className="text-slate-400 text-sm text-center my-8">Cart is empty</p>}
          {cart.map((c, i) => (
            <div key={c.product.id} className="bg-slate-50 rounded-lg p-2">
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-sm truncate">{c.product.name}</div>
                  <div className="text-xs text-slate-500">
                    {money(c.product.sellingPrice)}
                    {Number(c.product.effectiveTaxRate) > 0 && ` ${c.product.taxInclusive ? 'incl.' : '+'} ${Number(c.product.effectiveTaxRate)}% tax`}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <StepButton label={`Less ${c.product.name}`} onClick={() => (c.qty > 1 ? setQty(c.product.id, sumQty(c.qty, -1)) : remove(c.product.id))}>−</StepButton>
                  <QtyInput name={c.product.name} value={c.qty} onChange={(q) => setQty(c.product.id, q)} />
                  <StepButton label={`More ${c.product.name}`} onClick={() => setQty(c.product.id, sumQty(c.qty, 1))}>+</StepButton>
                </div>
                <div className="w-20 text-right text-sm font-semibold">{money(lines[i].total)}</div>
              </div>
              {c.product.trackInventory && c.qty > Number(c.product.quantityOnHand) && (
                <p className="text-xs text-red-600 mt-1">Only {showQty(c.product.quantityOnHand)} in stock</p>
              )}
            </div>
          ))}
        </div>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <Row label="Subtotal" value={money(subtotal)} />
          <Row label="Tax" value={money(tax)} />
          {isManager && (
            <div className="flex justify-between items-center text-sm text-slate-600">
              <label htmlFor="discount">Discount</label>
              <input id="discount" type="number" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)}
                placeholder="0.00" className="w-28 border border-slate-300 rounded px-2 py-1 text-right" />
            </div>
          )}
          <div className="flex justify-between text-lg font-bold" data-testid="total"><span>Total</span><span>{money(total)}</span></div>
          <div className="flex gap-1 pt-1">
            {METHODS.map((m) => (
              <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}
                className={`flex-1 py-1.5 rounded text-xs font-medium ${method === m ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {m}
              </button>
            ))}
          </div>
          {method === 'CASH' && (
            <input type="number" step="0.01" min="0" aria-label="Cash received" placeholder={`Cash received (${total.toFixed(2)})`}
              value={paid} onChange={(e) => setPaid(e.target.value)} className={inputCls} />
          )}
          {method === 'CASH' && paid !== '' && tendered >= total && (
            <div className="text-sm text-green-700 font-medium text-right">Change: {money(sumMoney([tendered, -total]))}</div>
          )}
          <button type="button" disabled={!cart.length || busy || badQty} onClick={complete}
            className="w-full bg-green-600 text-white py-3 rounded-lg font-semibold hover:bg-green-700 disabled:opacity-40">
            {busy ? 'Processing…' : 'Complete Sale'}
          </button>
          <Button className="w-full" onClick={reset} disabled={!cart.length}>Clear Cart</Button>
        </div>
      </aside>
    </div>
  )
}

const sumQty = (a: number, b: number) => Math.max(Math.round((a + b) * 10000) / 10000, 0)

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between text-sm text-slate-600"><span>{label}</span><span>{value}</span></div>
)

const StepButton = ({ label, onClick, children }: { label: string; onClick: () => void; children: string }) => (
  <button type="button" aria-label={label} onClick={onClick} className="w-7 h-7 rounded bg-slate-200 text-slate-700 text-sm font-bold hover:bg-slate-300">{children}</button>
)

/** Accepts weights such as 1.25; keeps the typed text while editing */
function QtyInput({ name, value, onChange }: { name: string; value: number; onChange: (q: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => { setText((t) => (Number(t) === value ? t : String(value))) }, [value])
  return (
    <input type="number" min="0" step="any" aria-label={`Quantity of ${name}`} value={text}
      onChange={(e) => { setText(e.target.value); onChange(Number(e.target.value) || 0) }}
      className="w-14 text-center text-sm border border-slate-300 rounded py-0.5 bg-white" />
  )
}

function CustomerPicker({ branchId, customer, onPick }: { branchId: string; customer: Customer | null; onPick: (c: Customer | null) => void }) {
  const [text, setText] = useState('')
  const query = useDebounced(text.trim())
  const [found, setFound] = useState<Customer[]>([])
  useEffect(() => {
    if (!query) { setFound([]); return }
    let live = true
    api.get('/customers', { branchId, search: query, limit: 6 }).then((d) => live && setFound(d.items), () => live && setFound([]))
    return () => { live = false }
  }, [query, branchId])
  if (customer) {
    return (
      <div className="flex justify-between items-center text-sm bg-blue-50 rounded-lg px-3 py-1.5">
        <span>{customer.name}</span>
        <button type="button" className="text-slate-500 underline text-xs" onClick={() => onPick(null)}>remove</button>
      </div>
    )
  }
  return (
    <div className="relative">
      <input type="search" aria-label="Customer" placeholder="Customer (optional)" value={text} onChange={(e) => setText(e.target.value)} className={inputCls} />
      {found.length > 0 && (
        <ul className="absolute z-10 left-0 right-0 bg-white border border-slate-200 rounded-lg shadow mt-1">
          {found.map((c) => (
            <li key={c.id}>
              <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => { onPick(c); setText('') }}>
                {c.name} <span className="text-slate-400">{c.phone}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
