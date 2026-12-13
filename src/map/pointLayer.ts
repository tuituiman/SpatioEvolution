/**
 * pointLayer.ts — Coordinate Points Layer Renderer for Leaflet
 * รองรับการพล็อตพิกัดจริง Lat/Lng 3 รูปแบบ: กลุ่มหมุด (Cluster), ความร้อน (Heatmap), ขนาดเชิงสถิติ (Proportional)
 * สัมพันธ์กับมิติเวลารายวัน/สัปดาห์ (Timeline) และการสะสมความถี่
 */
import L from 'leaflet'
import { useAppStore, type AppState, type DataKeys, type IngestionMode, type PeriodBucket } from '../store/useAppStore'
import { parseDate, toDateKey, isValidWideTimeHeader } from '../data/dateParser'
import { STATIC_KEY } from '../data/aggregator'
import { PANES, getMap, getColor } from './mapController'
import { escapeHtml } from './layerUtils'
import { isPointInScope } from '../data/healthZones'
import { createPointMarker, isExplicitCssColor, POINT_SHAPES, type PointShape } from './pointShapes'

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

export function getPointCategoryEntries(
  rawRows: Record<string, unknown>[],
  dataKeys: DataKeys,
  overrides?: Record<string, { color?: string; shape?: PointShape }>
): PointCategoryEntry[] {
  if (!dataKeys.color || rawRows.length === 0) return []
  const categories = new Set<string>()
  rawRows.forEach(r => {
    const s = String(r[dataKeys.color] ?? '').trim()
    if (s && !isExplicitCssColor(s)) {
      categories.add(s)
    }
  })
  const sorted = Array.from(categories).sort((a, b) => a.localeCompare(b))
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

/** 
 * แกะข้อมูลดิบจาก Zustand rows ออกเป็นรายการจุดพิกัดจริงสัมพันธ์กับ Timeline 
 */
export function getActiveCoordinatesSlice(overridePeriodKeys?: string[], overrideScope?: AppState['scope']): PointRecord[] {
  const store = useAppStore.getState()
  const { rawRows, dataKeys, periods, currentStep, isCumulative, selectedPeriods, groupingMode, ingestionMode, scope, language, timelineStartKey } = store
  const activeScope = overrideScope ?? scope
  const isTh = language === 'th'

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
  // หากไม่มีคอลัมน์วันที่ในไฟล์ หรือข้อมูลเป็นแบบ Wide Format / Static
  const isFixedStations = ingestionMode === 'admin_static' || ingestionMode === 'coord_static' || !hasDateCol

  if (isFixedStations) {
    // จัดกลุ่มหาจุดพิกัดคงที่
    const stationsMap = new Map<string, { lat: number; lng: number; label: string; vals: Record<string, number>; color?: string }>()
    
    // ค้นหาคอลัมน์มิติเวลาในกรณี Wide format (ตัดคอลัมน์ที่ไม่ใช่วันที่/สัปดาห์ออกอัตโนมัติ)
    const geoCols = new Set([dataKeys.lat, dataKeys.lng, dataKeys.province, dataKeys.district, dataKeys.subdistrict, dataKeys.color, dataKeys.value].filter(Boolean))
    const rawTimeCols = Object.keys(rawRows[0] || {}).filter(c => !geoCols.has(c) && isValidWideTimeHeader(c))
    const isStaticMode = ingestionMode === 'admin_static' || ingestionMode === 'coord_static' || (periods.length === 1 && periods[0]?.key === STATIC_KEY) || rawTimeCols.length === 0
    const timeCols = isStaticMode ? [] : rawTimeCols

    rawRows.forEach((row: any) => {
      const lat = parseFloat(String(row[dataKeys.lat] || '').trim())
      const lng = parseFloat(String(row[dataKeys.lng] || '').trim())
      if (isNaN(lat) || isNaN(lng)) return

      // กรองพื้นที่นอกขอบเขตการดู (Bounding Box Check)
      if (!isPointInScope(lat, lng, activeScope)) return

      const rawColor = hasColorCol ? String(row[dataKeys.color] ?? '').trim() : ''
      const key = rawColor
        ? `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
        : `${lat.toFixed(5)},${lng.toFixed(5)}`
      const label = String((dataKeys.province && row[dataKeys.province]) || (dataKeys.district && row[dataKeys.district]) || (isTh ? 'จุดพิกัด' : 'Point'))
      const color = rawColor || undefined

      if (!stationsMap.has(key)) {
        stationsMap.set(key, { lat, lng, label, vals: {}, color })
      }

      const item = stationsMap.get(key)!

      if (timeCols.length > 0) {
        // Wide Format: ค่ากระจายตามคอลัมน์เวลาแนวนอน
        timeCols.forEach(col => {
          const val = parseFloat(String(row[col] || '').replace(/,/g, '').trim())
          item.vals[col] = (item.vals[col] || 0) + (isNaN(val) ? 0 : val)
        })
      } else {
        // Static: ค่าคงที่ปกติ (ถ้าไม่มีคอลัมน์ value และมีสี/หมวดหมู่ให้ถือเป็น 1 จุด)
        let val = 1
        if (hasValCol) {
          const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
          val = isNaN(parsed) ? 0 : parsed
        }
        item.vals['static'] = (item.vals['static'] || 0) + val
      }
    })

    // แปลงผลลัพธ์ดึงเฉพาะช่วงเวลาแอกทีฟมาคำนวณสะสม
    const slice: PointRecord[] = []
    stationsMap.forEach((station) => {
      let finalVal = 0
      
      if (timeCols.length > 0) {
        // รวมยอดตามช่วงเวลาแอกทีฟ
        timeCols.forEach(col => {
          const matchedPeriod = periods.find(p => p.key === col || p.label === col)
          if (matchedPeriod && activeKeysSet.has(matchedPeriod.key)) {
            finalVal += station.vals[col] || 0
          } else if (!matchedPeriod && activeKeysSet.has(col)) {
            finalVal += station.vals[col] || 0
          }
        })
        if (finalVal <= 0) return
      } else {
        finalVal = station.vals['static'] || 0
        if (hasValCol && finalVal <= 0 && !station.color) return
      }

      const category = (station.color && !isExplicitCssColor(station.color)) ? station.color : undefined
      slice.push({
        lat: station.lat,
        lng: station.lng,
        value: finalVal,
        label: station.label,
        color: station.color,
        category,
      })
    })

    return slice
  } else {
    // 2. แบบพิกัดเปลี่ยนตำแหน่งขยับย้ายที่ตามช่วงเวลา (Moving coordinates event-based)
    // ทุกแถวมีพิกัด Lat, Lng และมีวันที่ระบุ — รวมยอดจุดพิกัด/สีซ้ำกันในช่วงเวลาแอกทีฟ
    const aggMap = new Map<string, PointRecord>()

    rawRows.forEach((row: any) => {
      const lat = parseFloat(String(row[dataKeys.lat] || '').trim())
      const lng = parseFloat(String(row[dataKeys.lng] || '').trim())
      if (isNaN(lat) || isNaN(lng)) return

      // กรองพื้นที่นอกขอบเขตการดู (Bounding Box Check)
      if (!isPointInScope(lat, lng, activeScope)) return

      // แกะวันและหา Period Key
      const dateVal = row[dataKeys.date]
      const parsedDate = parseDate(dateVal)
      if (!parsedDate || isNaN(parsedDate.getTime())) return

      const periodKey = toDateKey(parsedDate, groupingMode)

      // กรองเฉพาะแถวข้อมูลที่ตรงกับช่วงเวลาแอกทีฟของ Timeline
      if (activeKeysSet.has(periodKey)) {
        let val = 1
        if (hasValCol) {
          const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
          val = isNaN(parsed) ? 0 : parsed
        }
        const rawColor = hasColorCol ? String(row[dataKeys.color] ?? '').trim() : ''
        const color = rawColor || undefined
        if (hasValCol && val <= 0 && !color) return

        const label = String((dataKeys.province && row[dataKeys.province]) || (dataKeys.district && row[dataKeys.district]) || (isTh ? 'จุดพิกัด' : 'Point'))
        const category = (color && !isExplicitCssColor(color)) ? color : undefined
        const aggKey = rawColor
          ? `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
          : `${lat.toFixed(5)},${lng.toFixed(5)}`

        const existing = aggMap.get(aggKey)
        if (existing) {
          existing.value += val
        } else {
          aggMap.set(aggKey, {
            lat,
            lng,
            value: val,
            label,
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
export function mountPointLayer(): void {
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

  const sliceData = getActiveCoordinatesSlice()
  if (sliceData.length === 0) return

  // สร้าง LayerGroup ใหม่ใส่ใน Bubble Pane (มี Z-index 450 อยู่หน้าขอบเขตพื้นที่)
  _pointLayerGroup = L.layerGroup([], { pane: PANES.BUBBLE.name })

  const breaks = globalBreaks.length > 0 ? globalBreaks : [1, 5, 10, 50, 100]
  const categoryEntries = getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
  const categoryMap = new Map(categoryEntries.map(e => [e.label, e]))

  const resolvePointShape = (pt: PointRecord): PointShape => {
    if (pt.category && (pointCategoryVisual === 'shape' || pointCategoryVisual === 'both')) {
      return categoryMap.get(pt.category)?.shape ?? 'circle'
    }
    return 'circle'
  }

  const resolvePointColor = (pt: PointRecord, fallbackColor: string): string => {
    if (pt.color && isExplicitCssColor(pt.color)) {
      return pt.color
    }
    if (pt.category && (pointCategoryVisual === 'color' || pointCategoryVisual === 'both')) {
      return categoryMap.get(pt.category)?.color ?? fallbackColor
    }
    if (hasNumericVal && pt.value > 0 && (colorMode === 'value' || pointCategoryVisual === 'shape')) {
      return getColor(pt.value, breaks, palette, customColors)
    }
    return fallbackColor
  }

  const buildPointTooltip = (pt: PointRecord, densityMode = false): string => {
    const title = escapeHtml(pt.label ?? (isTh ? 'จุดพิกัด' : 'Point'))
    const catHtml = pt.category
      ? `<div>${escapeHtml(dataKeys.color || (isTh ? 'หมวดหมู่' : 'Category'))}: <span class="text-emerald-600 dark:text-emerald-400 font-bold">${escapeHtml(pt.category)}</span></div>`
      : ''
    const valLabel = densityMode
      ? (isTh ? 'ความหนาแน่น:' : 'Density:')
      : escapeHtml(dataKeys.value || (isTh ? 'ค่าตัวเลข:' : 'Value:'))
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
    sliceData.forEach(pt => {
      if (hasNumericVal && pt.value <= 0 && !pt.color) return

      const color = resolvePointColor(pt, '#3b82f6')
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

      // ── Draw Faded Community Radius Circle (in meters) ──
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

      _pointLayerGroup!.addLayer(marker)
    })
  } else if (pointStyle === 'heatmap') {
    // ── 2. Heatmap Density Layer (แผนที่ความร้อนแสดงจุดหนาแน่นระบาด) ──
    sliceData.forEach(pt => {
      if (hasNumericVal && pt.value <= 0) return

      const heatRadius = 2500 // 2.5 กิโลเมตร
      const heatColor = pt.color ? resolvePointColor(pt, '#ef4444') : '#ef4444'

      const marker = L.circle([pt.lat, pt.lng], {
        pane: PANES.BUBBLE.name,
        radius: heatRadius,
        fillColor: heatColor,
        fillOpacity: Math.min(0.2, 0.02 * Math.max(1, pt.value)),
        color: heatColor,
        weight: 0,
        opacity: 0
      })

      marker.bindTooltip(buildPointTooltip(pt, true), {
        direction: 'top',
        className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2'
      })

      _pointLayerGroup!.addLayer(marker)
    })

    // ใส่พิกัดจุดเล็กตรงกลางไว้ชี้ตำแหน่งจริงด้วย
    sliceData.forEach(pt => {
      if (hasNumericVal && pt.value <= 0) return
      const marker = L.circleMarker([pt.lat, pt.lng], {
        pane: PANES.BUBBLE.name,
        radius: 3,
        fillColor: '#ffffff',
        fillOpacity: 0.9,
        color: '#e2e8f0',
        weight: 1,
        interactive: false
      })
      _pointLayerGroup!.addLayer(marker)
    })
  } else {
    // ── 3. Point Markers (รองรับสีและรูปร่างตามหมวดหมู่ / Hex / ค่าสถิติ) ──
    sliceData.forEach(pt => {
      if (hasNumericVal && pt.value <= 0 && !pt.color) return

      const fillColor = resolvePointColor(pt, '#3b82f6')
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

      // ── Draw Faded Community Radius Circle (in meters) ──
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

      _pointLayerGroup!.addLayer(marker)
    })
  }

  // ── 4. Spatiotemporal Drift Trajectory Overlay (เส้นทางการเคลื่อนตัวของโรค) ──
  const driftRes = (window as any).driftRes
  if (driftRes && driftRes.trajectory && driftRes.trajectory.length >= 2) {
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
