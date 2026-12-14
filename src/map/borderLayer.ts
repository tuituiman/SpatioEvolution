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
let _lastEffectiveShowBaseMap: boolean | undefined = undefined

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

export interface BorderLevelStyleSpec {
  level: AppState['adminLevel']
  color: string
  weight: number
  opacity: number
}

/** Shared bottom-to-top border stroke styles for main map, ExtraMapWidget, and canvas renderer */
export function getBorderLevelStyles(
  level: AppState['adminLevel'],
  isWhiteBg: boolean
): BorderLevelStyleSpec[] {
  const provColor = isWhiteBg ? '#0f172a' : '#ffffff'
  const distColor = isWhiteBg ? '#334155' : '#cbd5e1'
  const subColor = isWhiteBg ? '#64748b' : '#94a3b8'

  if (level === 'province') {
    return [{ level: 'province', color: provColor, weight: 1.5, opacity: 0.85 }]
  }
  if (level === 'district') {
    return [
      { level: 'district', color: distColor, weight: 0.8, opacity: 0.75 },
      { level: 'province', color: provColor, weight: 1.8, opacity: 1.0 },
    ]
  }
  return [
    { level: 'subdistrict', color: subColor, weight: 0.5, opacity: 0.75 },
    { level: 'district', color: distColor, weight: 1.2, opacity: 0.85 },
    { level: 'province', color: provColor, weight: 2.0, opacity: 1.0 },
  ]
}

/** อัปเดตการแสดงผลตาม Admin Level (และรักษาสถานะ Scope) */
export function updateBorderVisibility(level: AppState['adminLevel'], effectiveShowBaseMap?: boolean): void {
  if (effectiveShowBaseMap !== undefined) {
    _lastEffectiveShowBaseMap = effectiveShowBaseMap
  }
  mountBorders(level)
  if (!_provinceBorder) return

  const store = useAppStore.getState()
  const baseMapStyle = store.baseMapStyle
  const showBaseMap = effectiveShowBaseMap ?? _lastEffectiveShowBaseMap ?? store.showBaseMap
  const showBoundaries = store.showBoundaries
  const showZeroAreas = store.showZeroAreas

  // "มีพื้นหลังขาว" ถ้า:
  // 1. เปิดระเบิดสีระบายขอบเขต (showBoundaries) และ เปิดระบายพื้นที่ว่างเป็นสีขาวทึบ (showZeroAreas)
  // 2. หรือเปิดแผนที่ฐานแบบสว่างปกติ (showBaseMap และ baseMapStyle เป็น street)
  const isExportLightBg =
    !showBaseMap &&
    !store.canvasSettings.transparentBg &&
    store.canvasSettings.theme === 'light' &&
    typeof document !== 'undefined' &&
    Boolean(document.getElementById('spatio-map-export-wrapper'))
  const isWhiteBg =
    (showBoundaries && showZeroAreas) ||
    (showBaseMap && baseMapStyle === 'street') ||
    isExportLightBg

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

      const targetStyle = inScope ? style : { opacity: 0, weight: 0, color: style.color }
      const styleKey = inScope ? `${style.opacity}_${style.weight}_${style.color}` : 'hidden'
      const cached = l as L.Path & { _lastBorderStyleKey?: string }
      if (cached._lastBorderStyleKey !== styleKey) {
        cached.setStyle(targetStyle)
        cached._lastBorderStyleKey = styleKey
      }
    })
  }

  const map = getMap()
  if (!map) return

  const layerByLevel: Record<AppState['adminLevel'], L.GeoJSON | null> = {
    province: _provinceBorder,
    district: _districtBorder,
    subdistrict: _subdistrictBorder,
  }
  const activeSpecs = getBorderLevelStyles(level, isWhiteBg)
  const activeSet = new Set(activeSpecs.map(s => s.level))

  ;(['subdistrict', 'district', 'province'] as const).forEach(lvl => {
    const lyr = layerByLevel[lvl]
    if (!activeSet.has(lvl) && lyr && map.hasLayer(lyr)) {
      map.removeLayer(lyr)
    }
  })

  activeSpecs.forEach(spec => {
    const lyr = layerByLevel[spec.level]
    if (!lyr) return
    if (!map.hasLayer(lyr)) lyr.addTo(map)
    applyStyle(lyr, { opacity: spec.opacity, weight: spec.weight, color: spec.color }, spec.level)
  })

  // ค้ำประกัน Z-Index ชั้นเส้นแบ่ง: ให้ระดับย่อยอยู่หลังสุด -> จังหวัดทับอยู่หน้าสุดเสมอ
  if (_subdistrictBorder && map.hasLayer(_subdistrictBorder)) {
    try { _subdistrictBorder.bringToFront() } catch { /* ignore */ }
  }
  if (_districtBorder && map.hasLayer(_districtBorder)) {
    try { _districtBorder.bringToFront() } catch { /* ignore */ }
  }
  if (_provinceBorder && map.hasLayer(_provinceBorder)) {
    try { _provinceBorder.bringToFront() } catch { /* ignore */ }
  }
}

export function destroyBorders(): void {
  const map = getMap()
  if (map) {
    if (_provinceBorder) { try { map.removeLayer(_provinceBorder) } catch { /* ignore */ } }
    if (_districtBorder) { try { map.removeLayer(_districtBorder) } catch { /* ignore */ } }
    if (_subdistrictBorder) { try { map.removeLayer(_subdistrictBorder) } catch { /* ignore */ } }
  }
  _provinceBorder = null
  _districtBorder = null
  _subdistrictBorder = null
  _currentScopeProvinces = null
  _currentScopeFilters = null
  _lastEffectiveShowBaseMap = undefined
}

/**
 * ซ่อนเส้น border ในพื้นที่นอก scope
 * scopeOrProvinces = null → แสดงทั้งหมดตามปกติ
 */
export function applyBorderScope(
  scopeOrProvinces: ScopeFilters | Set<string> | null,
  level: AppState['adminLevel'],
  effectiveShowBaseMap?: boolean
): void {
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
  updateBorderVisibility(level, effectiveShowBaseMap)
}
