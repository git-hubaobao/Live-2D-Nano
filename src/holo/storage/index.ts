import type { CardDocument, CardMeta, CardProjectV1 } from '../contracts'

const stores = ['project', 'asset', 'meta', 'preview']
const draft = ':draft'
let database: Promise<IDBDatabase> | undefined
function connect() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('nano-holographic-cards', 1)
    req.onupgradeneeded = () => stores.forEach((s) => req.result.createObjectStore(s))
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close()
        database = undefined
      }
      resolve(req.result)
    }
    req.onerror = () => {
      database = undefined
      reject(req.error)
    }
  }))
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('Storage unavailable'))
  })
}
async function write(key: string, doc: CardDocument, thumb?: Blob) {
  const db = await connect()
  const tx = db.transaction(stores, 'readwrite')
  const commit = done(tx)
  try {
    const { project, assets } = doc
    tx.objectStore('project').put(project, key)
    tx.objectStore('asset').put(assets, key)
    if (thumb) {
      const landscape = project.width > project.height
      tx.objectStore('meta').put(
        { id: key, title: project.title, updatedAt: project.updatedAt, landscape },
        key,
      )
      tx.objectStore('preview').put(thumb, key)
    }
  } catch (err) {
    tx.abort()
    await commit.catch(() => {})
    throw err
  }
  await commit
}
export function saveDraft(doc: CardDocument) {
  return write(draft, doc)
}
export async function saveCard(doc: CardDocument, preview: Blob) {
  if (preview.type === 'image/webp') return write(doc.project.id, doc, preview)
  const wide = doc.project.width > doc.project.height
  const bitmap = await createImageBitmap(preview, {
    resizeWidth: wide ? 288 : 192,
    resizeHeight: wide ? 192 : 288,
    resizeQuality: 'high',
  })
  const c = document.createElement('canvas')
  c.width = bitmap.width
  c.height = bitmap.height
  try {
    c.getContext('2d')!.drawImage(bitmap, 0, 0)
  } finally {
    bitmap.close()
  }
  const thumbnail = await new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(Error('Thumbnail failed'))), 'image/webp', 0.86),
  )
  await write(doc.project.id, doc, thumbnail)
}
export async function loadCard(id: string): Promise<CardDocument | null> {
  const db = await connect()
  const tx = db.transaction(['project', 'asset'])
  const project = tx.objectStore('project').get(id)
  const assets = tx.objectStore('asset').get(id)
  await done(tx)
  const p: CardProjectV1 = project.result
  if (!p) return null
  if (p.schemaVersion !== 1 || p.layers.some((l) => !assets.result?.[l.assetId]))
    throw Error('Unsupported or incomplete card')
  return { project: p, assets: assets.result }
}
export function loadDraft() {
  return loadCard(draft)
}
export async function listCards(): Promise<CardMeta[]> {
  const db = await connect()
  const tx = db.transaction(['meta', 'preview', 'project'])
  const items = tx.objectStore('meta').getAll()
  const previews = tx.objectStore('preview').getAll()
  // Old thumbnails always used a portrait canvas. Recover their display ratio from the manifest.
  items.onsuccess = () => {
    for (const m of items.result) {
      if (m.landscape !== undefined) continue
      const req = tx.objectStore('project').get(m.id)
      req.onsuccess = () => {
        m.landscape = req.result?.width > req.result?.height
      }
    }
  }
  await done(tx)
  return items.result
    .map((m, i) => ({ ...m, thumbnail: previews.result[i] }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
export async function deleteCard(id: string) {
  const db = await connect()
  const tx = db.transaction(stores, 'readwrite')
  for (const s of stores) tx.objectStore(s).delete(id)
  await done(tx)
}
