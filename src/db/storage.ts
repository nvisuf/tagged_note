const DB_NAME = 'tagged_note_db'
const STORE_NAME = 'sqlite_storage'
const KEY_NAME = 'database_file'

let cachedDbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise

  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB not supported in this environment'))
    }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => {
        cachedDbPromise = null
      }
      db.onerror = () => {
        cachedDbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      cachedDbPromise = null
      reject(req.error)
    }
  })

  return cachedDbPromise
}

export async function saveDatabaseToIndexedDB(data: Uint8Array): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const req = store.put(data, KEY_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

export async function loadDatabaseFromIndexedDB(): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const req = store.get(KEY_NAME)
      req.onsuccess = () => {
        const res = req.result
        if (res instanceof Uint8Array) {
          resolve(res)
        } else if (res) {
          resolve(new Uint8Array(res))
        } else {
          resolve(null)
        }
      }
      req.onerror = () => reject(req.error)
    })
  } catch {
    return null
  }
}

export async function saveDatabaseToLocalFile(data: Uint8Array): Promise<boolean> {
  if (typeof fetch === 'undefined') return false
  try {
    const res = await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(data),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function loadDatabaseFromLocalFile(): Promise<Uint8Array | null> {
  if (typeof fetch === 'undefined') return null
  try {
    const res = await fetch('/api/db')
    if (res.status === 204 || !res.ok) return null
    const buf = await res.arrayBuffer()
    return buf.byteLength > 0 ? new Uint8Array(buf) : null
  } catch {
    return null
  }
}

export async function clearDatabaseFromIndexedDB(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const req = store.delete(KEY_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

export async function saveDatabaseBackupToIndexedDB(
  data: Uint8Array,
  fromVersion: number
): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const db = await openDb()
    const key = `tagged_note_db_backup_v${fromVersion}_${Date.now()}`
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const req = store.put(data, key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
    return key
  } catch {
    return null
  }
}

export async function saveDatabaseBackupToLocalFile(
  data: Uint8Array,
  fromVersion: number
): Promise<boolean> {
  if (typeof fetch === 'undefined') return false
  try {
    const res = await fetch(`/api/db/backup?fromVersion=${encodeURIComponent(String(fromVersion))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(data),
    })
    return res.ok
  } catch {
    return false
  }
}
