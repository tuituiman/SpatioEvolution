/**
 * choroplethLayer.ts — ควบคุม Layer แผนที่ระบายสี (Choropleth)
 */
import L from 'leaflet'
import { registry } from '../data/registry'
import { getDictValue, getDictColor } from '../data/aggregator'
import { getMap, PANES, getColor, calcBreaks } from './mapController'
import { getLocKeys, makeTooltip, getScopeFilters, isInScope } from './layerUtils'
import { useAppStore, type AppState } from '../store/useAppStore'

let _layer: L.GeoJSON | null = null
let _currentBreaks: number[] = []
let _currentLevel: string = ''

/**
 * คำนวณรูปแบบสไตล์ที่เหมาะสมกับธีมแผนที่ฐาน (Base Map Style) อย่างอัจฉริยะ
 */
function getChoroplethStyle(
  inScope: boolean,
  val: number,
  color: string,
  showZeroAreas: boolean,
  directColor?: string | null
) {
  const hasData = (val > 0) || !!directColor
  const activeColor = directColor || color

  if (!inScope) {
    // 1. แผนที่ที่ไม่ได้เลือก ให้ลบออกชั่วคราว (ซ่อน 100% ไร้รอยบดบัง)
    return { fillColor: 'transparent', fillOpacity: 0, color: 'transparent', weight: 0, opacity: 0 }
  }

  if (!hasData) {
    // 2. พื้นหลังของ scope ที่เลือก อยากให้ default สีทึบเหมือนเดิม (เทาอ่อน/ขาวทึบ 100%)
    if (!showZeroAreas) {
      // ซ่อนสีพื้นหลังว่างเปล่า 0/null เพื่อให้เห็นภูมิประเทศด้านล่างแยกต่างหาก
      return { fillColor: 'transparent', fillOpacity: 0, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
    }
    return { fillColor: '#f8fafc', fillOpacity: 1.0, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
  }

  // พื้นที่แอกทีฟที่มีข้อมูล ถมแบบทึบ 100% เพื่อความสม่ำเสมอและสวยงามของตัวแผนที่หลัก
  return { fillColor: activeColor, fillOpacity: 1.0, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
}

export function mountChoropleth(level: AppState['adminLevel']): void {
  const map = getMap()
  if (!map || (_layer && _currentLevel === level && map.hasLayer(_layer))) return

  if (_layer) {
    try { map.removeLayer(_layer) } catch { /* ignore */ }
    _layer = null
  }
  _currentLevel = level; _currentBreaks = []

  const features = registry.getFeatures(level)
  if (features.length === 0) return

  const showZeroAreas = useAppStore.getState().showZeroAreas

  _layer = L.geoJSON(features as any, {
    pane: PANES.CHOROPLETH.name,
    style: () => getChoroplethStyle(true, 0, '#f8fafc', showZeroAreas),
  }).addTo(map)
}

export function updateChoropleth(
  dictionary: any,
  dateKey: string,
  level: AppState['adminLevel'],
  palette: AppState['palette'],
  scope: AppState['scope'],
  isColorOnly: boolean,
  forcedBreaks?: number[]
): void {
  void isColorOnly
  if (!_layer) return
  const filters = getScopeFilters(scope)
  const scopedValues: number[] = []

  const storeState = useAppStore.getState()
  const showZeroAreas = storeState.showZeroAreas
  const colorMode = storeState.colorMode
  const customColors = storeState.customColors
  const numClasses = storeState.numClasses
  const language = storeState.language
  const hideValue = colorMode === 'custom' && !storeState.dataKeys.value && !!storeState.dataKeys.color
  const useForced = Boolean(forcedBreaks && forcedBreaks.length > 0)

  interface CachedLayerInfo {
    layer: any
    p: string
    a: string
    t: string
    pCode: string
    aCode: string
    tCode: string
    val: number
    inScope: boolean
  }
  const pass1Cache: CachedLayerInfo[] | null = useForced ? null : []

  // Pass 1: Gather all scoped values (only if breaks are not forced)
  if (pass1Cache) {
    _layer.eachLayer((l: any) => {
      const props = l.feature.properties
      const { p, a, t, pCode, aCode, tCode } = getLocKeys(props, level)
      const val = getDictValue(dictionary, dateKey, p, a, t, level, pCode, aCode, tCode)
      const inScope = isInScope(pCode, aCode, filters, tCode)
      if (inScope && val > 0) {
        scopedValues.push(val)
      }
      pass1Cache.push({ layer: l, p, a, t, pCode, aCode, tCode, val, inScope })
    })
  }

  const breaks = useForced
    ? (forcedBreaks as number[])
    : (scopedValues.length > 0 ? calcBreaks(scopedValues, numClasses) : [])

  const applyLayer = (
    l: any,
    p: string,
    a: string,
    t: string,
    pCode: string,
    aCode: string,
    tCode: string,
    val: number,
    inScope: boolean
  ) => {
    // บังคับจำรหัสไว้เสมอ (สำคัญมากตอนสลับโหมดกลับมา)
    l._spatioPCode = pCode
    l._spatioACode = aCode
    l._spatioTCode = tCode
    l._spatioValue = val

    // ดึงรหัสสีระบุเองเฉพาะเมื่อเลือกโหมด 'custom'
    const directColor = colorMode === 'custom'
      ? getDictColor(dictionary, dateKey, p, a, t, level, pCode, aCode, tCode)
      : null

    const valColor = val > 0 && breaks.length > 0
      ? getColor(val, breaks, palette, customColors)
      : '#f8fafc'

    const style = getChoroplethStyle(inScope, val, valColor, showZeroAreas, directColor)
    const cacheColorKey = `${style.fillColor}_${style.fillOpacity}_${style.color}_${style.weight}`

    if (l._lastSpatioColor !== cacheColorKey) {
      l.setStyle(style)
      l._lastSpatioColor = cacheColorKey
    }

    // จัดการ Tooltip: อัปเดตเนื้อหาในตำแหน่งเดิม (ไม่สร้าง L.Tooltip ใหม่ทุก tick)
    const hasData = (val > 0) || !!directColor
    const nextTooltipKey = (inScope && hasData) ? `${val}_${directColor ? 1 : 0}_${hideValue ? 1 : 0}_${language}` : ''
    if (l._lastTooltipKey !== nextTooltipKey) {
      if (nextTooltipKey) {
        const html = makeTooltip(p, a, t, val, level, hideValue)
        if (typeof l.getTooltip === 'function' && l.getTooltip()) {
          l.setTooltipContent(html)
        } else {
          l.bindTooltip(html, { sticky: true, className: 'spatio-tooltip', opacity: 1 })
        }
      } else if (l._lastTooltipKey) {
        try { l.unbindTooltip() } catch { /* ignore */ }
      }
      l._lastTooltipKey = nextTooltipKey
    }
  }

  // Pass 2: Apply styles with the finalized breaks
  if (pass1Cache) {
    for (let i = 0; i < pass1Cache.length; i++) {
      const it = pass1Cache[i]
      applyLayer(it.layer, it.p, it.a, it.t, it.pCode, it.aCode, it.tCode, it.val, it.inScope)
    }
  } else {
    _layer.eachLayer((l: any) => {
      const props = l.feature.properties
      const { p, a, t, pCode, aCode, tCode } = getLocKeys(props, level)
      const val = getDictValue(dictionary, dateKey, p, a, t, level, pCode, aCode, tCode)
      const inScope = isInScope(pCode, aCode, filters, tCode)
      applyLayer(l, p, a, t, pCode, aCode, tCode, val, inScope)
    })
  }

  _currentBreaks = breaks
}

export function clearChoroplethColors(scope: AppState['scope'], level: AppState['adminLevel']): void {
  if (!_layer) return
  const filters = getScopeFilters(scope)
  const showZeroAreas = useAppStore.getState().showZeroAreas

  _layer.eachLayer((l: any) => {
    const { pCode, aCode, tCode } = getLocKeys(l.feature.properties, level)
    const inScope = isInScope(pCode, aCode, filters, tCode)

    const style = getChoroplethStyle(inScope, 0, '#f8fafc', showZeroAreas)
    const cacheColorKey = `${style.fillColor}_${style.fillOpacity}_${style.color}_${style.weight}`

    if (l._lastSpatioColor !== cacheColorKey) {
      l.setStyle(style)
      l._lastSpatioColor = cacheColorKey
    }
    l._spatioValue = 0

    // เมื่อล้างค่า ให้ล้าง Tooltip ออกด้วย เพื่อป้องกันข้อผิดพลาดการเกิดกล่องเปล่า
    if (l._lastTooltipKey) {
      try { l.unbindTooltip() } catch { /* ignore */ }
      l._lastTooltipKey = ''
    }
  })
}

export function maskChoropleth(scope: AppState['scope'], level: AppState['adminLevel']): void { clearChoroplethColors(scope, level) }
export function destroyChoropleth(): void {
  if (_layer) {
    try { getMap()?.removeLayer(_layer) } catch { /* ignore */ }
    _layer = null
  }
  _currentLevel = ''
  _currentBreaks = []
}
export function forceRedrawChoropleth(): void {
  if (_layer) {
    _layer.eachLayer((l: any) => {
      delete l._lastSpatioColor
    })
  }
}
export function getCurrentBreaks(): number[] { return _currentBreaks }


