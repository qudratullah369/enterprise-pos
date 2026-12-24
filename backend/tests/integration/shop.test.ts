import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import app from '../../src/app.js';
import { prisma } from '../../src/shared/db.js';
import { localDate } from '../../src/shared/dates.js';

let server: Server;
let base: string;
type Reply = { status: number; data: any; message?: string };

async function call(token: string | null, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text.startsWith('{') ? JSON.parse(text) : { data: text };
  return { status: res.status, data: json.data, message: json.message };
}
const PASSWORD = 'test-password-1';
const signIn = async (email: string, password = PASSWORD) =>
  (await call(null, 'POST', '/auth/login', { email, password })).data?.token as string;

let admin: string, cashier: string, manager2: string;
let main: string, second: string, supplier: string, cashierId: string;
let n = 0;

async function product(fields: Record<string, unknown> = {}, stock = 0, branchId = main) {
  const p = await call(admin, 'POST', '/products', { sku: `P${++n}`, name: `Item ${n}`, costPrice: 1, sellingPrice: 10, branchId: null, ...fields });
  expect(p.message).toBeUndefined();
  if (stock) {
    const a = await call(admin, 'POST', '/inventory/adjust', { productId: p.data.id, branchId, quantity: stock, reason: 'opening stock' });
    expect(a.message).toBeUndefined();
  }
  return p.data.id as string;
}
const sell = (token: string, items: unknown[], paidAmount: number, extra: Record<string, unknown> = {}) =>
  call(token, 'POST', '/sales', { branchId: main, items, paymentMethod: 'CASH', paidAmount, ...extra });
const stockOf = async (id: string, branchId = main) =>
  Number((await call(admin, 'GET', `/products/${id}/stock?branchId=${branchId}`)).data.quantityOnHand);
const newCashier = async () => {
  const email = `c${++n}@test.local`;
  await call(admin, 'POST', '/users', { email, firstName: 'C', lastName: '', role: 'CASHIER', branchId: main, password: PASSWORD });
  return signIn(email);
};

beforeAll(async () => {
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  expect((await call(null, 'GET', '/setup')).data.needsSetup).toBe(true);
  const setup = await call(null, 'POST', '/setup', { shopName: 'Test Shop', firstName: 'Owner', email: 'Owner@test.local', password: PASSWORD });
  expect(setup.status).toBe(201);
  admin = setup.data.token;
  main = setup.data.user.branchId;
  second = (await call(admin, 'POST', '/branches', { code: 'BR2', name: 'Second', currencyCode: 'USD', currencySymbol: '$' })).data.id;
  supplier = (await call(admin, 'POST', '/suppliers', { code: 'S1', name: 'Supplier' })).data.id;
  const c = await call(admin, 'POST', '/users', { email: 'cashier@test.local', firstName: 'Cash', lastName: 'Ier', role: 'CASHIER', branchId: main, password: PASSWORD });
  cashierId = c.data.id;
  cashier = await signIn('cashier@test.local');
  await call(admin, 'POST', '/users', { email: 'm2@test.local', firstName: 'M', lastName: '', role: 'MANAGER', branchId: second, password: PASSWORD });
  manager2 = await signIn('m2@test.local');
});
afterAll(async () => {
  await prisma.$disconnect();
  await new Promise((r) => server.close(r));
});

describe('setup and accounts', () => {
  it('setup runs once only', async () => {
    expect((await call(null, 'GET', '/setup')).data.needsSetup).toBe(false);
    expect((await call(null, 'POST', '/setup', { shopName: 'X', firstName: 'X', email: 'x@test.local', password: PASSWORD })).status).toBe(403);
  });
  it('only an admin manages staff, and passwords are never returned', async () => {
    expect((await call(cashier, 'GET', '/users')).status).toBe(403);
    expect((await call(manager2, 'GET', '/users')).status).toBe(403);
    expect(JSON.stringify((await call(admin, 'GET', '/users')).data)).not.toMatch(/passwordHash/);
  });
  it('a switched-off account and a changed password end old sessions', async () => {
    const u = (await call(admin, 'POST', '/users', { email: 'temp@test.local', firstName: 'T', lastName: '', role: 'CASHIER', branchId: main, password: PASSWORD })).data;
    const old = await signIn('temp@test.local');
    await new Promise((r) => setTimeout(r, 1100)); // tokens carry whole seconds
    const changed = await call(old, 'POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'another-pass-2' });
    expect(changed.status).toBe(200);
    expect((await call(old, 'GET', '/auth/me')).status).toBe(401);
    expect((await call(changed.data.token, 'GET', '/auth/me')).status).toBe(200);
    await call(admin, 'PATCH', `/users/${u.id}`, { isActive: false });
    expect((await call(changed.data.token, 'GET', '/auth/me')).status).toBe(401);
    expect(await signIn('temp@test.local', 'another-pass-2')).toBeUndefined();
  });
  it('an admin cannot lock themselves out', async () => {
    const me = (await call(admin, 'GET', '/auth/me')).data.id;
    expect((await call(admin, 'PATCH', `/users/${me}`, { isActive: false })).status).toBe(400);
    expect((await call(admin, 'PATCH', `/users/${me}`, { role: 'CASHIER' })).status).toBe(400);
  });
  it('blocks password guessing after 10 tries', async () => {
    const tries = [];
    for (let i = 0; i < 11; i++) tries.push((await call(null, 'POST', '/auth/login', { email: 'guess@test.local', password: 'wrong' })).status);
    expect(tries.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(tries[10]).toBe(429);
  });
});

describe('sales', () => {
  it('takes the oldest stock first and records its cost', async () => {
    const id = await product({ sellingPrice: 10 });
    await call(admin, 'POST', '/inventory/adjust', { productId: id, branchId: main, quantity: 3, unitCost: 4, reason: 'first lot' });
    await call(admin, 'POST', '/inventory/adjust', { productId: id, branchId: main, quantity: 5, unitCost: 6, reason: 'second lot' });
    const s = await sell(cashier, [{ productId: id, quantity: 4 }], 40);
    expect(Number(s.data.items[0].costOfGoods)).toBe(3 * 4 + 1 * 6);
    expect(await stockOf(id)).toBe(4);
  });
  it('never sells more than the stock when many tills sell at once', async () => {
    const id = await product({}, 5);
    const results = await Promise.all(Array.from({ length: 12 }, () => sell(cashier, [{ productId: id, quantity: 1 }], 10)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 400)).toHaveLength(7);
    expect(new Set(results.flatMap((r) => r.data?.invoiceNumber ?? [])).size).toBe(5);
    expect(await stockOf(id)).toBe(0);
  });
  it('a second branch can sell on the same day', async () => {
    const id = await product({}, 5, second);
    const s = await call(admin, 'POST', '/sales', { branchId: second, items: [{ productId: id, quantity: 1 }], paymentMethod: 'CASH', paidAmount: 10 });
    expect(s.status).toBe(201);
  });
  it('stores a repeated sale once', async () => {
    const id = await product({}, 5);
    const ref = `till-ref-${++n}`;
    const both = await Promise.all([1, 2].map(() => sell(cashier, [{ productId: id, quantity: 1 }], 10, { clientRef: ref })));
    expect(both[0].data.id).toBe(both[1].data.id);
    expect(await stockOf(id)).toBe(4);
  });
  it('allows one product on two lines, and products without stock tracking', async () => {
    const id = await product({}, 5);
    expect((await sell(cashier, [{ productId: id, quantity: 1 }, { productId: id, quantity: 2 }], 30)).status).toBe(201);
    expect(await stockOf(id)).toBe(2);
    const service = await product({ trackInventory: false });
    const s = await sell(cashier, [{ productId: service, quantity: 2 }], 20);
    expect(s.status).toBe(201);
    expect(Number(s.data.items[0].costOfGoods)).toBe(2);
  });
  it('only managers change prices or give discounts', async () => {
    const id = await product({}, 9);
    expect((await sell(cashier, [{ productId: id, quantity: 1, unitPrice: 0.01 }], 10)).status).toBe(409);
    expect((await sell(cashier, [{ productId: id, quantity: 1, discount: 5 }], 10)).status).toBe(403);
    expect((await sell(cashier, [{ productId: id, quantity: 1 }], 10, { discountAmount: 5 })).status).toBe(403);
    expect((await sell(admin, [{ productId: id, quantity: 1, unitPrice: 8 }], 10, { discountAmount: 1 })).data.totalAmount).toBe('7');
    expect((await sell(admin, [{ productId: id, quantity: 1 }], 10, { discountAmount: 11 })).status).toBe(400);
    expect(await stockOf(id)).toBe(8);
  });
  it('charges the branch tax, and handles prices that include tax', async () => {
    const vat = (await call(admin, 'POST', '/tax-profiles', { code: 'V17', name: 'VAT', rate: 17 })).data.id;
    const incl = (await call(admin, 'POST', '/tax-profiles', { code: 'IN17', name: 'Incl', rate: 17, inclusive: true })).data.id;
    const plain = await product({}, 5);
    const inclusive = await product({ sellingPrice: 117, taxProfileId: incl }, 5);
    await call(admin, 'PATCH', `/branches/${main}`, { taxProfileId: vat });
    const listed = (await call(cashier, 'GET', '/products?limit=500')).data.items.find((p: any) => p.id === plain);
    expect(Number(listed.effectiveTaxRate)).toBe(17);
    const a = await sell(cashier, [{ productId: plain, quantity: 1 }], 12);
    const b = await sell(cashier, [{ productId: inclusive, quantity: 1 }], 117);
    await call(admin, 'PATCH', `/branches/${main}`, { taxProfileId: null });
    expect(a.data.totalAmount).toBe('11.7');
    expect([b.data.subtotal, b.data.taxAmount, b.data.totalAmount]).toEqual(['100', '17', '117']);
  });
});

describe('refund, void and the cash drawer', () => {
  it('counts the money kept, not the money handed over, minus returns', async () => {
    const till = await newCashier();
    const id = await product({}, 20);
    const reg = (await call(till, 'POST', '/cash-registers/open', { branchId: main, openingFloat: 100 })).data.id;
    const s1 = await sell(till, [{ productId: id, quantity: 3 }], 50); // 30, change 20
    await sell(till, [{ productId: id, quantity: 1 }], 10, { paymentMethod: 'CARD' });
    const s3 = await sell(till, [{ productId: id, quantity: 2 }], 20);
    await call(till, 'POST', `/sales/${s1.data.id}/refund`, { items: [{ saleItemId: s1.data.items[0].id, quantity: 1 }], reason: 'returned' });
    await call(admin, 'POST', `/sales/${s3.data.id}/void`, { reason: 'mistake' });
    expect(Number((await call(till, 'GET', `/cash-registers/${reg}/summary`)).data.summary.expectedCash)).toBe(120);
    const closed = await call(till, 'POST', `/cash-registers/${reg}/close`, { closingCash: 119 });
    expect([closed.data.expectedCash, closed.data.difference]).toEqual(['120', '-1']);
    expect(await stockOf(id)).toBe(17);
  });
  it('gives back what was paid when the order had a discount', async () => {
    const id = await product({}, 5);
    const s = await sell(admin, [{ productId: id, quantity: 3 }], 29, { discountAmount: 1 });
    const item = s.data.items[0].id;
    const refund = (quantity: number) => call(admin, 'POST', `/sales/${s.data.id}/refund`, { items: [{ saleItemId: item, quantity }], reason: 'returned' });
    expect((await refund(4)).status).toBe(400);
    expect((await refund(1)).data).toMatchObject({ status: 'PARTIAL_REFUND', totalAmount: '19.33' });
    const last = (await refund(2)).data;
    expect(last).toMatchObject({ status: 'REFUNDED', totalAmount: '0', discountAmount: '0', taxAmount: '0' });
    expect(last.payments.reduce((t: number, p: any) => t + Math.round(Number(p.amount) * 100), 0)).toBe(0);
    expect(await stockOf(id)).toBe(5);
    expect((await refund(1)).status).toBe(400);
  });
  it('can void a partly refunded sale and restores all stock once', async () => {
    const a = await product({}, 5), b = await product({}, 5);
    const s = await sell(admin, [{ productId: a, quantity: 2 }, { productId: b, quantity: 1 }], 30);
    const line = s.data.items.find((i: any) => i.productId === b).id;
    await call(admin, 'POST', `/sales/${s.data.id}/refund`, { items: [{ saleItemId: line, quantity: 1 }], reason: 'returned' });
    expect((await call(admin, 'POST', `/sales/${s.data.id}/void`, { reason: 'mistake' })).status).toBe(200);
    expect((await call(admin, 'POST', `/sales/${s.data.id}/void`, { reason: 'again' })).status).toBe(400);
    expect([await stockOf(a), await stockOf(b)]).toEqual([5, 5]);
  });
});

describe('purchases and stock', () => {
  it('receives an order in parts but never more than ordered', async () => {
    const id = await product({ unit: 'kg' });
    const po = (await call(admin, 'POST', '/purchases', { supplierId: supplier, branchId: main, items: [{ productId: id, quantity: 10, unitCost: 2.5 }] })).data;
    const item = po.items[0].id;
    const receive = (...q: number[]) => call(admin, 'POST', `/purchases/${po.id}/receive`, { items: q.map((quantity) => ({ purchaseItemId: item, quantity })) });
    expect((await receive(8, 8)).status).toBe(400);
    expect(await stockOf(id)).toBe(0);
    expect((await receive(4)).data.status).toBe('PARTIAL');
    expect((await Promise.all([receive(6), receive(6)])).map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await stockOf(id)).toBe(10);
    // changing the price must not reset the unit
    const p = await call(admin, 'PATCH', `/products/${id}`, { sellingPrice: 12 });
    expect([p.data.unit, p.data.costPrice]).toEqual(['kg', '2.5']);
  });
  it('removes damaged stock but not more than there is', async () => {
    const id = await product({}, 3);
    const damage = (quantity: number) => call(admin, 'POST', '/inventory/adjust', { productId: id, branchId: main, quantity, type: 'DAMAGE', reason: 'broken' });
    expect((await damage(-2)).status).toBe(201);
    expect((await damage(-2)).status).toBe(400);
    expect(await stockOf(id)).toBe(1);
    expect((await call(cashier, 'POST', '/inventory/adjust', { productId: id, branchId: main, quantity: 5, reason: 'nope' })).status).toBe(403);
  });
});

describe('branch walls', () => {
  it('a manager cannot see or change another branch', async () => {
    const id = await product({ branchId: main }, 5);
    const s = (await sell(cashier, [{ productId: id, quantity: 1 }], 10)).data;
    expect((await call(manager2, 'GET', `/receipts/${s.id}`)).status).toBe(403);
    expect((await call(manager2, 'GET', `/sales/${s.id}`)).status).toBe(403);
    expect((await call(manager2, 'POST', `/printers/receipts/${s.id}`, {})).status).toBe(403);
    expect((await call(manager2, 'PATCH', `/branches/${main}`, { name: 'Taken' })).status).toBe(403);
    expect((await call(manager2, 'PATCH', `/products/${id}`, { sellingPrice: 1 })).status).toBe(403);
    expect((await call(manager2, 'GET', `/reports/dashboard?branchId=${main}`)).data.branchId).toBe(second);
    expect((await call(manager2, 'GET', `/reports/daily-sales?branchId=${main}`)).data.branchId).toBe(second);
    const found = (await call(manager2, 'GET', `/products?search=Item&branchId=${main}&limit=500`)).data.items;
    expect(found.some((p: any) => p.id === id)).toBe(false);
  });
});

describe('reports and input checks', () => {
  it('reports today by local date, with partly refunded sales, and profit without tax', async () => {
    const id = await product({ taxRate: 10, costPrice: 4 }, 5);
    const s = (await sell(admin, [{ productId: id, quantity: 2 }], 22)).data;
    const before = (await call(admin, 'GET', '/reports/daily-sales')).data;
    await call(admin, 'POST', `/sales/${s.id}/refund`, { items: [{ saleItemId: s.items[0].id, quantity: 1 }], reason: 'returned' });
    const after = (await call(admin, 'GET', '/reports/daily-sales')).data;
    expect(after.date).toBe(localDate());
    expect(after.sales.some((x: any) => x.id === s.id)).toBe(true);
    expect(Number(before.netSales) - Number(after.netSales)).toBeCloseTo(11);
    expect(Number(before.grossProfit) - Number(after.grossProfit)).toBeCloseTo(6);
    const dash = (await call(admin, 'GET', '/reports/dashboard')).data;
    expect(Number(dash.kpis.grossProfit)).toBeCloseTo(Number(after.grossProfit));
    expect(dash.salesTrend.at(-1).date).toBe(localDate());
  });
  it('escapes names in receipts and in CSV', async () => {
    const id = await product({ name: '<img src=x onerror=alert(1)>', trackInventory: false });
    const s = (await sell(admin, [{ productId: id, quantity: 1 }], 10)).data;
    expect((await call(admin, 'GET', `/receipts/${s.id}`)).data.html).not.toContain('<img');
    await product({ name: '=1+1' }, 1);
    expect((await call(admin, 'GET', '/reports/export/inventory.csv')).data).toContain(`"'=1+1"`);
  });
  it('answers bad input with 4xx, never 500', async () => {
    const id = await product({}, 1);
    const replies = await Promise.all([
      call(admin, 'GET', '/products?page=abc&limit=-5'),
      call(admin, 'GET', '/reports/daily-sales?date=2026-99-99'),
      call(admin, 'GET', '/purchases?status=NOPE'),
      call(null, 'POST', '/auth/login', '{broken'),
      call(admin, 'POST', '/products', { sku: `Z${++n}`, name: 'x', costPrice: 1, sellingPrice: 1, categoryId: 'missing' }),
      sell(admin, [{ productId: id, quantity: 1 }], 10, { customerId: 'missing' }),
      call(admin, 'POST', `/sales/${id}/void`),
    ]);
    expect(replies.map((r) => r.status)).toEqual([200, 400, 400, 400, 400, 404, 400]);
  });
  it('writes returns and staff changes to the audit log', async () => {
    const actions = (await prisma.auditLog.findMany()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['VOID', 'REFUND', 'STOCK_ADJUST', 'CREATE', 'UPDATE']));
    expect(cashierId).toBeTruthy();
  });
});

describe('forgotten password', () => {
  const recover = (email: string, recoveryCode: string, newPassword = 'brand-new-pass') =>
    call(null, 'POST', '/auth/recover', { email, recoveryCode, newPassword });

  it('an admin sets a new one with the recovery code, which works once', async () => {
    const email = 'boss2@test.local';
    await call(admin, 'POST', '/users', { email, firstName: 'B', lastName: '', role: 'ADMIN', branchId: main, password: PASSWORD });
    const token = await signIn(email);
    expect((await call(token, 'POST', '/auth/recovery-code', { currentPassword: 'wrong-one' })).status).toBe(400);
    const code = (await call(token, 'POST', '/auth/recovery-code', { currentPassword: PASSWORD })).data.recoveryCode as string;
    expect(code).toMatch(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);

    expect((await recover(email, 'AAAA-BBBB-CCCC-DDDD')).status).toBe(400);
    const done = await recover(email, code.toLowerCase().replace(/-/g, ' '));
    expect(done.status).toBe(200);
    expect(done.data.recoveryCode).not.toBe(code);
    expect(await signIn(email)).toBeUndefined();
    expect(await signIn(email, 'brand-new-pass')).toBeTruthy();
    expect((await recover(email, code)).status).toBe(400);
  });

  it('is for admins only', async () => {
    expect((await call(cashier, 'POST', '/auth/recovery-code', { currentPassword: PASSWORD })).status).toBe(403);
    expect((await recover('cashier@test.local', 'AAAA-BBBB-CCCC-DDDD')).status).toBe(400);
  });
});
