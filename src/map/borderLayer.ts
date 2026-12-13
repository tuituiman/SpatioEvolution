/**
 * borderLayer.ts — Static Administrative Boundaries
 * วาดเส้นแบ่ง จังหวัด/อำเภอ ตลอดเวลาเพื่อให้แผนที่ดูชัดเจน
 */
import L from 'leaflet'
import { registry } from '../data/registry'
import { getMap, PANES } from './mapController'
import { cleanName, findProvinceInProps } from '../data/thaiNormalizer'
import { useAppStore, type AppState } from '../store/useAppStore'
import { getLocKeys, isInScope, type ScopeFilters } from './layerUtils'

let _provinceBorder: L.GeoJSON | null = null
let _districtBorder: L.GeoJSON | null = null
let _subdistrictBorder: L.GeoJSON | null = null
let _currentScopeProvinces: Set<string> | null = null
let _currentScopeFilters: ScopeFilters | null = null

/** Mount เส้นขอบจังหวัด อำเภอ ตำบล (เฉพาะระดับที่ใช้งานจริง เพื่อลด DOM/Canvas paths) */
export function mountBorders(level: AppState['adminLevel'] = 'province'): void {
  const map = getMap()
  if (!map) return

  // 1. เส้นขอบจังหวัด
  if (!_provinceBorder) {
    const provFeatures = registry.getFeatures('province')
    if (provFeatures.length > 0) {
      _provinceBorder = L.geoJSON({ type: 'FeatureCollection', features: provFeatures } as any, {
        pane: PANES.BORDER.name,
        style: { fill: false, color: '#475569', weight: 1.2, opacity: 0.6, interactive: false }
      })
    }
  }
  if (_provinceBorder && !map.hasLayer(_provinceBorder)) _provinceBorder.addTo(map)

  // 2. เส้นขอบอำเภอ (สร้างเฉพาะเมื่อระดับอำเภอหรือตำบล)
  if (level === 'district' || level === 'subdistrict') {
    if (!_districtBorder) {
      const distFeatures = registry.getFeatures('district')
      if (distFeatures.length > 0) {
        _districtBorder = L.geoJSON({ type: 'FeatureCollection', features: distFeatures } as any, {
          pane: PANES.BORDER.name,
          style: { fill: false, color: '#94a3b8', weight: 0.5, opacity: 0.4, interactive: false }
        })
      }
    }
    if (_districtBorder && !map.hasLayer(_districtBorder)) _districtBorder.addTo(map)
  }

  // 3. เส้นขอบตำบล (สร้างเฉพาะเมื่อระดับตำบล)
  if (level === 'subdistrict') {
    if (!_subdistrictBorder) {
      const subFeatures = registry.getFeatures('subdistrict')
      if (subFeatures.length > 0) {
        _subdistrictBorder = L.geoJSON({ type: 'FeatureCollection', features: subFeatures } as any, {
          pane: PANES.BORDER.name,
          style: { fill: false, color: '#cbd5e1', weight: 0.3, opacity: 0, interactive: false }
        })
      }
    }
    if (_subdistrictBorder && !map.hasLayer(_subdistrictBorder)) _subdistrictBorder.addTo(map)
  }
}

/** อัปเดตการแสดงผลตาม Admin Level (และรักษาสถานะ Scope) */
export function updateBorderVisibility(level: AppState['adminLevel']): void {
  mountBorders(level)
  if (!_provinceBorder) return

  const baseMapStyle = useAppStore.getState().baseMapStyle
  const showBaseMap = useAppStore.getState().showBaseMap
  const showBoundaries = useAppStore.getState().showBoundaries
  const showZeroAreas = useAppStore.getState().showZeroAreas

  // "มีพื้นหลังขาว" ถ้า:
  // 1. เปิดระเบิดสีระบายขอบเขต (showBoundaries) และ เปิดระบายพื้นที่ว่างเป็นสีขาวทึบ (showZeroAreas)
  // 2. หรือเปิดแผนที่ฐานแบบสว่างปกติ (showBaseMap และ baseMapStyle เป็น street)
  const isWhiteBg = (showBoundaries && showZeroAreas) || (showBaseMap && baseMapStyle === 'street')

  // กำหนดสีกรอบแผนที่แบบมีคอนทราสต์สูงตามธีมพื้นหลัง
  const provColor = isWhiteBg ? '#0f172a' : '#ffffff' // จังหวัด: ดำเข้มชัดเจน / ขาวเด่นชัด
  const distColor = isWhiteBg ? '#334155' : '#cbd5e1' // อำเภอ: Slate-700 / เทา Slate-300
  const subColor = isWhiteBg ? '#64748b' : '#94a3b8'  // ตำบล: Slate-500 / เทา Slate-400

  const applyStyle = (layer: L.GeoJSON | null, style: { opacity: number; weight: number; color: string }, layerLevel: AppState['adminLevel']) => {
    if (!layer) return
    layer.eachLayer((l: L.Layer) => {
      const f = (l as L.GeoJSON).feature as { properties: Record<string, unknown> }
      if (!f) return

      let inScope = true
      if (_currentScopeFilters) {
        if (layerLevel === 'province') {
          const { pCode } = getLocKeys(f.properties, 'province')
          inScope = _currentScopeFilters.rules === null || _currentScopeFilters.rules.some(r => !r.pCodes || r.pCodes.has(pCode))
        } else {
          const { pCode, aCode, tCode } = getLocKeys(f.properties, layerLevel)
          inScope = isInScope(pCode, aCode, _currentScopeFilters, tCode)
        }
      } else if (_currentScopeProvinces) {
        const p = findProvinceInProps(f.properties)
        inScope = _currentScopeProvinces.has(p)
      }

      if (!inScope) {
        ; (l as L.Path).setStyle({ opacity: 0, weight: 0 })
      } else {
        ; (l as L.Path).setStyle(style)
      }
    })
  }

  const map = getMap()
  if (!map) return

  if (level === 'province') {
    // แสดงเฉพาะเส้นขอบจังหวัด
    if (!map.hasLayer(_provinceBorder)) _provinceBorder.addTo(map)
    if (_districtBorder && map.hasLayer(_districtBorder)) map.removeLayer(_districtBorder)
    if (_subdistrictBorder && map.hasLayer(_subdistrictBorder)) map.removeLayer(_subdistrictBorder)

    applyStyle(_provinceBorder, { opacity: 0.85, weight: 1.5, color: provColor }, 'province')
  } else if (level === 'district') {
    // แสดงขอบจังหวัด + ขอบอำเภอ
    if (!map.hasLayer(_provinceBorder)) _provinceBorder.addTo(map)
    if (_districtBorder && !map.hasLayer(_districtBorder)) _districtBorder.addTo(map)
    if (_subdistrictBorder && map.hasLayer(_subdistrictBorder)) map.removeLayer(_subdistrictBorder)

    applyStyle(_provinceBorder, { opacity: 1.0, weight: 1.8, color: provColor }, 'province')
    applyStyle(_districtBorder, { opacity: 0.75, weight: 0.8, color: distColor }, 'district')
  } else {
    // แสดงขอบจังหวัด + ขอบอำเภอ + ขอบตำบล
    if (!map.hasLayer(_provinceBorder)) _provinceBorder.addTo(map)
    if (_districtBorder && !map.hasLayer(_districtBorder)) _districtBorder.addTo(map)
    if (_subdistrictBorder && !map.hasLayer(_subdistrictBorder)) _subdistrictBorder.addTo(map)

    applyStyle(_provinceBorder, { opacity: 1.0, weight: 2.0, color: provColor }, 'province')
    applyStyle(_districtBorder, { opacity: 0.85, weight: 1.2, color: distColor }, 'district')
    applyStyle(_subdistrictBorder, { opacity: 0.75, weight: 0.5, color: subColor }, 'subdistrict')
  }

  // ค้ำประกัน Z-Index ชั้นเส้นแบ่ง: ให้ระดับย่อยอยู่หลังสุด -> จังหวัดทับอยู่หน้าสุดเสมอ
  if (_subdistrictBorder && map.hasLayer(_subdistrictBorder)) {
    try { _subdistrictBorder.bringToFront() } catch { }
  }
  if (_districtBorder && map.hasLayer(_districtBorder)) {
    try { _districtBorder.bringToFront() } catch { }
  }
  if (_provinceBorder && map.hasLayer(_provinceBorder)) {
    try { _provinceBorder.bringToFront() } catch { }
  }
}

export function destroyBorders(): void {
  const map = getMap()
  if (map) {
    if (_provinceBorder) { try { map.removeLayer(_provinceBorder) } catch { } }
    if (_districtBorder) { try { map.removeLayer(_districtBorder) } catch { } }
    if (_subdistrictBorder) { try { map.removeLayer(_subdistrictBorder) } catch { } }
  }
  _provinceBorder = null
  _districtBorder = null
  _subdistrictBorder = null
  _currentScopeProvinces = null
  _currentScopeFilters = null
}

/**
 * ซ่อนเส้น border ในพื้นที่นอก scope
 * scopeOrProvinces = null → แสดงทั้งหมดตามปกติ
 */
export function applyBorderScope(scopeOrProvinces: ScopeFilters | Set<string> | null, level: AppState['adminLevel']): void {
  if (scopeOrProvinces && typeof scopeOrProvinces === 'object' && 'rules' in scopeOrProvinces) {
    _currentScopeFilters = scopeOrProvinces
    _currentScopeProvinces = null
  } else {
    _currentScopeFilters = null
    _currentScopeProvinces = scopeOrProvinces
      ? new Set(Array.from(scopeOrProvinces).map(p => cleanName(p)).filter(Boolean))
      : null
  }
  // สั่ง update ทันทีเพื่อให้ mask ทำงาน
  updateBorderVisibility(level)
}
