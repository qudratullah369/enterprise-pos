import { useState } from 'react'
import { api } from '../api'
import { Button, Field, FormModal, inputCls, Page, Pager, Table, useDebounced, useLoad, type Ctx } from '../ui'

/** Customers and suppliers */
export default function Contacts({ ctx }: { ctx: Ctx }) {
  const { user, branch, fail } = ctx
  const mayCustomers = ['ADMIN', 'MANAGER', 'CASHIER'].includes(user.role)
  const maySuppliers = ['ADMIN', 'MANAGER', 'INVENTORY'].includes(user.role)
  const [kind, setKind] = useState<'customers' | 'suppliers'>(mayCustomers ? 'customers' : 'suppliers')
  const [search, setSearch] = useState('')
  const query = useDebounced(search)
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<any>(null)
  const [data, reload] = useLoad<any>(
    () => api.get(`/${kind}`, { branchId: kind === 'customers' ? branch?.id : undefined, search: query, page }), [kind, branch?.id, query, page], fail)
  const canEdit = user.role === 'ADMIN' || user.role === 'MANAGER'
  const show = (k: typeof kind) => { setKind(k); setPage(1); setSearch('') }
  return (
    <Page title={kind === 'customers' ? 'Customers' : 'Suppliers'} actions={
      <>
        {mayCustomers && maySuppliers && (
          <>
            <Button aria-pressed={kind === 'customers'} variant={kind === 'customers' ? 'primary' : 'plain'} onClick={() => show('customers')}>Customers</Button>
            <Button aria-pressed={kind === 'suppliers'} variant={kind === 'suppliers' ? 'primary' : 'plain'} onClick={() => show('suppliers')}>Suppliers</Button>
          </>
        )}
        <input type="search" aria-label="Search contacts" placeholder="Name or phone" value={search} className={`${inputCls} max-w-44`} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
        <Button variant="primary" onClick={() => setEditing({})}>Add {kind === 'customers' ? 'customer' : 'supplier'}</Button>
      </>
    }>
      <Table head={['Name', 'Code', 'Phone', 'Email', '']}
        rows={(data?.items ?? []).map((c: any) => ({
          key: c.id, cells: [c.name, c.code ?? '—', c.phone || '—', c.email || '—', canEdit && <div className="text-right"><Button onClick={() => setEditing(c)}>Edit</Button></div>],
        }))} />
      <Pager page={page} pages={data?.pagination.pages ?? 1} onPage={setPage} />
      {editing && <ContactForm ctx={ctx} kind={kind} contact={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
    </Page>
  )
}

function ContactForm({ ctx, kind, contact, onClose, onDone }: { ctx: Ctx; kind: string; contact: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: contact.name ?? '', code: contact.code ?? '', phone: contact.phone ?? '', email: contact.email ?? '', address: contact.address ?? '' })
  const text = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) })
  return (
    <FormModal title={contact.id ? `Edit ${contact.name}` : `Add ${kind === 'customers' ? 'customer' : 'supplier'}`} submit="Save" onClose={onClose}
      onSubmit={async () => {
        const body: Record<string, unknown> = { name: f.name.trim(), phone: f.phone.trim(), address: f.address.trim() }
        if (f.email.trim()) body.email = f.email.trim()
        if (f.code.trim()) body.code = f.code.trim()
        if (contact.id) await api.patch(`/${kind}/${contact.id}`, body)
        else await api.post(`/${kind}`, kind === 'customers' ? { ...body, branchId: ctx.branch?.id } : body)
        onDone()
      }}>
      <Field label="Name" required autoFocus {...text('name')} />
      <Field label={kind === 'customers' ? 'Code (optional)' : 'Code'} required={kind === 'suppliers'} {...text('code')} />
      <Field label="Phone" type="tel" {...text('phone')} />
      <Field label="Email" type="email" {...text('email')} />
      <Field label="Address" {...text('address')} />
    </FormModal>
  )
}
