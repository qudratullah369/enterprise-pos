/** Local copy of the products of a branch, so search and barcodes work without the server. */
import { api, type Product } from '../api'
import { run } from './offlineDb'

/** Downloads every product of the branch and replaces the copy. */
export async function syncCatalog(branchId: string): Promise<void> {
  const items: Product[] = []
  for (let page = 1, pages = 1; page <= pages; page++) {
    const res = await api.get('/products', { branchId, page, limit: 500 })
    items.push(...res.items)
    pages = res.pagination.pages
  }
  await run('products', 'readwrite', (s) => s.put({ branchId, items }))
}

async function catalog(branchId: string): Promise<Product[]> {
  return (await run<{ items: Product[] } | undefined>('products', 'readonly', (s) => s.get(branchId)))?.items ?? []
}

export async function getCachedProducts(branchId: string, search = ''): Promise<Product[]> {
  const q = search.trim().toLowerCase()
  return (await catalog(branchId))
    .filter((p) => !q || [p.name, p.sku, p.barcode ?? ''].some((v) => v.toLowerCase().includes(q)))
    .slice(0, 60)
}

export async function getCachedByCode(branchId: string, code: string): Promise<Product | undefined> {
  return (await catalog(branchId)).find((p) => p.barcode === code || p.sku === code)
}
