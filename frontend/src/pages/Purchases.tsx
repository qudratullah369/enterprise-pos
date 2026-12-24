import { useState } from 'react'
import { api, type Product } from '../api'
import { Button, Field, FormModal, inputCls, Page, Pager, qty, Select, Table, useDebounced, useLoad, when, type Ctx } from '../ui'

export default function Purchases({ ctx }: { ctx: Ctx }) {
  const { branch, money, fail, user } = ctx
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [receiving, setReceiving] = useState<any>(null)
  const [data, reload] = useLoad<any>(() => api.get('/purchases', { branchId: branch?.id, page }), [branch?.id, page], fail)
  const isManager = user.role === 'ADMIN' || user.role === 'MANAGER'
  return (
    <Page title="Purchases" actions={<Button variant="primary" disabled={!branch} onClick={() => setCreating(true)}>New purchase</Button>}>
      <Table head={['Number', 'Date', 'Supplier', 'Total', 'Status', '']} empty="No purchases yet"
        rows={(data?.items ?? []).map((p: any) => ({
          key: p.id,
          cells: [
            <span className="font-mono text-xs">{p.poNumber}</span>, when(p.createdAt), p.supplier.name, money(p.totalAmount), p.status.toLowerCase(),
            <div className="flex gap-1 justify-end">
              {['ORDERED', 'PARTIAL'].includes(p.status) && <Button onClick={() => api.get(`/purchases/${p.id}`).then(setReceiving, fail)}>Receive</Button>}
              {isManager && ['ORDERED', 'PARTIAL'].includes(p.status) && (
                <Button onClick={() => window.confirm(`Cancel what is still to come on ${p.poNumber}?`) && api.post(`/purchases/${p.id}/cancel`).then(reload, fail)}>Cancel</Button>
              )}
            </div>,
          ],
        }))} />
      <Pager page={page} pages={data?.pagination.pages ?? 1} onPage={setPage} />
      {creating && <NewPurchase ctx={ctx} onClose={() => setCreating(false)} onDone={(po) => { setCreating(false); reload(); setReceiving(po) }} />}
      {receiving && <Receive ctx={ctx} po={receiving} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); reload() }} />}
    </Page>
  )
}

function NewPurchase({ ctx, onClose, onDone }: { ctx: Ctx; onClose: () => void; onDone: (po: any) => void }) {
  const [suppliers] = useLoad<any>(() => api.get('/suppliers', { limit: 100 }), [], ctx.fail)
  const [supplierId, setSupplier] = useState('')
  const [lines, setLines] = useState<{ product: Product; quantity: string; unitCost: string }[]>([])
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim())
  const [found] = useLoad<any>(() => (query ? api.get('/products', { branchId: ctx.branch!.id, search: query, limit: 6 }) : Promise.resolve(null)), [query], ctx.fail)
  const change = (i: number, patch: object) => setLines(lines.map((l, j) => (i === j ? { ...l, ...patch } : l)))
  return (
    <FormModal title="New purchase" submit="Save order" wide onClose={onClose}
      onSubmit={async () => {
        if (!lines.length) throw new Error('Add at least one product')
        onDone(await api.post('/purchases', {
          supplierId, branchId: ctx.branch!.id,
          items: lines.map((l) => ({ productId: l.product.id, quantity: Number(l.quantity), unitCost: Number(l.unitCost) })),
        }))
      }}>
      <Select label="Supplier" required value={supplierId} onChange={(e) => setSupplier(e.target.value)}>
        <option value="">Choose…</option>
        {(suppliers?.items ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
      {suppliers?.items.length === 0 && <p className="text-sm text-amber-700">Add a supplier under Contacts first.</p>}
      <Field label="Find a product to add" type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
      <div className="flex flex-wrap gap-2">
        {(query ? found?.items ?? [] : []).filter((p: Product) => !lines.some((l) => l.product.id === p.id)).map((p: Product) => (
          <Button key={p.id} onClick={() => { setLines([...lines, { product: p, quantity: '1', unitCost: String(Number(p.costPrice)) }]); setSearch('') }}>+ {p.name}</Button>
        ))}
      </div>
      {lines.map((l, i) => (
        <div key={l.product.id} className="grid grid-cols-[1fr_6rem_7rem_auto] gap-2 items-center text-sm">
          <span>{l.product.name}</span>
          <input aria-label={`Quantity of ${l.product.name}`} type="number" min="0.0001" step="any" required className={inputCls} value={l.quantity} onChange={(e) => change(i, { quantity: e.target.value })} />
          <input aria-label={`Cost of ${l.product.name}`} type="number" min="0" step="any" required className={inputCls} value={l.unitCost} onChange={(e) => change(i, { unitCost: e.target.value })} />
          <Button aria-label={`Remove ${l.product.name}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</Button>
        </div>
      ))}
      <p className="text-right font-semibold">Total: {ctx.money(lines.reduce((t, l) => t + Number(l.quantity) * Number(l.unitCost), 0))}</p>
    </FormModal>
  )
}

function Receive({ ctx, po, onClose, onDone }: { ctx: Ctx; po: any; onClose: () => void; onDone: () => void }) {
  const open = po.items.map((i: any) => ({ ...i, left: Number(i.quantity) - Number(i.receivedQty) })).filter((i: any) => i.left > 0)
  const [f, setF] = useState<Record<string, { q: string; expiry: string }>>(() => Object.fromEntries(open.map((i: any) => [i.id, { q: qty(i.left), expiry: '' }])))
  return (
    <FormModal title={`Receive · ${po.poNumber}`} submit="Add to stock" wide onClose={onClose}
      onSubmit={async () => {
        const items = open.filter((i: any) => Number(f[i.id].q) > 0).map((i: any) => ({
          purchaseItemId: i.id, quantity: Number(f[i.id].q),
          expiryDate: f[i.id].expiry ? new Date(f[i.id].expiry).toISOString() : undefined,
        }))
        if (!items.length) throw new Error('Enter what has arrived')
        await api.post(`/purchases/${po.id}/receive`, { items })
        ctx.notify('Stock received')
        onDone()
      }}>
      <p className="text-sm text-slate-600">Enter what really arrived. The rest stays open.</p>
      {open.map((i: any) => (
        <div key={i.id} className="grid sm:grid-cols-2 gap-3">
          <Field label={`${i.product.name} (${qty(i.left)} to come)`} type="number" min="0" max={qty(i.left)} step="any" value={f[i.id].q} onChange={(e) => setF({ ...f, [i.id]: { ...f[i.id], q: e.target.value } })} />
          <Field label="Expiry date (optional)" type="date" value={f[i.id].expiry} onChange={(e) => setF({ ...f, [i.id]: { ...f[i.id], expiry: e.target.value } })} />
        </div>
      ))}
    </FormModal>
  )
}
