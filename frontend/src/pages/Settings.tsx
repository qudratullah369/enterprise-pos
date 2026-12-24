import { useState } from 'react'
import { api, type Branch, type Role } from '../api'
import { Button, Check, Field, FormModal, Page, Select, Table, useLoad, type Ctx } from '../ui'

const ROLES: Record<Role, string> = {
  ADMIN: 'Admin: everything, all branches', MANAGER: 'Manager: runs one branch', CASHIER: 'Cashier: sells',
  INVENTORY: 'Inventory: products and purchases', ACCOUNTANT: 'Accountant: reports and tax',
}
type Close = { onClose: () => void; onDone: () => void }
type Change = { target: { value: string } }

/** Staff, branches and tax. Admin only. */
export default function Settings({ ctx }: { ctx: Ctx }) {
  const { fail, branches } = ctx
  const [staff, reloadStaff] = useLoad<any>(() => api.get('/users'), [], fail)
  const [taxes, reloadTaxes] = useLoad<any[]>(() => api.get('/tax-profiles', { activeOnly: 'false' }), [], fail)
  const [user, setUser] = useState<any>(null)
  const [branch, setBranch] = useState<Partial<Branch> | null>(null)
  const [tax, setTax] = useState<any>(null)
  return (
    <Page title="Settings">
      <Section title="Staff" add="Add staff" onAdd={() => setUser({})}>
        <Table head={['Name', 'Email', 'Role', 'Branch', '']}
          rows={(staff?.items ?? []).map((u: any) => ({
            key: u.id,
            cells: [<span className={u.isActive ? '' : 'line-through text-slate-400'}>{u.firstName} {u.lastName}</span>, u.email, u.role.toLowerCase(), u.branch?.name ?? 'all', <Edit onClick={() => setUser(u)} />],
          }))} />
      </Section>
      <Section title="Branches" add="Add branch" onAdd={() => setBranch({})}>
        <Table head={['Code', 'Name', 'Phone', 'Currency', 'Tax', '']}
          rows={branches.map((b) => ({
            key: b.id,
            cells: [b.code, b.name, b.phone || '—', `${b.currencyCode} (${b.currencySymbol})`, taxes?.find((t) => t.id === b.taxProfileId)?.name ?? 'none', <Edit onClick={() => setBranch(b)} />],
          }))} />
      </Section>
      <Section title="Tax" add="Add tax" onAdd={() => setTax({})}>
        <Table head={['Code', 'Name', 'Rate', 'Prices', '']}
          rows={(taxes ?? []).map((t) => ({
            key: t.id,
            cells: [t.code, <span className={t.isActive ? '' : 'line-through text-slate-400'}>{t.name}</span>, `${Number(t.rate)}%`, t.inclusive ? 'include tax' : 'tax is added', <Edit onClick={() => setTax(t)} />],
          }))} />
      </Section>
      {user && <UserForm ctx={ctx} user={user} onClose={() => setUser(null)} onDone={() => { setUser(null); reloadStaff() }} />}
      {branch && <BranchForm branch={branch} taxes={taxes ?? []} onClose={() => setBranch(null)} onDone={() => { setBranch(null); void ctx.reloadBranches() }} />}
      {tax && <TaxForm tax={tax} onClose={() => setTax(null)} onDone={() => { setTax(null); reloadTaxes() }} />}
    </Page>
  )
}

const Edit = ({ onClick }: { onClick: () => void }) => <div className="text-right"><Button onClick={onClick}>Edit</Button></div>
const Section = ({ title, add, onAdd, children }: { title: string; add: string; onAdd: () => void; children: React.ReactNode }) => (
  <section className="space-y-2">
    <div className="flex justify-between items-center"><h3 className="font-semibold text-slate-800">{title}</h3><Button onClick={onAdd}>{add}</Button></div>
    {children}
  </section>
)

function UserForm({ ctx, user, onClose, onDone }: Close & { ctx: Ctx; user: any }) {
  const [f, setF] = useState({
    firstName: user.firstName ?? '', lastName: user.lastName ?? '', email: user.email ?? '', role: (user.role ?? 'CASHIER') as Role,
    branchId: user.id ? user.branchId ?? '' : ctx.branch?.id ?? '', password: '', isActive: user.isActive ?? true,
  })
  const text = (k: 'firstName' | 'lastName' | 'email' | 'role' | 'branchId' | 'password') => ({ value: f[k], onChange: (e: Change) => setF({ ...f, [k]: e.target.value }) })
  return (
    <FormModal title={user.id ? `Edit ${user.firstName}` : 'Add staff'} submit="Save" onClose={onClose}
      onSubmit={async () => {
        const { password, isActive, ...rest } = f
        const body = { ...rest, branchId: f.branchId || null, ...(password ? { password } : {}) }
        if (user.id) await api.patch(`/users/${user.id}`, { ...body, isActive })
        else await api.post('/users', body)
        ctx.notify('Staff saved')
        onDone()
      }}>
      <Field label="First name" required autoFocus {...text('firstName')} />
      <Field label="Last name" {...text('lastName')} />
      <Field label="Email (used to sign in)" type="email" required {...text('email')} />
      <Select label="Role" {...text('role')}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <Select label="Branch" required={f.role !== 'ADMIN'} {...text('branchId')}>
        <option value="">{f.role === 'ADMIN' ? 'All branches' : 'Choose…'}</option>
        {ctx.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </Select>
      <Field label={user.id ? 'New password (leave empty to keep the old one)' : 'Password'} type="password" autoComplete="new-password" minLength={8} required={!user.id} hint="At least 8 characters" {...text('password')} />
      {user.id && <Check label="Can sign in" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />}
    </FormModal>
  )
}

function BranchForm({ branch, taxes, onClose, onDone }: Close & { branch: Partial<Branch>; taxes: any[] }) {
  const [f, setF] = useState({
    code: branch.code ?? '', name: branch.name ?? '', address: branch.address ?? '', phone: branch.phone ?? '',
    currencyCode: branch.currencyCode ?? 'PKR', currencySymbol: branch.currencySymbol ?? 'Rs', taxProfileId: branch.taxProfileId ?? '',
  })
  const text = (k: keyof typeof f) => ({ value: f[k], onChange: (e: Change) => setF({ ...f, [k]: e.target.value }) })
  return (
    <FormModal title={branch.id ? `Edit ${branch.name}` : 'Add branch'} submit="Save" onClose={onClose}
      onSubmit={async () => {
        const { code, taxProfileId, ...rest } = f
        if (branch.id) await api.patch(`/branches/${branch.id}`, { ...rest, taxProfileId: taxProfileId || null })
        else await api.post('/branches', { code, ...rest, taxProfileId: taxProfileId || undefined })
        onDone()
      }}>
      <Field label="Code" required minLength={2} disabled={!!branch.id} {...text('code')} />
      <Field label="Name (printed on receipts)" required {...text('name')} />
      <Field label="Address" {...text('address')} />
      <Field label="Phone" {...text('phone')} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Currency" required minLength={3} maxLength={3} {...text('currencyCode')} />
        <Field label="Symbol" required maxLength={5} {...text('currencySymbol')} />
      </div>
      <Select label="Tax for products without their own" {...text('taxProfileId')}>
        <option value="">None</option>
        {taxes.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </Select>
    </FormModal>
  )
}

function TaxForm({ tax, onClose, onDone }: Close & { tax: any }) {
  const [f, setF] = useState({ code: tax.code ?? '', name: tax.name ?? '', rate: tax.id ? String(Number(tax.rate)) : '', inclusive: tax.inclusive ?? false, isActive: tax.isActive ?? true })
  const text = (k: 'code' | 'name' | 'rate') => ({ value: f[k], onChange: (e: Change) => setF({ ...f, [k]: e.target.value }) })
  return (
    <FormModal title={tax.id ? `Edit ${tax.name}` : 'Add tax'} submit="Save" onClose={onClose}
      onSubmit={async () => {
        const body = { name: f.name, rate: Number(f.rate), inclusive: f.inclusive }
        if (tax.id) await api.patch(`/tax-profiles/${tax.id}`, { ...body, isActive: f.isActive })
        else await api.post('/tax-profiles', { ...body, code: f.code })
        onDone()
      }}>
      <Field label="Code" required minLength={2} disabled={!!tax.id} {...text('code')} />
      <Field label="Name" required {...text('name')} />
      <Field label="Rate %" type="number" min="0" max="100" step="0.01" required {...text('rate')} />
      <Check label="Shelf prices already include this tax" checked={f.inclusive} onChange={(v) => setF({ ...f, inclusive: v })} />
      {tax.id && <Check label="In use" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />}
    </FormModal>
  )
}
