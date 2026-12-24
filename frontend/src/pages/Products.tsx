import { useState } from 'react'
import { api, type Product } from '../api'
import { Button, Check, Field, FormModal, inputCls, Page, Pager, qty, Select, Table, useDebounced, useLoad, type Ctx } from '../ui'

export default function Products({ ctx }: { ctx: Ctx }) {
  const { branch, money, fail, user } = ctx
  const [search, setSearch] = useState('')
  const query = useDebounced(search)
  const [categoryId, setCategory] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [adjusting, setAdjusting] = useState<Product | null>(null)
  const [newCategory, setNewCategory] = useState<string | null>(null)
  const canEdit = ['ADMIN', 'MANAGER', 'INVENTORY'].includes(user.role)
  const [data, reload] = useLoad<any>(
    () => api.get('/products', { branchId: branch?.id, search: query, categoryId, page, limit: 50, isActive: canEdit ? 'all' : undefined }),
    [branch?.id, query, categoryId, page], fail)
  const [categories, reloadCategories] = useLoad<any>(() => api.get('/categories', { limit: 200 }), [], fail)

  return (
    <Page title="Products" actions={
      <>
        <input type="search" aria-label="Search products" placeholder="Name, SKU or barcode" value={search} className={`${inputCls} max-w-52`}
          onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
        <select aria-label="Category" value={categoryId} className={`${inputCls} max-w-44`} onChange={(e) => { setCategory(e.target.value); setPage(1) }}>
          <option value="">All categories</option>
          {(categories?.items ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {canEdit && <Button onClick={() => setNewCategory('')}>New category</Button>}
        {canEdit && <Button variant="primary" onClick={() => setEditing('new')}>Add product</Button>}
      </>
    }>
      <Table head={['SKU', 'Name', 'Category', 'Price', 'Tax', 'Stock', '']} empty="No products found"
        rows={(data?.items ?? []).map((p: Product) => ({
          key: p.id,
          cells: [
            <span className="font-mono text-xs">{p.sku}</span>,
            <span className={p.isActive ? '' : 'text-slate-400 line-through'}>{p.name}</span>,
            p.category?.name ?? '—', money(p.sellingPrice), `${Number(p.effectiveTaxRate)}%${p.taxInclusive ? ' incl.' : ''}`,
            p.trackInventory
              ? <span className={Number(p.quantityOnHand) <= p.reorderLevel ? 'text-amber-600 font-medium' : ''}>{qty(p.quantityOnHand)} {p.unit}</span>
              : 'not tracked',
            canEdit && (
              <div className="flex gap-1 justify-end">
                {(p.branchId || user.role === 'ADMIN') && <Button onClick={() => setEditing(p)}>Edit</Button>}
                {p.trackInventory && branch && <Button onClick={() => setAdjusting(p)}>Stock</Button>}
              </div>
            ),
          ],
        }))} />
      <Pager page={page} pages={data?.pagination.pages ?? 1} onPage={setPage} />
      {editing && (
        <ProductForm ctx={ctx} product={editing === 'new' ? null : editing} categories={categories?.items ?? []}
          onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />
      )}
      {adjusting && <Adjust ctx={ctx} product={adjusting} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); reload() }} />}
      {newCategory !== null && (
        <FormModal title="New category" submit="Save" onClose={() => setNewCategory(null)}
          onSubmit={async () => { await api.post('/categories', { name: newCategory }); setNewCategory(null); reloadCategories() }}>
          <Field label="Name" required autoFocus value={newCategory} onChange={(e) => setNewCategory(e.target.value)} />
        </FormModal>
      )}
    </Page>
  )
}

function ProductForm({ ctx, product, categories, onClose, onDone }: { ctx: Ctx; product: Product | null; categories: any[]; onClose: () => void; onDone: () => void }) {
  const { user, branch } = ctx
  const [taxes] = useLoad<any[]>(() => api.get('/tax-profiles'), [], ctx.fail)
  const [f, setF] = useState({
    name: product?.name ?? '', sku: product?.sku ?? '', barcode: product?.barcode ?? '', unit: product?.unit ?? 'pcs',
    sellingPrice: product ? String(product.sellingPrice) : '', costPrice: product ? String(product.costPrice) : '',
    categoryId: product?.categoryId ?? '', taxProfileId: product?.taxProfileId ?? '', taxRate: product ? String(Number(product.taxRate)) : '0',
    reorderLevel: String(product?.reorderLevel ?? 10), trackInventory: product?.trackInventory ?? true, isActive: product?.isActive ?? true,
    everywhere: product ? !product.branchId : false, opening: '',
  })
  const text = (key: keyof typeof f) => ({ value: String(f[key]), onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) })

  return (
    <FormModal title={product ? 'Edit product' : 'Add product'} submit="Save" wide onClose={onClose}
      onSubmit={async () => {
        const body = {
          name: f.name.trim(), sku: f.sku.trim(), unit: f.unit.trim(),
          barcode: f.barcode.trim() || (product ? null : undefined),
          sellingPrice: Number(f.sellingPrice), costPrice: Number(f.costPrice || 0),
          categoryId: f.categoryId || (product ? null : undefined), taxProfileId: f.taxProfileId || null,
          taxRate: Number(f.taxRate || 0), reorderLevel: Math.round(Number(f.reorderLevel || 0)), trackInventory: f.trackInventory,
          ...(user.role === 'ADMIN' && (!product || f.everywhere !== !product.branchId) ? { branchId: f.everywhere ? null : branch?.id } : {}),
        }
        if (product) await api.patch(`/products/${product.id}`, { ...body, isActive: f.isActive })
        else {
          const created = await api.post('/products', body)
          if (Number(f.opening) > 0 && f.trackInventory && branch) {
            await api.post('/inventory/adjust', { productId: created.id, branchId: branch.id, quantity: Number(f.opening), reason: 'Opening stock' })
              .catch((err) => ctx.fail(new Error(`The product is saved, but not its opening stock: ${err.message}`)))
          }
        }
        ctx.notify('Product saved')
        onDone()
      }}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Name" required autoFocus {...text('name')} />
        <Field label="SKU (your code)" required {...text('sku')} />
        <Field label="Barcode" {...text('barcode')} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
        <Field label="Unit" required placeholder="pcs, kg, litre" {...text('unit')} />
        <Field label="Selling price" type="number" min="0" step="0.01" required {...text('sellingPrice')} />
        <Field label="Cost price" type="number" min="0" step="any" required {...text('costPrice')} />
        <Select label="Category" {...text('categoryId')}>
          <option value="">None</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select label="Tax" {...text('taxProfileId')}>
          <option value="">Use the rate below, or the branch tax when it is 0</option>
          {(taxes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Field label="Own tax rate %" type="number" min="0" max="100" step="0.01" disabled={!!f.taxProfileId} {...text('taxRate')} />
        <Field label="Warn when stock falls to" type="number" min="0" step="1" {...text('reorderLevel')} />
        {!product && <Field label="Opening stock" type="number" min="0" step="any" disabled={!f.trackInventory} {...text('opening')} />}
      </div>
      <Check label="Track stock (switch off for services)" checked={f.trackInventory} onChange={(v) => setF({ ...f, trackInventory: v })} />
      {user.role === 'ADMIN' && <Check label="Sell at every branch" checked={f.everywhere} onChange={(v) => setF({ ...f, everywhere: v })} />}
      {product && <Check label="Active (can be sold)" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />}
    </FormModal>
  )
}

function Adjust({ ctx, product, onClose, onDone }: { ctx: Ctx; product: Product; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState('ADD')
  const [amount, setAmount] = useState('')
  const [cost, setCost] = useState(String(Number(product.costPrice)))
  const [reason, setReason] = useState('')
  return (
    <FormModal title={`Stock · ${product.name}`} submit="Save" onClose={onClose}
      onSubmit={async () => {
        const n = Number(amount)
        await api.post('/inventory/adjust', {
          productId: product.id, branchId: ctx.branch!.id, reason,
          quantity: kind === 'ADD' ? n : -n,
          type: kind === 'ADD' || kind === 'REMOVE' ? 'ADJUSTMENT' : kind,
          unitCost: kind === 'ADD' ? Number(cost) : undefined,
        })
        ctx.notify('Stock updated')
        onDone()
      }}>
      <p className="text-sm text-slate-600">Now in stock: <b>{qty(product.quantityOnHand)} {product.unit}</b>. For goods from a supplier, use Purchases.</p>
      <Select label="What happened" value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="ADD">Add stock (opening or found)</option>
        <option value="REMOVE">Remove (counted less)</option>
        <option value="DAMAGE">Damaged</option>
        <option value="EXPIRED">Expired</option>
      </Select>
      <Field label="Quantity" type="number" min="0.0001" step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} />
      {kind === 'ADD' && <Field label="Cost per unit" type="number" min="0" step="any" required value={cost} onChange={(e) => setCost(e.target.value)} />}
      <Field label="Reason" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
    </FormModal>
  )
}
