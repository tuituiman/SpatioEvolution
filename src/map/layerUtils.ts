import { getLocKeys as getLocKeysRaw, makeTooltip as makeTooltipRaw } from '../data/aggregator'
import { cleanName, PROVINCE_CODE_MAP } from '../data/thaiNormalizer'
import { getProvincesInZone } from '../data/healthZones'
import type { AppState } from '../store/useAppStore'
import { locationResolver } from '../data/locationResolver'
import { getActiveScopeItems } from '../utils/scopeHelpers'

export interface CompiledScopeRule {
  pCodes: Set<string> | null
  aCode: string | null
  tCode: string | null
}

export interface ScopeFilters {
  rules: CompiledScopeRule[] | null
  scopePCodes: Set<string> | null
  scopeACode: string | null
  scopeTCode: string | null
}

/** แกะรหัสและชื่อสถานที่จาก GeoJSON Properties */
export const getLocKeys = getLocKeysRaw

/** ป้องกัน XSS เมื่อแทรกข้อความจากไฟล์นำเข้าใน HTML string */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** สร้างเนื้อหา Tooltip มาตรฐาน */
export function makeTooltip(p: string, a: string, t: string, val: number, level: AppState['adminLevel'], hideValue: boolean = false): string {
  return makeTooltipRaw(p, a, t, val, level, hideValue)
}

const PROVINCE_NAME_TO_CODE = new Map<string, string>(
  Object.entries(PROVINCE_CODE_MAP).map(([code, name]) => [cleanName(name), code])
)

/** หาจุดกึ่งกลางของพื้นที่ (พร้อมระบบ Cache - ไม่สร้าง Leaflet layers ชั่วคราว) */
export function getCentroid(feature: any): [number, number] | null {
  if (!feature) return null
  const props = feature.properties || {}
  if (props._spatioCentroid) {
    const cached = props._spatioCentroid
    if (Array.isArray(cached) && cached.length === 2 && !isNaN(cached[0]) && !isNaN(cached[1])) {
      return cached as [number, number]
    }
  }

  const geom = feature.geometry as { type?: string; coordinates?: unknown } | undefined
  if (!geom || !Array.isArray(geom.coordinates)) return null

  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity

  const scanRings = (rings: number[][][]) => {
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const lng = ring[i][0]
        const lat = ring[i][1]
        if (lat < minLat) minLat = lat
        if (lat > maxLat) maxLat = lat
        if (lng < minLng) minLng = lng
        if (lng > maxLng) maxLng = lng
      }
    }
  }

  if (geom.type === 'Polygon') {
    scanRings(geom.coordinates as number[][][])
  } else if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates as number[][][][]) {
      scanRings(poly)
    }
  } else {
    return null
  }

  if (!isFinite(minLat) || !isFinite(minLng)) return null
  const result: [number, number] = [(minLat + maxLat) / 2, (minLng + maxLng) / 2]
  if (feature.properties) {
    props._spatioCentroid = result
  }
  return result
}

/** แปลงค่า Scope จาก Store ให้เป็น "บาร์โค้ด" (Codes) ที่ใช้งานได้จริง รองรับหลายพื้นที่ข้ามระดับ */
export function getScopeFilters(scope: AppState['scope']): ScopeFilters {
  const items = getActiveScopeItems(scope)
  if (items.length === 0) {
    return { rules: null, scopePCodes: null, scopeACode: null, scopeTCode: null }
  }

  const rules: CompiledScopeRule[] = []
  const unionPCodes = new Set<string>()

  for (const item of items) {
    if (item.region === 'all' && item.province === 'all') {
      return { rules: null, scopePCodes: null, scopeACode: null, scopeTCode: null }
    }
    if (item.province !== 'all') {
      const cleanedProv = cleanName(item.province)
      const pCode = PROVINCE_NAME_TO_CODE.get(cleanedProv) || locationResolver.resolve(item.province, '', '')?.pCode
      if (!pCode) continue

      let aCode: string | null = null
      let tCode: string | null = null
      if (item.district !== 'all') {
        const resDist = locationResolver.resolve(item.province, item.district, '')
        if (!resDist?.aCode) continue
        aCode = resDist.aCode
        if (item.subdistrict && item.subdistrict !== 'all') {
          const resSub = locationResolver.resolve(item.province, item.district, item.subdistrict)
          if (!resSub?.tCode) continue
          tCode = resSub.tCode
        }
      }
      unionPCodes.add(pCode)
      rules.push({ pCodes: new Set([pCode]), aCode, tCode })
    } else if (item.region !== 'all') {
      const provinceNames = getProvincesInZone(Number(item.region))
      const codes = provinceNames.map(n => {
        const cleaned = cleanName(n)
        return PROVINCE_NAME_TO_CODE.get(cleaned) || locationResolver.resolve(n, '', '')?.pCode
      }).filter(Boolean) as string[]
      if (codes.length === 0) continue
      codes.forEach(c => unionPCodes.add(c))
      rules.push({ pCodes: new Set(codes), aCode: null, tCode: null })
    }
  }

  return {
    rules,
    scopePCodes: unionPCodes.size > 0 ? unionPCodes : new Set<string>(),
    scopeACode: rules.length === 1 ? rules[0].aCode : null,
    scopeTCode: rules.length === 1 ? rules[0].tCode : null,
  }
}

/** ตรวจสอบว่า Location นี้อยู่ใน Scope หรือไม่ (รองรับ Multi-Area Union ข้ามระดับ) */
export function isInScope(pCode: string, aCode: string, filters: ScopeFilters, tCode?: string) {
  if (filters.rules === null) return true
  if (filters.rules.length === 0) return false
  return filters.rules.some(rule => {
    const inProv = !rule.pCodes || rule.pCodes.has(pCode)
    const inDist = !rule.aCode || !aCode || aCode === rule.aCode
    const inSub = !rule.tCode || !tCode || tCode === rule.tCode
    return inProv && inDist && inSub
  })
}
