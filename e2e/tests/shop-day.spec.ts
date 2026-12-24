import { expect, test, type Page } from '@playwright/test'

/** One day in a new shop, in order: every step uses what the step before left behind. */
test.describe.configure({ mode: 'serial' })
const OWNER = { email: 'owner@shop.test', password: 'owner-pass-1' }
const CASHIER = { email: 'cashier@shop.test', password: 'cashier-pass-1' }
let page: Page
const errors: string[] = []
let recoveryCode = ''

const nav = (name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
const dialog = () => page.getByRole('dialog')
const signIn = async (who: typeof OWNER) => {
  await page.getByLabel('Email').fill(who.email)
  await page.getByLabel('Password', { exact: true }).fill(who.password)
  await page.getByRole('button', { name: 'Sign In' }).click()
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
})
test.afterAll(async () => {
  await page.close()
  expect(errors).toEqual([])
})

test('sets up the shop on first start', async () => {
  await page.goto('/')
  await page.getByLabel('Shop name').fill('Bismillah Store')
  await page.getByLabel('Your name').fill('Owner')
  await page.getByLabel('Email').fill(OWNER.email)
  const password = page.getByLabel('Password', { exact: true })
  await password.fill(OWNER.password)
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Hide password' }).click()
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Create my shop' }).click()
  recoveryCode = (await page.getByTestId('recovery-code').textContent())!
  await page.getByRole('button', { name: 'I have written it down' }).click()
  await expect(page.getByRole('button', { name: 'Terminal' })).toBeVisible()
})

test('adds a product with opening stock, and one from a purchase', async () => {
  await nav('Products')
  for (const [name, sku, barcode, price, cost, stock] of [
    ['Chai 250g', 'CHAI', '8901', '350', '280', '10'],
    ['Cheeni', 'CHEENI', '8902', '150', '130', ''],
  ]) {
    await page.getByRole('button', { name: 'Add product' }).click()
    await dialog().getByLabel('Name').fill(name)
    await dialog().getByLabel('SKU').fill(sku)
    await dialog().getByLabel('Barcode').fill(barcode)
    await dialog().getByLabel('Selling price').fill(price)
    await dialog().getByLabel('Cost price').fill(cost)
    if (stock) await dialog().getByLabel('Opening stock').fill(stock)
    await dialog().getByRole('button', { name: 'Save' }).click()
    await expect(dialog()).toBeHidden()
  }
  await expect(page.getByRole('row', { name: /Chai/ })).toContainText('10 pcs')

  await nav('Contacts')
  await page.getByRole('button', { name: 'Suppliers' }).click()
  await page.getByRole('button', { name: 'Add supplier' }).click()
  await dialog().getByLabel('Name').fill('Karachi Traders')
  await dialog().getByLabel('Code').fill('KT')
  await dialog().getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('row', { name: /Karachi Traders/ })).toBeVisible()

  await nav('Purchases')
  await page.getByRole('button', { name: 'New purchase' }).click()
  await dialog().getByLabel('Supplier').selectOption({ label: 'Karachi Traders' })
  await dialog().getByLabel('Find a product to add').fill('Cheeni')
  await dialog().getByRole('button', { name: '+ Cheeni' }).click()
  await dialog().getByLabel('Quantity of Cheeni').fill('20.5')
  await dialog().getByRole('button', { name: 'Save order' }).click()
  await dialog().getByRole('button', { name: 'Add to stock' }).click()
  await expect(page.getByRole('row', { name: /Karachi Traders/ })).toContainText('received')
})

test("adds a cashier, who sees only a cashier's pages", async () => {
  await nav('Settings')
  await page.getByRole('button', { name: 'Add staff' }).click()
  await dialog().getByLabel('First name').fill('Ali')
  await dialog().getByLabel('Email').fill(CASHIER.email)
  await dialog().getByLabel('Password', { exact: true }).fill(CASHIER.password)
  await dialog().getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('row', { name: /Ali/ })).toBeVisible()
  await page.getByRole('button', { name: 'Logout' }).click()
  await signIn({ ...CASHIER, password: 'wrong-password' })
  await expect(page.getByRole('alert')).toContainText('Invalid credentials')
  await signIn(CASHIER)
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Terminal', 'Dashboard', 'Sales', 'Products', 'Contacts'])
})

test('sells by barcode and by weight, gives change and shows the receipt', async () => {
  await page.getByRole('button', { name: 'Open Register' }).click()
  await dialog().getByLabel('Cash in the drawer now').fill('1000')
  await dialog().getByRole('button', { name: 'Open' }).click()
  await expect(dialog()).toBeHidden()
  await page.getByLabel('Scan barcode').fill('8901')
  await page.getByLabel('Scan barcode').press('Enter')
  await page.getByRole('main').getByRole('button', { name: /Cheeni/ }).click()
  await page.getByLabel('Quantity of Cheeni').fill('1.5')
  await expect(page.getByTestId('total')).toContainText('Rs 575.00')
  await expect(page.getByLabel('Discount')).toHaveCount(0)
  await page.getByLabel('Cash received').fill('1000')
  await expect(page.getByText('Change: Rs 425.00')).toBeVisible()
  await page.getByRole('button', { name: 'Complete Sale' }).click()
  await page.getByRole('button', { name: 'Print Receipt' }).click()
  const receipt = dialog().frameLocator('iframe')
  await expect(receipt.locator('body')).toContainText('Bismillah Store')
  await expect(receipt.locator('body')).toContainText('575.00')
  await page.screenshot({ path: 'test-results/receipt.png' })
  // The receipt's own styles must not squeeze the app
  expect(await page.evaluate(() => document.body.clientWidth)).toBeGreaterThan(1000)
  await dialog().getByRole('button', { name: 'Close dialog' }).click()
})

test('keeps selling while the server is away, and sends each sale once', async () => {
  await page.route(/\/(api|health)/, (route) => route.abort())
  await page.reload()
  await expect(page.getByRole('main').getByRole('button', { name: /Chai/ })).toBeVisible()
  await page.getByLabel('Scan barcode').fill('8901')
  await page.getByLabel('Scan barcode').press('Enter')
  await page.getByRole('button', { name: 'Complete Sale' }).click()
  await expect(page.getByRole('status')).toContainText('The server is away')
  await expect(page.getByRole('button', { name: /Offline · 1 waiting/ })).toBeVisible()
  await page.unroute(/\/(api|health)/)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByRole('status')).toContainText('1 saved sale was sent')
  await expect(page.getByRole('button', { name: 'Online', exact: true })).toBeVisible()
  await nav('Sales')
  await expect(page.getByRole('row', { name: /INV-/ })).toHaveCount(2)
})

test('takes goods back and closes the register with the right cash', async () => {
  await page.getByRole('row', { name: /575\.00/ }).getByRole('button', { name: 'Return' }).click()
  await dialog().getByLabel(/Cheeni/).fill('0.5')
  await dialog().getByLabel('Reason').fill('customer changed mind')
  await dialog().getByRole('button', { name: 'Return and refund' }).click()
  await expect(page.getByRole('status')).toContainText('Give back Rs 75.00')
  await page.getByRole('button', { name: /Close register/ }).click()
  await dialog().getByLabel('Count the cash').fill('1850')
  await dialog().getByRole('button', { name: 'Close register' }).click()
  await expect(page.getByRole('status')).toContainText('Expected Rs 1,850.00, counted Rs 1,850.00: correct')
})

test('the owner sees the day in the reports', async () => {
  await page.getByRole('button', { name: 'Logout' }).click()
  await signIn(OWNER)
  await nav('Dashboard')
  await expect(page.getByText('Rs 850.00').first()).toBeVisible()
  await page.screenshot({ path: 'test-results/dashboard.png', fullPage: true })
  await nav('Reports')
  await expect(page.getByText('Rs 160.00')).toBeVisible() // 850 - 2 x 280 - 1 x 130
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Sales to Excel' }).click()])
  expect(file.suggestedFilename()).toMatch(/^sales-\d{4}-\d{2}-\d{2}\.csv$/)
  await nav('Products')
  await expect(page.getByRole('row', { name: /Chai/ })).toContainText('8 pcs')
  await expect(page.getByRole('row', { name: /Cheeni/ })).toContainText('19.5 pcs')
  await nav('Terminal')
  await page.getByRole('main').getByRole('button', { name: /Chai/ }).click()
  await page.screenshot({ path: 'test-results/terminal.png' })
  await page.setViewportSize({ width: 390, height: 800 })
  await page.screenshot({ path: 'test-results/terminal-phone.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('lets the owner back in with the recovery code when the password is forgotten', async () => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole('button', { name: 'Logout' }).click()
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await page.getByLabel('Email').fill(OWNER.email)
  await page.getByLabel('Recovery code').fill('AAAA-BBBB-CCCC-DDDD')
  await page.getByLabel('New password', { exact: true }).fill('owner-pass-2')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByRole('alert')).toContainText('recovery code is wrong')
  await page.getByLabel('Recovery code').fill(recoveryCode.toLowerCase())
  await page.screenshot({ path: 'test-results/forgot.png' })
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByTestId('recovery-code')).not.toHaveText(recoveryCode)
  await page.getByRole('button', { name: 'I have written it down' }).click()
  await page.getByRole('button', { name: 'Logout' }).click()
  await signIn({ ...OWNER, password: 'owner-pass-2' })
  await expect(page.getByRole('button', { name: 'Terminal' })).toBeVisible()
})
