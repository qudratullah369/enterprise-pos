import { useState } from 'react'
import { api, today } from '../api'
import { Button, Field, FormModal, inputCls, Page, Pager, qty, Table, useDebounced, useLoad, when, type Ctx } from '../ui'

export default function Sales({ ctx }: { ctx: Ctx }) {
  const { branch, money, fail, user } = ctx
  const [date, setDate] = useState(today())
  const [search, setSearch] = useState('')
  const query = useDebounced(search)
  const [page, setPage] = useState(1)
  const [returning, setReturning] = useState<any>(null)
  const [voiding, setVoiding] = useState<any>(null)
  const [data, reload] = useLoad<any>(() => api.get('/sales', { branchId: branch?.id, date, search: query, page }), [branch?.id, date, query, page], fail)
  const canVoid = user.role === 'ADMIN' || user.role === 'MANAGER'
  const canRefund = canVoid || user.role === 'CASHIER'

  return (
    <Page title="Sales" actions={
      <>
        <input type="search" aria-label="Search sales" placeholder="Invoice or customer" value={search} className={`${inputCls} max-w-52`}
          onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
        <input type="date" aria-label="Date" value={date} className={`${inputCls} max-w-40`} onChange={(e) => { setDate(e.target.value); setPage(1) }} />
        <Button onClick={() => { setDate(''); setPage(1) }} disabled={!date}>All dates</Button>
      </>
    }>
      <Table head={['Invoice', 'Time', 'Cashier', 'Customer', 'Method', 'Total', 'Status', '']} empty="No sales found"
        rows={(data?.items ?? []).map((s: any) => ({
          key: s.id,
          cells: [
            <span className="font-mono text-xs">{s.invoiceNumber}</span>, when(s.createdAt), s.cashier.firstName, s.customer?.name ?? '—', s.paymentMethod,
            <b>{money(s.totalAmount)}</b>, s.status.replace('_', ' ').toLowerCase(),
            <div className="flex gap-1 justify-end">
              <Button onClick={() => ctx.openReceipt(s.id)}>Receipt</Button>
              {canRefund && ['COMPLETED', 'PARTIAL_REFUND'].includes(s.status) && (
                <Button onClick={() => api.get(`/sales/${s.id}`).then(setReturning, fail)}>Return</Button>
              )}
              {canVoid && ['COMPLETED', 'PARTIAL_REFUND'].includes(s.status) && <Button onClick={() => setVoiding(s)}>Void</Button>}
            </div>,
          ],
        }))} />
      <Pager page={page} pages={data?.pagination.pages ?? 1} onPage={setPage} />
      {returning && <Return sale={returning} ctx={ctx} onClose={() => setReturning(null)} onDone={() => { setReturning(null); reload() }} />}
      {voiding && <Void sale={voiding} ctx={ctx} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); reload() }} />}
    </Page>
  )
}

type DialogProps = { sale: any; ctx: Ctx; onClose: () => void; onDone: () => void }

function Return({ sale, ctx, onClose, onDone }: DialogProps) {
  const items = sale.items.filter((i: any) => Number(i.quantity) > 0)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  return (
    <FormModal title={`Return · ${sale.invoiceNumber}`} submit="Return and refund" danger onClose={onClose}
      onSubmit={async () => {
        const chosen = items.map((i: any) => ({ saleItemId: i.id, quantity: Number(amounts[i.id] ?? 0) })).filter((i: any) => i.quantity > 0)
        if (!chosen.length) throw new Error('Enter how many are coming back')
        const after = await api.post(`/sales/${sale.id}/refund`, { items: chosen, reason })
        ctx.notify(`Give back ${ctx.money(Number(sale.totalAmount) - Number(after.totalAmount))}. The stock is restored.`)
        onDone()
      }}>
      {items.map((i: any) => (
        <Field key={i.id} label={`${i.product.name} (sold ${qty(i.quantity)})`} type="number" min="0" max={qty(i.quantity)} step="any"
          placeholder="0" value={amounts[i.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [i.id]: e.target.value })} />
      ))}
      <Field label="Reason" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
    </FormModal>
  )
}

function Void({ sale, ctx, onClose, onDone }: DialogProps) {
  const [reason, setReason] = useState('')
  return (
    <FormModal title={`Void · ${sale.invoiceNumber}`} submit="Void sale" danger onClose={onClose}
      onSubmit={async () => {
        await api.post(`/sales/${sale.id}/void`, { reason })
        ctx.notify(`${sale.invoiceNumber} is void. Give back ${ctx.money(sale.totalAmount)}.`)
        onDone()
      }}>
      <p className="text-sm text-slate-600">This cancels the whole sale of {ctx.money(sale.totalAmount)} and puts its stock back. It cannot be undone.</p>
      <Field label="Reason" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
    </FormModal>
  )
}
