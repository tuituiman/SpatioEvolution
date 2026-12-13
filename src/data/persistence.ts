import { logger } from '../utils/logger'
/**
 * persistence.ts — IndexedDB Save/Load API
 * SpatioEvolution Persistence Layer
 *
 * ใช้ Dexie (db.ts) เป็น backend
 * ทุก function เป็น async/await พร้อม error handling
 */

import { db } from './db'
import type { PersistedDataset } from './db'
import type { DataKeys, IngestionMode } from '../store/useAppStore'

// ──────────────────────────────────────────
// Dataset Persistence
// ──────────────────────────────────────────

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; message?: string; inner?: { name?: string; message?: string } }
  const names = [e.name, e.inner?.name].filter(Boolean)
  if (names.some(n => n === 'QuotaExceededError' || n === 'NS_ERROR_DOM_QUOTA_REACHED')) return true
  const msg = `${e.message || ''} ${e.inner?.message || ''}`.toLowerCase()
  return msg.includes('quota') && msg.includes('exceeded')
}

/** บันทึก dataset ลง IndexedDB พร้อมคืนสถานะสำเร็จ/ล้มเหลว */
export async function saveDatasetWithStatus(
  id: string,
  rows: Record<string, unknown>[],
  meta: {
    fileName: string
    rowCount: number
    keys: DataKeys
    ingestionMode: IngestionMode
    loadedAt: Date
    flowType?: 'static' | 'dynamic' | 'linelist'
    fileBytes?: Uint8Array
    sheetNames?: string[]
    selectedSheet?: string
  },
  retentionDays: number | null = null
): Promise<boolean> {
  try {
    await db.datasets.put({
      id,
      fileName: meta.fileName,
      rowCount: meta.rowCount,
      keys: meta.keys,
      ingestionMode: meta.ingestionMode,
      loadedAt: meta.loadedAt,
      rows,
      retentionDays,
      flowType: meta.flowType,
      fileBytes: meta.fileBytes,
      sheetNames: meta.sheetNames,
      selectedSheet: meta.selectedSheet,
    })
    return true
  } catch (err) {
    // ตรวจจับ Storage Quota Exceeded — แจ้ง user แทน silent fail
    if (isQuotaError(err)) {
      logger.warn('[Persistence] Storage quota exceeded!')
      // ส่ง custom event ให้ App รับและแสดง notification (หลีกเลี่ยง circular import)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('spatio:storage-quota', {
          detail: {
            messageTh: '⚠️ พื้นที่จัดเก็บข้อมูลเต็ม กรุณาลบชุดข้อมูลเก่าออกในหน้า "จัดการข้อมูล" ก่อนบันทึกใหม่',
            messageEn: '⚠️ Storage quota exceeded. Please delete old datasets in the Data Hub before saving new ones.',
          }
        }))
      }
      return false
    }
    logger.warn('[Persistence] saveDataset failed:', err)
    return false
  }
}

/** บันทึก dataset ลง IndexedDB */
export async function saveDataset(
  id: string,
  rows: Record<string, unknown>[],
  meta: {
    fileName: string
    rowCount: number
    keys: DataKeys
    ingestionMode: IngestionMode
    loadedAt: Date
    flowType?: 'static' | 'dynamic' | 'linelist'
    fileBytes?: Uint8Array
    sheetNames?: string[]
    selectedSheet?: string
  },
  retentionDays: number | null = null
): Promise<void> {
  await saveDatasetWithStatus(id, rows, meta, retentionDays)
}

/** โหลด dataset ทั้งหมดจาก IndexedDB (พร้อมลบที่หมดอายุ) */
export async function loadAllDatasets(): Promise<PersistedDataset[]> {
  try {
    const all = await db.datasets.toArray()
    const now = Date.now()
    const valid: PersistedDataset[] = []
    const expired: string[] = []

    for (const ds of all) {
      if (ds.retentionDays == null) {
        valid.push(ds)
      } else {
        const loadedTime = new Date(ds.loadedAt).getTime()
        if (isNaN(loadedTime)) {
          valid.push(ds)
          continue
        }
        const ageMs = now - loadedTime
        const ageDays = ageMs / (1000 * 60 * 60 * 24)
        if (ageDays <= ds.retentionDays) {
          valid.push(ds)
        } else {
          expired.push(ds.id)
        }
      }
    }

    // ลบที่หมดอายุออก
    if (expired.length > 0) {
      await db.datasets.bulkDelete(expired)
      logger.log(`[Persistence] Removed ${expired.length} expired dataset(s)`)
    }

    return valid
  } catch (err) {
    logger.warn('[Persistence] loadAllDatasets failed:', err)
    return []
  }
}

/** ลบ dataset ออกจาก IndexedDB — throw ถ้าลบไม่สำเร็จ (ไม่ซ่อน error เพื่อไม่ให้ UI แจ้งสำเร็จหลอก) */
export async function deleteDataset(id: string): Promise<void> {
  try {
    await db.datasets.delete(id)
  } catch (err) {
    logger.warn('[Persistence] deleteDataset failed:', err)
    throw err
  }
  // ตรวจซ้ำว่า record หายจริง
  const stillThere = await db.datasets.get(id)
  if (stillThere) {
    const err = new Error(`[Persistence] deleteDataset: record ${id} still exists after delete`)
    logger.warn(err.message)
    throw err
  }
}

/** ลบทุก dataset ออกจาก IndexedDB */
export async function clearAllDatasets(): Promise<void> {
  try {
    await db.datasets.clear()
  } catch (err) {
    logger.warn('[Persistence] clearAllDatasets failed:', err)
    throw err
  }
}

// ──────────────────────────────────────────
// UI State Persistence
// ──────────────────────────────────────────

/** บันทึก UI state ชิ้นนึงลง IndexedDB */
export async function saveUIState(key: string, value: unknown): Promise<void> {
  try {
    await db.uiState.put({ key, value, updatedAt: new Date() })
  } catch (err) {
    if (isQuotaError(err)) {
      logger.warn(`[Persistence] saveUIState(${key}): Storage quota exceeded`)
      return
    }
    logger.warn(`[Persistence] saveUIState(${key}) failed:`, err)
  }
}

/** โหลด UI state ชิ้นนึงจาก IndexedDB */
export async function loadUIState<T>(key: string): Promise<T | null> {
  try {
    const record = await db.uiState.get(key)
    return record ? (record.value as T) : null
  } catch (err) {
    logger.warn(`[Persistence] loadUIState(${key}) failed:`, err)
    return null
  }
}

/** โหลด UI state ทั้งหมดเป็น Record */
export async function loadAllUIState(): Promise<Record<string, unknown>> {
  try {
    const all = await db.uiState.toArray()
    const result: Record<string, unknown> = {}
    for (const { key, value } of all) {
      result[key] = value
    }
    return result
  } catch (err) {
    logger.warn('[Persistence] loadAllUIState failed:', err)
    return {}
  }
}

/** ลบ UI state ทั้งหมด */
export async function clearAllUIState(): Promise<void> {
  try {
    await db.uiState.clear()
  } catch (err) {
    logger.warn('[Persistence] clearAllUIState failed:', err)
    throw err
  }
}

/** ลบทุกอย่างใน IndexedDB */
export async function clearAllPersistence(): Promise<void> {
  await Promise.all([clearAllDatasets(), clearAllUIState()])
}

/** ประมาณขนาดข้อมูลที่ใช้ใน IndexedDB (bytes) */
export async function estimateStorageUsage(): Promise<number> {
  try {
    if ('storage' in navigator && 'estimate' in navigator.storage) {
      const estimate = await navigator.storage.estimate()
      return estimate.usage ?? 0
    }
    return 0
  } catch {
    return 0
  }
}
