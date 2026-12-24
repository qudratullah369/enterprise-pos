import { useState } from 'react'
import { api, today } from '../api'
import { Button, inputCls, Page, qty, Table, useLoad, when, type Ctx } from '../ui'

const Tile = ({ label, value, color = 'text-slate-800' }: { label: string; value: React.ReactNode; color?: string }) => (
  <div className="bg-white rounded-xl border border-slate-200 p-4">
    <div className="text-xs text-slate-500">{label}</div>
    <div className={`text-xl sm:text-2xl font-bold mt-1 ${color}`}>{value}</div>
  </div>
)

export function Dashboard({ ctx }: { ctx: Ctx }) {
  const { branch, money, fail } = ctx
  const [d] = useLoad<any>(() => api.get('/reports/dashboard', { branchId: branch?.id }), [branch?.id], fail)
  if (!d) return <Page title="Today"><p className="text-slate-400">Loading…</p></Page>
  const trend = d.salesTrend as { date: string; total: number; count: number }[]
  const max = Math.max(...trend.map((t) => t.total), 1)
  return (
    <Page title="Today">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Tile label="Sales" value={money(d.kpis.netSales)} />
        <Tile label="Cost of goods" value={money(d.kpis.totalCogs)} />
        <Tile label="Gross profit (without tax)" value={money(d.kpis.grossProfit)} color="text-green-600" />
        <Tile label="Number of sales" value={d.kpis.transactionCount} />
        <Tile label="Low stock" value={d.kpis.lowStockCount} color="text-amber-600" />
        <Tile label="Open registers" value={d.kpis.openRegisters} color="text-blue-600" />
      </div>
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h3 className="font-semibold text-slate-800 mb-3">Sales in the last 7 days</h3>
        <div className="flex items-end gap-2 h-36">
          {trend.map((t) => (
            <div key={t.date} className="flex-1 flex flex-col justify-end items-center h-full text-xs text-slate-500" title={`${t.date}: ${money(t.total)}, ${t.count} sales`}>
              <span className="truncate max-w-full">{t.total > 0 ? Math.round(t.total).toLocaleString() : ''}</span>
              <div className="w-full bg-emerald-500 rounded-t" style={{ height: `${Math.max((t.total / max) * 75, 1)}%` }} />
              <span className="mt-1">{t.date.slice(5)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <Table head={['Top products today', 'Quantity', 'Sales']} empty="No sales yet today"
          rows={d.topProducts.map((p: any) => ({ key: p.productId, cells: [p.name, qty(p.quantity), money(p.revenue)] }))} />
        <Table head={['Recent sales', 'Cashier', 'Total']} empty="No sales yet today"
          rows={d.recentSales.map((s: any) => ({
            key: s.id,
            cells: [<button type="button" className="text-blue-600 underline font-mono text-xs" onClick={() => ctx.openReceipt(s.id)}>{s.invoiceNumber}</button>, s.cashier.firstName, money(s.totalAmount)],
          }))} />
      </div>
    </Page>
  )
}

export function Reports({ ctx }: { ctx: Ctx }) {
  const { branch, money, fail, user } = ctx
  const [date, setDate] = useState(today())
  const branchId = branch?.id
  const [r] = useLoad<any>(() => api.get('/reports/daily-sales', { branchId, date }), [branchId, date], fail)
  const [stock] = useLoad<any>(() => api.get('/reports/inventory-valuation', { branchId }), [branchId], fail)
  const [shifts] = useLoad<any>(() => api.get('/cash-registers', { branchId }), [branchId], fail)
  const [low] = useLoad<any[]>(() => (user.role === 'ACCOUNTANT' ? Promise.resolve([]) : api.get('/products/low-stock', { branchId })), [branchId], fail)
  const query = branchId ? `&branchId=${branchId}` : ''
  return (
    <Page title="Reports" actions={
      <>
        <input type="date" aria-label="Report date" value={date} max={today()} className={`${inputCls} max-w-40`} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <Button onClick={() => api.download(`/reports/export/daily-sales.csv?date=${date}${query}`, `sales-${date}.csv`).catch(fail)}>Sales to Excel</Button>
        <Button onClick={() => api.download(`/reports/export/inventory.csv?x=1${query}`, `stock-${today()}.csv`).catch(fail)}>Stock to Excel</Button>
      </>
    }>
      {r && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Tile label="Total sales" value={money(r.netSales)} />
            <Tile label="Number of sales" value={r.transactionCount} />
            <Tile label="Tax collected" value={money(r.totalTax)} />
            <Tile label="Discounts" value={money(r.totalDiscount)} />
            <Tile label="Cost of goods" value={money(r.totalCogs)} />
            <Tile label="Gross profit" value={money(r.grossProfit)} color="text-green-600" />
          </div>
          <Table head={['Invoice', 'Time', 'Cashier', 'Method', 'Tax', 'Total']} empty="No sales on this day"
            rows={r.sales.map((s: any) => ({
              key: s.id,
              cells: [
                <button type="button" className="text-blue-600 underline font-mono text-xs" onClick={() => ctx.openReceipt(s.id)}>{s.invoiceNumber}</button>,
                when(s.createdAt), s.cashier.firstName, s.paymentMethod, money(s.taxAmount), money(s.totalAmount),
              ],
            }))} />
        </>
      )}
      <h3 className="font-semibold text-slate-800 pt-2">Cash registers</h3>
      <Table head={['Cashier', 'Opened', 'Closed', 'Opening', 'Expected', 'Counted', 'Difference']}
        rows={(shifts?.items ?? []).map((c: any) => ({
          key: c.id,
          cells: [
            c.user.firstName, when(c.openedAt), c.closedAt ? when(c.closedAt) : 'open', money(c.openingFloat),
            c.closedAt ? money(c.expectedCash) : '—', c.closedAt ? money(c.closingCash) : '—',
            c.closedAt ? <span className={Number(c.difference) < 0 ? 'text-red-600' : ''}>{money(c.difference)}</span> : '—',
          ],
        }))} />
      {(low ?? []).length > 0 && (
        <>
          <h3 className="font-semibold text-slate-800 pt-2">Low stock</h3>
          <Table head={['SKU', 'Product', 'In stock', 'Warn at']} rows={low!.map((p) => ({ key: p.id, cells: [p.sku, p.name, qty(p.quantityOnHand), p.reorderLevel] }))} />
        </>
      )}
      <h3 className="font-semibold text-slate-800 pt-2">Stock value: {money(stock?.totalValue ?? 0)}</h3>
      <Table head={['SKU', 'Product', 'Quantity', 'Value']}
        rows={(stock?.products ?? []).map((p: any) => ({ key: p.product.id, cells: [p.product.sku, p.product.name, `${qty(p.quantity)} ${p.product.unit}`, money(p.value)] }))} />
    </Page>
  )
}
