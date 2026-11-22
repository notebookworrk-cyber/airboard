import type { BoardDoc } from '../engine/types'

const DB_NAME = 'airboard'
const DB_VERSION = 1

export interface BoardMeta {
  id: string
  name: string
  updatedAt: number
  thumbnail: string | null
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('boards')) db.createObjectStore('boards', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('meta')) {
        const meta = db.createObjectStore('meta', { keyPath: 'id' })
        meta.createIndex('updatedAt', 'updatedAt')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )
}

export async function listBoards(): Promise<BoardMeta[]> {
  const all = await tx<BoardMeta[]>('meta', 'readonly', (s) => s.getAll() as IDBRequest<BoardMeta[]>)
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getBoard(id: string): Promise<BoardDoc | undefined> {
  return tx<BoardDoc | undefined>('boards', 'readonly', (s) => s.get(id) as IDBRequest<BoardDoc | undefined>)
}

export async function saveBoard(doc: BoardDoc, thumbnail: string | null): Promise<void> {
  doc.updatedAt = Date.now()
  doc.thumbnail = thumbnail
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(['boards', 'meta'], 'readwrite')
    t.objectStore('boards').put(doc)
    t.objectStore('meta').put({
      id: doc.id,
      name: doc.name,
      updatedAt: doc.updatedAt,
      thumbnail,
    } satisfies BoardMeta)
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
  })
}

export function deleteBoard(id: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(['boards', 'meta'], 'readwrite')
        t.objectStore('boards').delete(id)
        t.objectStore('meta').delete(id)
        t.oncomplete = () => resolve()
        t.onerror = () => reject(t.error)
      }),
  )
}

export function newBoardId(): string {
  return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}
