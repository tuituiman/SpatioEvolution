/**
 * pointLayer.ts — Coordinate Points Layer Renderer for Leaflet
 * รองรับการพล็อตพิกัดจริง Lat/Lng 3 รูปแบบ: กลุ่มหมุด (Cluster), ความร้อน (Heatmap), ขนาดเชิงสถิติ (Proportional)
 * สัมพันธ์กับมิติเวลารายวัน/สัปดาห์ (Timeline) และการสะสมความถี่
 */
import L from 'leaflet'
import { useAppStore, type AppState, type DataKeys, type IngestionMode, type PeriodBucket } from '../store/useAppStore'
import { parseDate, toDateKey, isValidWideTimeHeader } from '../data/dateParser'
import { STATIC_KEY } from '../data/aggregator'
import { COLOR_PALETTES, PANES, getMap, getColor } from './mapController'
import { escapeHtml, getLocKeys, getScopeFilters, isInScope } from './layerUtils'
import { isPointInScope } from '../data/healthZones'
import { registry } from '../data/registry'
import { createPointMarker, isExplicitCssColor, POINT_SHAPES, type PointShape } from './pointShapes'
import {
  computeKdeGrid,
  computeKdeGlobalStats,
  getContrastingStroke,
  renderKdeSurface,
  type KdeBandwidthMode,
  type KdeKernel,
  type KdePoint,
  type KdeScaleMode,
  type KdeSurfaceResult,
} from './kdeEngine'

export { isExplicitCssColor, POINT_SHAPES, type PointShape }

// Module-level layer groups to keep track of Leaflet point overlays
let _pointLayerGroup: L.LayerGroup | null = null

export const POINT_CATEGORY_PALETTE = [
  '#3b82f6', // Blue
  '#ef4444', // Red
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#8b5cf6', // Violet
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#84cc16', // Lime
  '#f97316', // Orange
  '#6366f1', // Indigo
]

export interface PointCategoryEntry {
  label: string
  color: string
  shape: PointShape
}

export function isWideCoordinateDataset(
  rawRows: Record<string, unknown>[],
  dataKeys: DataKeys,
  periods: PeriodBucket[],
  ingestionMode: IngestionMode
): boolean {
  if (rawRows.length === 0 || !dataKeys.lat || !dataKeys.lng || !!dataKeys.date) return false
  if (ingestionMode === 'admin_static' || ingestionMode === 'coord_static') return false
  if (periods.length === 1 && periods[0]?.key === STATIC_KEY) return false
  const geoCols = new Set([
    dataKeys.lat,
    dataKeys.lng,
    dataKeys.province,
    dataKeys.district,
    dataKeys.subdistrict,
    dataKeys.color,
    dataKeys.value,
  ].filter(Boolean))
  return Object.keys(rawRows[0] || {}).some(c => !geoCols.has(c) && isValidWideTimeHeader(c))
}

export function hasNumericPointValues(state: {
  rawRows: Record<string, unknown>[]
  dataKeys: DataKeys
  periods: PeriodBucket[]
  ingestionMode: IngestionMode
}): boolean {
  if (state.dataKeys.value) return true
  return isWideCoordinateDataset(state.rawRows, state.dataKeys, state.periods, state.ingestionMode)
}

export function buildPointCategoryColorMap(rawColors: (string | undefined)[]): Map<string, string> {
  const categories = new Set<string>()
  rawColors.forEach(c => {
    const s = (c || '').trim()
    if (s && !isExplicitCssColor(s)) {
      categories.add(s)
    }
  })
  const sorted = Array.from(categories).sort((a, b) => a.localeCompare(b))
  const map = new Map<string, string>()
  sorted.forEach((cat, idx) => {
    map.set(cat, POINT_CATEGORY_PALETTE[idx % POINT_CATEGORY_PALETTE.length])
  })
  return map
}

const _catLabelsCache = new WeakMap<Record<string, unknown>[], Map<string, string[]>>()

export function getPointCategoryEntries(
  rawRows: Record<string, unknown>[],
  dataKeys: DataKeys,
  overrides?: Record<string, { color?: string; shape?: PointShape }>
): PointCategoryEntry[] {
  if (!dataKeys.color || rawRows.length === 0) return []
  let byCol = _catLabelsCache.get(rawRows)
  let sorted = byCol?.get(dataKeys.color)
  if (!sorted) {
    const categories = new Set<string>()
    for (let i = 0; i < rawRows.length; i++) {
      const s = String(rawRows[i][dataKeys.color] ?? '').trim()
      if (s && !isExplicitCssColor(s)) {
        categories.add(s)
      }
    }
    sorted = Array.from(categories).sort((a, b) => a.localeCompare(b))
    if (!byCol) {
      byCol = new Map()
      _catLabelsCache.set(rawRows, byCol)
    }
    byCol.set(dataKeys.color, sorted)
  }
  return sorted.map((label, idx) => {
    const ov = overrides?.[label]
    return {
      label,
      color: ov?.color || POINT_CATEGORY_PALETTE[idx % POINT_CATEGORY_PALETTE.length],
      shape: ov?.shape || POINT_SHAPES[idx % POINT_SHAPES.length],
    }
  })
}

export function getPointCategoryLegend(): PointCategoryEntry[] {
  const { rawRows, dataKeys, pointCategoryStyles } = useAppStore.getState()
  return getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
}

export interface PointRecord {
  lat: number
  lng: number
  value: number
  label?: string
  dateKey?: string
  color?: string
  category?: string
}

/** เคลียร์เลเยอร์จุดพิกัดทั้งหมดออกจากแผนที่ */
export function destroyPointLayer(): void {
  const map = getMap()
  if (_pointLayerGroup) {
    if (map) {
      try { map.removeLayer(_pointLayerGroup) } catch { /* ignore */ }
    }
    _pointLayerGroup.clearLayers()
    _pointLayerGroup = null
  }
}

interface ParsedFixedCoordRow {
  lat: number
  lng: number
  rawColor: string
  stationKey: string
  rawLabel: string
  staticVal: number
  row: Record<string, unknown>
}

interface ParsedDynamicCoordRow {
  lat: number
  lng: number
  val: number
  rawColor: string
  aggKey: string
  rawLabel: string
}

const _fixedCoordCache = new WeakMap<Record<string, unknown>[], Map<string, { timeCols: string[]; rows: ParsedFixedCoordRow[] }>>()
const _dynamicCoordCache = new WeakMap<Record<string, unknown>[], Map<string, Map<string, ParsedDynamicCoordRow[]>>>()

function getCoordCacheSig(dataKeys: DataKeys, extra: string): string {
  return `${dataKeys.lat}|${dataKeys.lng}|${dataKeys.date}|${dataKeys.value}|${dataKeys.color}|${dataKeys.province}|${dataKeys.district}|${extra}`
}

/** 
 * แกะข้อมูลดิบจาก Zustand rows ออกเป็นรายการจุดพิกัดจริงสัมพันธ์กับ Timeline 
 */
export function getActiveCoordinatesSlice(overridePeriodKeys?: string[], overrideScope?: AppState['scope']): PointRecord[] {
  const store = useAppStore.getState()
  const { rawRows, dataKeys, periods, currentStep, isCumulative, selectedPeriods, groupingMode, ingestionMode, scope, language, timelineStartKey } = store
  const activeScope = overrideScope ?? scope
  const isTh = language === 'th'
  const fallbackPointLabel = isTh ? 'จุดพิกัด' : 'Point'

  if (rawRows.length === 0 || !dataKeys.lat || !dataKeys.lng) return []

  const hasDateCol = !!dataKeys.date
  const hasValCol = !!dataKeys.value
  const hasColorCol = !!dataKeys.color

  // ดึงช่วงเวลาที่แอกทีฟ
  const activePeriod = periods[currentStep]
  const isMultiSelect = selectedPeriods.size > 0

  const activeKeysSet = new Set<string>()
  if (overridePeriodKeys) {
    overridePeriodKeys.forEach(k => activeKeysSet.add(k))
  } else if (isMultiSelect) {
    selectedPeriods.forEach(k => activeKeysSet.add(k))
  } else if (isCumulative && activePeriod) {
    // สะสมตั้งแต่จุดเริ่มต้นช่วงเวลา (หรือสเตทแรก) ถึงปัจจุบัน
    const rawStart = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
    const startIdx = rawStart >= 0 && rawStart <= currentStep ? rawStart : 0
    periods.slice(startIdx, currentStep + 1).forEach(p => activeKeysSet.add(p.key))
  } else if (activePeriod) {
    activeKeysSet.add(activePeriod.key)
  }

  // แยกแยะรูปแบบข้อมูลอนุกรมเวลา
  // 1. แบบพิกัดคงที่-ค่าเปลี่ยน (Fixed points, changing values)
  const isFixedStations = ingestionMode === 'admin_static' || ingestionMode === 'coord_static' || !hasDateCol

  if (isFixedStations) {
    const isStaticMode = ingestionMode === 'admin_static' || ingestionMode === 'coord_static' || (periods.length === 1 && periods[0]?.key === STATIC_KEY)
    const fixedSig = getCoordCacheSig(dataKeys, isStaticMode ? 'static' : 'wide')
    let bySig = _fixedCoordCache.get(rawRows)
    let cached = bySig?.get(fixedSig)

    if (!cached) {
      const geoCols = new Set([dataKeys.lat, dataKeys.lng, dataKeys.province, dataKeys.district, dataKeys.subdistrict, dataKeys.color, dataKeys.value].filter(Boolean))
      const rawTimeCols = !isStaticMode ? Object.keys(rawRows[0] || {}).filter(c => !geoCols.has(c) && isValidWideTimeHeader(c)) : []
      const parsedRows: ParsedFixedCoordRow[] = []

      for (let i = 0; i < rawRows.length; i++) {
        const row = rawRows[i]
        const lat = parseFloat(String(row[dataKeys.lat] ?? '').trim())
        const lng = parseFloat(String(row[dataKeys.lng] ?? '').trim())
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue

        const rawColor = hasColorCol ? String(row[dataKeys.color] ?? '').trim() : ''
        const stationKey = rawColor
          ? `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
          : `${lat.toFixed(5)},${lng.toFixed(5)}`
        const rawLabel = String((dataKeys.province && row[dataKeys.province]) || (dataKeys.district && row[dataKeys.district]) || '')

        let staticVal = 1
        if (rawTimeCols.length === 0 && hasValCol) {
          const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
          staticVal = Number.isFinite(parsed) ? parsed : 0
        }

        parsedRows.push({ lat, lng, rawColor, stationKey, rawLabel, staticVal, row })
      }

      cached = { timeCols: rawTimeCols, rows: parsedRows }
      if (!bySig) {
        bySig = new Map()
        _fixedCoordCache.set(rawRows, bySig)
      }
      bySig.set(fixedSig, cached)
    }

    const timeCols = cached.timeCols
    let activeTimeCols: string[] = []
    if (timeCols.length > 0) {
      const periodKeyByCol = new Map<string, string>()
      for (let i = 0; i < periods.length; i++) {
        const p = periods[i]
        periodKeyByCol.set(p.key, p.key)
        periodKeyByCol.set(p.label, p.key)
      }
      activeTimeCols = timeCols.filter(col => {
        const mappedKey = periodKeyByCol.get(col) ?? col
        return activeKeysSet.has(mappedKey)
      })
    }

    const stationsMap = new Map<string, { lat: number; lng: number; label: string; val: number; color?: string }>()
    const parsedList = cached.rows

    for (let i = 0; i < parsedList.length; i++) {
      const item = parsedList[i]
      if (!isPointInScope(item.lat, item.lng, activeScope)) continue

      let rowVal = 0
      if (timeCols.length > 0) {
        for (let c = 0; c < activeTimeCols.length; c++) {
          const col = activeTimeCols[c]
          const v = parseFloat(String(item.row[col] ?? '').replace(/,/g, '').trim())
          if (Number.isFinite(v)) rowVal += v
        }
      } else {
        rowVal = item.staticVal
      }

      const existing = stationsMap.get(item.stationKey)
      if (existing) {
        existing.val += rowVal
      } else {
        stationsMap.set(item.stationKey, {
          lat: item.lat,
          lng: item.lng,
          label: item.rawLabel || fallbackPointLabel,
          val: rowVal,
          color: item.rawColor || undefined,
        })
      }
    }

    const slice: PointRecord[] = []
    stationsMap.forEach((station) => {
      if (timeCols.length > 0) {
        if (station.val <= 0) return
      } else {
        if (hasValCol && station.val <= 0 && !station.color) return
      }

      const category = (station.color && !isExplicitCssColor(station.color)) ? station.color : undefined
      slice.push({
        lat: station.lat,
        lng: station.lng,
        value: station.val,
        label: station.label,
        color: station.color,
        category,
      })
    })

    return slice
  } else {
    // 2. แบบพิกัดเปลี่ยนตำแหน่งขยับย้ายที่ตามช่วงเวลา (Moving coordinates event-based)
    const dynSig = getCoordCacheSig(dataKeys, groupingMode)
    let bySig = _dynamicCoordCache.get(rawRows)
    let byPeriod = bySig?.get(dynSig)

    if (!byPeriod) {
      byPeriod = new Map<string, ParsedDynamicCoordRow[]>()
      for (let i = 0; i < rawRows.length; i++) {
        const row = rawRows[i]
        const lat = parseFloat(String(row[dataKeys.lat] ?? '').trim())
        const lng = parseFloat(String(row[dataKeys.lng] ?? '').trim())
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue

        const parsedDate = parseDate(row[dataKeys.date], groupingMode)
        if (!parsedDate || isNaN(parsedDate.getTime())) continue
        const periodKey = toDateKey(parsedDate, groupingMode)

        let val = 1
        if (hasValCol) {
          const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
          val = Number.isFinite(parsed) ? parsed : 0
        }
        const rawColor = hasColorCol ? String(row[dataKeys.color] ?? '').trim() : ''
        if (hasValCol && val <= 0 && !rawColor) continue

        const rawLabel = String((dataKeys.province && row[dataKeys.province]) || (dataKeys.district && row[dataKeys.district]) || '')
        const aggKey = rawColor
          ? `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
          : `${lat.toFixed(5)},${lng.toFixed(5)}`

        let bucket = byPeriod.get(periodKey)
        if (!bucket) {
          bucket = []
          byPeriod.set(periodKey, bucket)
        }
        bucket.push({ lat, lng, val, rawColor, aggKey, rawLabel })
      }
      if (!bySig) {
        bySig = new Map()
        _dynamicCoordCache.set(rawRows, bySig)
      }
      bySig.set(dynSig, byPeriod)
    }

    const aggMap = new Map<string, PointRecord>()
    activeKeysSet.forEach(pKey => {
      const bucket = byPeriod!.get(pKey)
      if (!bucket) return
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i]
        if (!isPointInScope(item.lat, item.lng, activeScope)) continue
        const existing = aggMap.get(item.aggKey)
        if (existing) {
          existing.value += item.val
        } else {
          const color = item.rawColor || undefined
          const category = (color && !isExplicitCssColor(color)) ? color : undefined
          aggMap.set(item.aggKey, {
            lat: item.lat,
            lng: item.lng,
            value: item.val,
            label: item.rawLabel || fallbackPointLabel,
            color,
            category,
          })
        }
      }
    })

    return Array.from(aggMap.values())
  }
}

/** 
 * เรนเดอร์จุดพิกัดจริงลงบน Leaflet Map ตาม pointStyle
 */
export function mountPointLayer(
  overrideScope?: AppState['scope'],
  overrideBreaks?: number[],
  overrideScaleScope?: AppState['scope']
): void {
  const map = getMap()
  if (!map) return

  // ทำความสะอาดเลเยอร์จุดเก่าออกก่อน
  destroyPointLayer()

  const store = useAppStore.getState()
  const {
    pointStyle,
    palette,
    globalBreaks,
    colorMode,
    customColors,
    pointRadiusBuffer,
    language,
    dataKeys,
    rawRows,
    periods,
    ingestionMode,
    pointCategoryVisual,
    pointCategoryStyles,
    pointSize,
  } = store
  const isTh = language === 'th'
  const hasNumericVal = hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode })

  const sliceData = getActiveCoordinatesSlice(undefined, overrideScope)
  const driftRes = (window as any).driftRes
  const hasDrift = Boolean(driftRes && driftRes.trajectory && driftRes.trajectory.length >= 2)
  if (sliceData.length === 0 && !hasDrift) return

  // สร้าง LayerGroup ใหม่ใส่ใน Bubble Pane (มี Z-index 450 อยู่หน้าขอบเขตพื้นที่)
  _pointLayerGroup = L.layerGroup([], { pane: PANES.BUBBLE.name })

  const activeBreaks = (overrideBreaks && overrideBreaks.length > 0) ? overrideBreaks : globalBreaks
  const breaks = activeBreaks.length > 0 ? activeBreaks : [1, 5, 10, 50, 100]
  const categoryEntries = getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
  const categoryMap = new Map(categoryEntries.map(e => [e.label, e]))

  const resolvePointShape = (pt: PointRecord): PointShape => {
    if (pt.category && (pointCategoryVisual === 'shape' || pointCategoryVisual === 'both')) {
      return categoryMap.get(pt.category)?.shape ?? 'circle'
    }
    return 'circle'
  }

  const resolvePointColor = (pt: PointRecord, fallbackColor: string): string =>
    resolveCoordinatePointColor(pt, {
      colorMode,
      pointColorStrategy: store.pointColorStrategy,
      pointColor: fallbackColor,
      pointCategoryVisual,
      categoryMap,
      hasNumericVal,
      breaks,
      palette,
      customColors,
    })

  const basePointFallback = store.pointColor || '#3b82f6'

  const buildPointTooltip = (pt: PointRecord): string => {
    const title = escapeHtml(pt.label ?? (isTh ? 'จุดพิกัด' : 'Point'))
    const catHtml = pt.category
      ? `<div>${escapeHtml(dataKeys.color || (isTh ? 'หมวดหมู่' : 'Category'))}: <span class="text-emerald-600 dark:text-emerald-400 font-bold">${escapeHtml(pt.category)}</span></div>`
      : ''
    const valLabel = escapeHtml(dataKeys.value || (isTh ? 'ค่าตัวเลข:' : 'Value:'))
    const valHtml = hasNumericVal
      ? `<div>${valLabel} <span class="text-blue-600 dark:text-blue-400 font-bold">${pt.value.toLocaleString()}</span></div>`
      : ''
    const coordsHtml = `<div class="text-[10px] text-spatio-muted mt-0.5">${isTh ? 'พิกัด:' : 'Coords:'} ${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}</div>`
    return `
      <div class="p-1 text-spatio-text text-xs font-semibold">
        <div class="font-bold border-b border-spatio-border pb-1 mb-1">${title}</div>
        ${catHtml}
        ${valHtml}
        ${coordsHtml}
      </div>
    `
  }

  if (pointStyle === 'proportional') {
    // ── 1. Proportional Markers (ขนาดแปรผันตามค่าสถิติ + รูปร่างตามหมวดหมู่) ──
    const markers: L.Layer[] = []
    sliceData.forEach(pt => {
      if (hasNumericVal && pt.value <= 0 && !pt.color) return

      const color = resolvePointColor(pt, basePointFallback)
      const shape = resolvePointShape(pt)
      const baseRadius = Math.max(4, pointSize - 1)
      const scaleFactor = Math.sqrt(Math.max(0, pt.value)) * 2.5
      const radius = hasNumericVal ? Math.min(65, Math.max(baseRadius, baseRadius + scaleFactor)) : pointSize

      const marker = createPointMarker([pt.lat, pt.lng], {
        pane: PANES.BUBBLE.name,
        shape,
        radius,
        fillColor: color,
        fillOpacity: 0.7,
        color: '#ffffff',
        weight: 1.5,
        opacity: 0.9,
      })

      marker.bindTooltip(buildPointTooltip(pt), {
        direction: 'top',
        className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2 shadow-2xl backdrop-blur-sm'
      })

      // ── Draw Faded Community Radius Circle (in meters) beneath all markers ──
      if (pointRadiusBuffer > 0) {
        const bufferCircle = L.circle([pt.lat, pt.lng], {
          pane: PANES.BUBBLE.name,
          radius: pointRadiusBuffer,
          fillColor: color,
          fillOpacity: 0.15,
          color: color,
          weight: 1,
          opacity: 0.4,
          dashArray: '4, 4',
          interactive: false
        })
        _pointLayerGroup!.addLayer(bufferCircle)
      }

      markers.push(marker)
    })
    markers.forEach(m => _pointLayerGroup!.addLayer(m))
  } else if (pointStyle === 'heatmap') {
    // ── 2. 2D KDE Density Surface Layer ──
    mountKdeLayerOnGroup(_pointLayerGroup!, sliceData, {
      paneName: PANES.BUBBLE.name,
      scope: overrideScope ?? store.scope,
      scaleScope: overrideScaleScope ?? overrideScope ?? store.scope,
      adminLevel: store.adminLevel,
      hasNumericVal,
      palette,
      customColors,
      kdeKernel: store.kdeKernel,
      kdeBandwidthMode: store.kdeBandwidthMode,
      kdeBandwidthKm: store.kdeBandwidthKm,
      kdeScaleMode: store.kdeScaleMode,
      kdeWeighted: store.kdeWeighted,
      kdeClipToScope: store.kdeClipToScope,
      kdeOpacity: store.kdeOpacity,
      kdeShowPoints: store.kdeShowPoints,
      kdePointColor: store.kdePointColor,
      pointSize,
      buildTooltip: buildPointTooltip,
    })
  } else {
    // ── 3. Point Markers (รองรับสีและรูปร่างตามหมวดหมู่ / Hex / ค่าสถิติ / สีเดียวกำหนดเอง) ──
    const markers: L.Layer[] = []
    sliceData.forEach(pt => {
      if (hasNumericVal && pt.value <= 0 && !pt.color) return

      const fillColor = resolvePointColor(pt, basePointFallback)
      const shape = resolvePointShape(pt)

      const marker = createPointMarker([pt.lat, pt.lng], {
        pane: PANES.BUBBLE.name,
        shape,
        radius: pointSize,
        fillColor,
        fillOpacity: 0.85,
        color: '#ffffff',
        weight: 1.5,
        opacity: 1
      })

      marker.bindTooltip(buildPointTooltip(pt), {
        direction: 'top',
        className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2'
      })

      // ── Draw Faded Community Radius Circle (in meters) beneath all markers ──
      if (pointRadiusBuffer > 0) {
        const bufferCircle = L.circle([pt.lat, pt.lng], {
          pane: PANES.BUBBLE.name,
          radius: pointRadiusBuffer,
          fillColor,
          fillOpacity: 0.15,
          color: fillColor,
          weight: 1,
          opacity: 0.4,
          dashArray: '4, 4',
          interactive: false
        })
        _pointLayerGroup!.addLayer(bufferCircle)
      }

      markers.push(marker)
    })
    markers.forEach(m => _pointLayerGroup!.addLayer(m))
  }

  // ── 4. Spatiotemporal Drift Trajectory Overlay (เส้นทางการเคลื่อนตัวของโรค) ──
  if (hasDrift && driftRes) {
    const latlngs = driftRes.trajectory.map((t: any) => t.centroid)
    
    // Draw neon trajectory path polyline beneath centroid dots
    const path = L.polyline(latlngs, {
      pane: PANES.BUBBLE.name,
      color: '#06b6d4', // Neon Cyan
      weight: 4,
      opacity: 0.9,
      dashArray: '6, 6',
      interactive: false
    })
    _pointLayerGroup!.addLayer(path)

    // Draw neon arrow/dots at each centroid
    driftRes.trajectory.forEach((t: any, idx: number) => {
      const isStart = idx === 0
      const isEnd = idx === driftRes.trajectory.length - 1
      
      const marker = L.circleMarker(t.centroid, {
        pane: PANES.BUBBLE.name,
        radius: isEnd ? 9 : (isStart ? 7 : 5),
        fillColor: isEnd ? '#06b6d4' : (isStart ? '#3b82f6' : '#cbd5e1'),
        fillOpacity: 0.9,
        color: '#ffffff',
        weight: 2
      })

      marker.bindTooltip(`
        <div class="p-1 text-spatio-text text-xs font-semibold">
          <div class="font-bold border-b border-spatio-border pb-1 mb-1">${escapeHtml(t.label)}</div>
          <div class="text-cyan-600 dark:text-cyan-400 font-bold">${isTh ? 'จุดศูนย์กลางการระบาด (Weighted Centroid)' : 'Outbreak Center (Weighted Centroid)'}</div>
          <div class="text-[9px] text-spatio-muted mt-0.5">${isTh ? 'พิกัด:' : 'Coords:'} ${t.centroid[0].toFixed(4)}, ${t.centroid[1].toFixed(4)}</div>
        </div>
      `, { sticky: true, className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2' })

      _pointLayerGroup!.addLayer(marker)
    })
  }

  // ส่งเลเยอร์ขึ้นแสดงบนแผนที่ Leaflet จริง
  _pointLayerGroup.addTo(map)
}

export interface ResolvePointColorOptions {
  colorMode: 'value' | 'custom'
  pointColorStrategy: 'value' | 'single'
  pointColor: string
  pointCategoryVisual: 'color' | 'shape' | 'both'
  categoryMap: Map<string, PointCategoryEntry>
  hasNumericVal: boolean
  breaks: number[]
  palette: string
  customColors?: string[]
}

/** Shared coordinate point color resolution across Leaflet, Comparison Modal, and Export Renderer */
export function resolveCoordinatePointColor(pt: PointRecord, opts: ResolvePointColorOptions): string {
  if (opts.colorMode === 'custom' && pt.color && isExplicitCssColor(pt.color)) {
    return pt.color
  }
  if (pt.category && (opts.pointCategoryVisual === 'color' || opts.pointCategoryVisual === 'both')) {
    return opts.categoryMap.get(pt.category)?.color ?? opts.pointColor
  }
  if (
    opts.hasNumericVal &&
    pt.value > 0 &&
    opts.pointColorStrategy === 'value' &&
    (opts.colorMode === 'value' || opts.pointCategoryVisual === 'shape')
  ) {
    return getColor(pt.value, opts.breaks, opts.palette, opts.customColors)
  }
  return opts.pointColor
}

export interface KdeLayerBuildOptions {
  scope?: AppState['scope']
  scaleScope?: AppState['scope']
  adminLevel?: AppState['adminLevel']
  hasNumericVal: boolean
  palette: string
  customColors?: string[]
  kdeKernel: KdeKernel
  kdeBandwidthMode: KdeBandwidthMode
  kdeBandwidthKm: number
  kdeScaleMode: KdeScaleMode
  kdeWeighted: boolean
  kdeClipToScope?: boolean
  kdeOpacity: number
  gridMaxDim?: number
  overridePeriodKeys?: string[]
  isCumulative?: boolean
  startIdx?: number
  endIdx?: number
  skipRender?: boolean
}

export interface CoordinateKdeOutput {
  surface: KdeSurfaceResult | null
  bandwidthKm: number
  scaleMax: number
  weighted: boolean
}

function getClipFeatures(scope: AppState['scope'] | undefined, adminLevel: AppState['adminLevel'] = 'province') {
  const active = scope ?? useAppStore.getState().scope
  const filters = getScopeFilters(active)
  let effLevel: AppState['adminLevel'] = adminLevel
  if (filters.rules && filters.rules.length > 0) {
    const hasSub = filters.rules.some(r => Boolean(r.tCode))
    const hasDist = filters.rules.some(r => Boolean(r.aCode))
    if (hasSub) effLevel = 'subdistrict'
    else if (hasDist) effLevel = 'district'
  }
  let features = registry.getFeatures(effLevel)
  if (features.length === 0 && effLevel === 'subdistrict') {
    features = registry.getFeatures('district')
    effLevel = 'district'
  }
  if (features.length === 0 && effLevel !== 'province') {
    features = registry.getFeatures('province')
    effLevel = 'province'
  }
  if (features.length === 0) return undefined
  if (!filters.rules) return features
  return features.filter(f => {
    const { pCode, aCode, tCode } = getLocKeys(f.properties, effLevel)
    return isInScope(pCode, aCode, filters, tCode)
  })
}

/** Compute active 2D KDE surface + global/per-frame scale for Legends, Leaflet, and Export Canvas */
export function getCoordinateKdeSurface(
  sliceData: PointRecord[],
  opts: KdeLayerBuildOptions
): CoordinateKdeOutput {
  const store = useAppStore.getState()
  const weighted = opts.hasNumericVal && opts.kdeWeighted
  const kdePoints: KdePoint[] = []
  for (let i = 0; i < sliceData.length; i++) {
    const pt = sliceData[i]
    if (opts.hasNumericVal && pt.value <= 0) continue
    kdePoints.push({ lat: pt.lat, lng: pt.lng, weight: weighted ? pt.value : 1 })
  }

  let fixedBandwidthKm: number | undefined
  let scaleMaxOverride: number | undefined
  const gridMaxDim = opts.gridMaxDim ?? 160

  if (opts.kdeScaleMode === 'global' && store.periods.length > 0) {
    const activeScaleScope = opts.scaleScope ?? opts.scope ?? store.scope
    let periodKeys: string[]
    let startIdx: number
    let effectiveCumulative: boolean

    if (opts.overridePeriodKeys) {
      periodKeys = opts.overridePeriodKeys
      startIdx =
        opts.startIdx !== undefined
          ? Math.max(0, Math.min(opts.startIdx, Math.max(0, periodKeys.length - 1)))
          : 0
      effectiveCumulative = opts.isCumulative ?? false
    } else if (store.selectedPeriods.size > 1) {
      periodKeys = store.periods.filter(p => store.selectedPeriods.has(p.key)).map(p => p.key)
      startIdx = 0
      effectiveCumulative = true
    } else {
      const fullKeys = store.periods.map(p => p.key)
      const rawStartIdx =
        opts.startIdx !== undefined
          ? opts.startIdx
          : store.timelineStartKey
            ? Math.max(0, fullKeys.indexOf(store.timelineStartKey))
            : 0
      startIdx = Math.max(0, Math.min(rawStartIdx, Math.max(0, fullKeys.length - 1)))
      const rawEndIdx =
        opts.endIdx !== undefined
          ? opts.endIdx
          : store.timelineEndKey
            ? fullKeys.indexOf(store.timelineEndKey)
            : -1
      periodKeys =
        rawEndIdx >= startIdx && rawEndIdx < fullKeys.length - 1
          ? fullKeys.slice(0, rawEndIdx + 1)
          : fullKeys
      effectiveCumulative = opts.isCumulative ?? store.isCumulative
    }

    const cacheKey = `${store.activeDatasetId ?? ''}|${store.ingestionMode}|${store.rawRows.length}|${store.groupingMode}|${store.dataKeys.lat}|${store.dataKeys.lng}|${store.dataKeys.value}|${store.dataKeys.date}|${store.dataKeys.color ?? ''}|${opts.hasNumericVal ? 1 : 0}|${periodKeys.join(',')}|${JSON.stringify(activeScaleScope)}`
    const gStats = computeKdeGlobalStats({
      cacheKey,
      periodCount: periodKeys.length,
      periodSlices: () =>
        periodKeys.map(pk => {
          const s = getActiveCoordinatesSlice([pk], activeScaleScope)
          const out: KdePoint[] = []
          for (let i = 0; i < s.length; i++) {
            const pt = s[i]
            if (opts.hasNumericVal && pt.value <= 0) continue
            out.push({
              lat: pt.lat,
              lng: pt.lng,
              weight: weighted ? pt.value : 1,
              key: `${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}|${pt.color || ''}`,
            })
          }
          return out
        }),
      kernel: opts.kdeKernel,
      bandwidthMode: opts.kdeBandwidthMode,
      bandwidthKm: opts.kdeBandwidthKm,
      weighted,
      isCumulative: effectiveCumulative,
      startIdx,
      gridMaxDim,
    })
    if (gStats.globalBandwidthKm > 0) fixedBandwidthKm = gStats.globalBandwidthKm
    if (gStats.globalMaxDensity > 0) scaleMaxOverride = gStats.globalMaxDensity
  }

  if (kdePoints.length === 0) {
    return {
      surface: null,
      bandwidthKm: fixedBandwidthKm ?? opts.kdeBandwidthKm,
      scaleMax: scaleMaxOverride ?? 0,
      weighted,
    }
  }

  if (opts.skipRender && fixedBandwidthKm !== undefined && scaleMaxOverride !== undefined) {
    return {
      surface: null,
      bandwidthKm: fixedBandwidthKm,
      scaleMax: scaleMaxOverride,
      weighted,
    }
  }

  const gridRes = computeKdeGrid({
    points: kdePoints,
    kernel: opts.kdeKernel,
    bandwidthMode: opts.kdeBandwidthMode,
    bandwidthKm: opts.kdeBandwidthKm,
    fixedBandwidthKm,
    weighted,
    gridMaxDim,
  })
  if (!gridRes) {
    return {
      surface: null,
      bandwidthKm: fixedBandwidthKm ?? opts.kdeBandwidthKm,
      scaleMax: scaleMaxOverride ?? 0,
      weighted,
    }
  }

  if (opts.skipRender) {
    return {
      surface: null,
      bandwidthKm: gridRes.bandwidthKm,
      scaleMax: scaleMaxOverride ?? gridRes.maxDensity,
      weighted,
    }
  }

  const paletteColors =
    opts.palette === 'Custom' && opts.customColors && opts.customColors.length > 0
      ? opts.customColors
      : (COLOR_PALETTES[opts.palette] ?? COLOR_PALETTES.YlOrRd)

  const clipFeatures = opts.kdeClipToScope
    ? getClipFeatures(opts.scope, opts.adminLevel ?? store.adminLevel)
    : undefined

  const surface = renderKdeSurface(gridRes, {
    paletteColors,
    opacity: opts.kdeOpacity,
    scaleMax: scaleMaxOverride,
    clipFeatures,
  })

  return {
    surface,
    bandwidthKm: gridRes.bandwidthKm,
    scaleMax: surface.scaleMax,
    weighted,
  }
}

export interface MountKdeGroupOptions extends KdeLayerBuildOptions {
  paneName: string
  kdeShowPoints: boolean
  kdePointColor: string
  pointSize: number
  buildTooltip?: (pt: PointRecord) => string
}

/** Shared Leaflet KDE ImageOverlay + customizable overlay dots renderer */
export function mountKdeLayerOnGroup(
  group: L.LayerGroup,
  sliceData: PointRecord[],
  opts: MountKdeGroupOptions
): void {
  const { surface } = getCoordinateKdeSurface(sliceData, opts)
  if (surface && surface.dataUrl) {
    const overlay = L.imageOverlay(surface.dataUrl, surface.bounds, {
      pane: opts.paneName,
      interactive: false,
      opacity: 1,
    })
    overlay.on('add', () => {
      overlay.bringToBack()
    })
    group.addLayer(overlay)
  }

  const dotRadius = Math.max(2.5, Math.min(8, opts.pointSize * 0.55))
  const dotStroke = getContrastingStroke(opts.kdePointColor)

  for (let i = 0; i < sliceData.length; i++) {
    const pt = sliceData[i]
    if (opts.hasNumericVal && pt.value <= 0) continue

    if (opts.kdeShowPoints) {
      const marker = L.circleMarker([pt.lat, pt.lng], {
        pane: opts.paneName,
        radius: dotRadius,
        fillColor: opts.kdePointColor,
        fillOpacity: 0.92,
        color: dotStroke,
        weight: 1.25,
        opacity: 0.95,
        interactive: Boolean(opts.buildTooltip),
      })
      if (opts.buildTooltip) {
        marker.bindTooltip(opts.buildTooltip(pt), {
          direction: 'top',
          className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2',
        })
      }
      group.addLayer(marker)
    } else if (opts.buildTooltip) {
      const hit = L.circleMarker([pt.lat, pt.lng], {
        pane: opts.paneName,
        radius: 6,
        fillOpacity: 0,
        opacity: 0,
        weight: 0,
        interactive: true,
      })
      hit.bindTooltip(opts.buildTooltip(pt), {
        direction: 'top',
        className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2',
      })
      group.addLayer(hit)
    }
  }
}
