/** One IndexedDB for the product copy and the sales queue. */
const DB_NAME = 'pos-enterprise'
const VERSION = 3
let opening: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('pendingSales')) db.createObjectStore('pendingSales', { keyPath: 'id' })
      // The product copy is only a cache: rebuild it, now kept per branch
      for (const old of ['products', 'meta']) if (db.objectStoreNames.contains(old)) db.deleteObjectStore(old)
      db.createObjectStore('products', { keyPath: 'branchId' })
    }
    req.onsuccess = () => {
      // Another tab with a newer version must be able to upgrade
      req.result.onversionchange = () => { req.result.close(); opening = null }
      resolve(req.result)
    }
    req.onerror = () => { opening = null; reject(req.error) }
  })
  return opening
}

export async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = work(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}
