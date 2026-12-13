import type L from 'leaflet'
import { useAppStore, type MapWidgetConfig } from '../store/useAppStore'
import { getMap, getColor, calcBreaks } from '../map/mapController'
import { getLocKeys, isInScope, getScopeFilters, getCentroid } from '../map/layerUtils'
import { getDictValue, getDictColor, buildCumulativeSlice, buildSelectionSlice } from '../data/aggregator'
import { registry, type GeoFeature } from '../data/registry'
import { locationResolver } from '../data/locationResolver'
import { HEALTH_ZONES } from '../data/healthZones'
import { cleanName, PROVINCE_CODE_MAP } from '../data/thaiNormalizer'
import { parseToKey } from '../data/dateParser'
import {
  getActiveCoordinatesSlice,
  getPointCategoryEntries,
  hasNumericPointValues,
  isExplicitCssColor,
  type PointRecord,
} from '../map/pointLayer'
import { drawShapeOnCanvas, type PointShape } from '../map/pointShapes'
import { getEffectiveLabelLevels, type LabelLevel } from '../utils/labelHelpers'

/** Draw any PointShape centered at (x, y) on a 2D canvas context */
export function drawPointShapeOnCanvas(
  ctx: CanvasRenderingContext2D,
  shape: PointShape,
  x: number,
  y: number,
  r: number
): void {
  drawShapeOnCanvas(ctx, x, y, r, shape)
}

function traceGeoRings(
  ctx: CanvasRenderingContext2D,
  geometry: unknown,
  project: (lat: number, lng: number) => [number, number]
): void {
  if (!geometry || typeof geometry !== 'object') return
  const g = geometry as { type?: string; coordinates?: unknown }
  const drawPoly = (rings: number[][][]) => {
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const [lng, lat] = ring[i]
        const [px, py] = project(lat, lng)
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
    }
  }

  ctx.beginPath()
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    drawPoly(g.coordinates as number[][][])
  } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    for (const poly of g.coordinates as number[][][][]) {
      drawPoly(poly)
    }
  }
}

function stripThaiPrefix(name: string, level: LabelLevel): string {
  if (!name) return ''
  if (level === 'region') return name.replace(/^เขตสุขภาพที่\s*/, 'เขต ')
  if (level === 'province') return name.replace(/^จังหวัด/, '')
  if (level === 'district') return name.replace(/^(อำเภอ|เขต)/, '')
  return name.replace(/^(ตำบล|แขวง)/, '')
}

function lookupSliceValue(
  slice: Record<string, any>,
  level: string,
  pCode: string,
  aCode: string,
  tCode: string
): number {
  if (level === 'province') return slice[pCode]?._total ?? 0
  if (level === 'district') return slice[pCode]?.districts?.[aCode]?._total ?? 0
  return slice[pCode]?.districts?.[aCode]?.subdistricts?.[tCode] ?? 0
}

/**
 * Pure Canvas 2D vector renderer for map-only video frames (fast path without domToCanvas).
 * Matches live Leaflet viewport, polygons, bubbles/points, borders, and multi-level callout labels.
 */
export function renderMapFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  targetWidth: number,
  targetHeight: number,
  stepIdx: number,
  options: { transparent: boolean; bgColor: string; startIdx?: number }
): boolean {
  const map: L.Map | null = getMap()
  if (!map) return false
  const container = map.getContainer()
  const rect = container.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false

  const scaleX = targetWidth / rect.width
  const scaleY = targetHeight / rect.height
  const scale = Math.min(scaleX, scaleY)

  const project = (lat: number, lng: number): [number, number] => {
    const pt = map.latLngToContainerPoint([lat, lng])
    return [pt.x * scaleX, pt.y * scaleY]
  }

  ctx.clearRect(0, 0, targetWidth, targetHeight)
  if (!options.transparent) {
    ctx.fillStyle = options.bgColor
    ctx.fillRect(0, 0, targetWidth, targetHeight)
  }

  const s = useAppStore.getState()
  const {
    periods,
    dictionary,
    adminLevel,
    scope,
    displayMode,
    showBoundaries,
    showZeroAreas,
    showBorders,
    palette,
    customColors,
    globalBreaks,
    numClasses,
    colorMode,
    geoMode,
    pointStyle,
    pointCategoryVisual,
    pointCategoryStyles,
    pointSize,
    pointRadiusBuffer,
    bubbleScale,
    isCumulative,
    selectedPeriods,
    rawRows,
    dataKeys,
    groupingMode,
    ingestionMode,
    language,
    baseMapStyle,
    showBaseMap,
    mapLabelSource,
    mapLabelColumn,
    mapLabelLimit,
    mapLabelThreshold,
    mapLabelNameLevel,
    mapLabelLevels,
    labelCallouts,
    globalLabelStyle,
    showLocationPrefix,
    canvasWidgets,
    widgetConfigs,
  } = s

  const period = periods[stepIdx]
  if (!period) return false

  const safeStartIdx = Math.max(0, options.startIdx ?? 0)
  const useSelection = selectedPeriods.size > 1
  const activeDict = useSelection
    ? buildSelectionSlice(dictionary, periods, selectedPeriods)
    : isCumulative
      ? buildCumulativeSlice(dictionary, periods, stepIdx, safeStartIdx)
      : dictionary
  const activeKey = useSelection ? '__selection__' : isCumulative ? '__cumulative__' : period.key
  const periodSlice = activeDict[activeKey] || {}

  const filters = getScopeFilters(scope)
  const features = registry.getFeatures(adminLevel)

  let effectiveAdminBreaks = globalBreaks
  if (effectiveAdminBreaks.length === 0 && geoMode === 'admin' && features.length > 0) {
    const vals: number[] = []
    features.forEach(f => {
      const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
      if (!isInScope(pCode, aCode, filters, tCode)) return
      const v = getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
      if (v > 0) vals.push(v)
    })
    if (vals.length > 0) effectiveAdminBreaks = calcBreaks(vals, numClasses)
  }

  // 1. Admin polygons (choropleth / bubble base / point base)
  if (showBoundaries && features.length > 0) {
    let maxBubbleVal = effectiveAdminBreaks.length > 0 ? effectiveAdminBreaks[effectiveAdminBreaks.length - 1] : 0
    if (geoMode === 'admin' && displayMode === 'bubble' && !maxBubbleVal) {
      features.forEach(f => {
        const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
        if (!isInScope(pCode, aCode, filters, tCode)) return
        const v = getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
        if (v > maxBubbleVal) maxBubbleVal = v
      })
      if (!maxBubbleVal) maxBubbleVal = 1
    }

    features.forEach(f => {
      const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
      if (!isInScope(pCode, aCode, filters, tCode)) return

      const isChoropleth = geoMode === 'admin' && displayMode === 'choropleth'
      const val = isChoropleth
        ? getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
        : 0
      const directColor = isChoropleth && colorMode === 'custom'
        ? getDictColor(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
        : null
      const valColor = isChoropleth && effectiveAdminBreaks.length > 0
        ? getColor(val, effectiveAdminBreaks, palette, customColors)
        : '#f8fafc'

      const hasData = isChoropleth && (val > 0 || !!directColor)

      traceGeoRings(ctx, f.geometry, project)
      if (hasData || showZeroAreas) {
        ctx.fillStyle = hasData ? (directColor || valColor) : '#f8fafc'
        ctx.fill('evenodd')
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.8)'
      ctx.lineWidth = Math.max(0.5, 0.5 * scale)
      ctx.stroke()
    })

    // 2. Bubble markers
    if (geoMode === 'admin' && displayMode === 'bubble') {
      features.forEach(f => {
        const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
        if (!isInScope(pCode, aCode, filters, tCode)) return
        const val = getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
        if (!val || val <= 0) return
        const centroid = getCentroid(f)
        if (!centroid) return
        const [cx, cy] = project(centroid[0], centroid[1])
        const radius = Math.min(60, Math.max(3, Math.sqrt(val / maxBubbleVal) * 20 * bubbleScale)) * scale
        const fill = effectiveAdminBreaks.length > 0 ? getColor(val, effectiveAdminBreaks, palette, customColors) : '#4f46e5'

        ctx.save()
        ctx.beginPath()
        ctx.arc(cx, cy, radius, 0, Math.PI * 2)
        ctx.fillStyle = fill
        ctx.globalAlpha = 0.72
        ctx.fill()
        ctx.globalAlpha = 0.9
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = Math.max(1, 1.5 * scale)
        ctx.stroke()
        ctx.restore()
      })
    }
  }

  const metersToCanvasPx = (lat: number, lng: number, meters: number): number => {
    const p1 = project(lat, lng)
    const p2 = project(lat + meters / 111320, lng)
    return Math.max(2, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]))
  }

  let activePointsSlice: PointRecord[] = []

  // 3. Coordinate points
  if (geoMode === 'coordinate') {
    const keysToUse = useSelection
      ? periods.filter(p => selectedPeriods.has(p.key)).map(p => p.key)
      : isCumulative
        ? periods.slice(safeStartIdx, stepIdx + 1).map(p => p.key)
        : [period.key]
    const sliceData = getActiveCoordinatesSlice(keysToUse)
    activePointsSlice = sliceData
    const hasNumericVal = hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode })
    const catEntries = getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
    const catMap = new Map(catEntries.map(e => [e.label, e]))
    const pointVals = sliceData.map(pt => pt.value).filter(v => v > 0)
    const breaks = globalBreaks.length > 0
      ? globalBreaks
      : (pointVals.length > 0 ? calcBreaks(pointVals, numClasses) : [1, 5, 10, 50, 100])

    const resolvePtShape = (pt: PointRecord): PointShape => {
      if (pt.category && (pointCategoryVisual === 'shape' || pointCategoryVisual === 'both')) {
        return catMap.get(pt.category)?.shape ?? 'circle'
      }
      return 'circle'
    }
    const resolvePtColor = (pt: PointRecord, fallback: string) => {
      if (pt.color && isExplicitCssColor(pt.color)) return pt.color
      if (pt.category && (pointCategoryVisual === 'color' || pointCategoryVisual === 'both')) {
        return catMap.get(pt.category)?.color ?? fallback
      }
      if (hasNumericVal && pt.value > 0 && (colorMode === 'value' || pointCategoryVisual === 'shape')) {
        return getColor(pt.value, breaks, palette, customColors)
      }
      return fallback
    }

    if (pointStyle === 'heatmap') {
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0) return
        const [cx, cy] = project(pt.lat, pt.lng)
        const r = metersToCanvasPx(pt.lat, pt.lng, 2500)
        const c = pt.color ? resolvePtColor(pt, '#ef4444') : '#ef4444'
        ctx.save()
        ctx.globalAlpha = Math.min(0.2, 0.02 * Math.max(1, pt.value))
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.fillStyle = c
        ctx.fill()
        ctx.restore()
      })
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0) return
        const [cx, cy] = project(pt.lat, pt.lng)
        ctx.save()
        ctx.beginPath()
        ctx.arc(cx, cy, 3 * scale, 0, Math.PI * 2)
        ctx.fillStyle = '#ffffff'
        ctx.globalAlpha = 0.9
        ctx.fill()
        ctx.strokeStyle = '#e2e8f0'
        ctx.lineWidth = Math.max(0.8, 1 * scale)
        ctx.stroke()
        ctx.restore()
      })
    } else {
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0 && !pt.color) return
        const [cx, cy] = project(pt.lat, pt.lng)
        const shape = resolvePtShape(pt)
        const color = resolvePtColor(pt, '#3b82f6')
        const baseR = Math.max(4, pointSize - 1)
        const radius = (pointStyle === 'proportional' && hasNumericVal
          ? Math.min(65, Math.max(baseR, baseR + Math.sqrt(Math.max(0, pt.value)) * 2.5))
          : pointSize) * scale

        if (pointRadiusBuffer > 0) {
          const bufR = metersToCanvasPx(pt.lat, pt.lng, pointRadiusBuffer)
          ctx.save()
          ctx.beginPath()
          ctx.arc(cx, cy, bufR, 0, Math.PI * 2)
          ctx.fillStyle = color
          ctx.globalAlpha = 0.15
          ctx.fill()
          ctx.globalAlpha = 0.4
          ctx.strokeStyle = color
          ctx.lineWidth = Math.max(0.8, 1 * scale)
          ctx.setLineDash([4 * scale, 4 * scale])
          ctx.stroke()
          ctx.restore()
        }

        ctx.save()
        drawPointShapeOnCanvas(ctx, shape, cx, cy, radius)
        ctx.fillStyle = color
        ctx.globalAlpha = pointStyle === 'proportional' ? 0.72 : 0.85
        ctx.fill()
        ctx.globalAlpha = 0.95
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = Math.max(1, 1.5 * scale)
        ctx.stroke()
        ctx.restore()
      })
    }

    // Spatiotemporal Drift Trajectory Overlay (if active)
    const driftRes = (window as unknown as { driftRes?: { trajectory?: Array<{ centroid: [number, number] }> } }).driftRes
    if (driftRes?.trajectory && driftRes.trajectory.length >= 2) {
      ctx.save()
      ctx.beginPath()
      driftRes.trajectory.forEach((pt, idx) => {
        const [px, py] = project(pt.centroid[0], pt.centroid[1])
        if (idx === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      })
      ctx.strokeStyle = '#06b6d4'
      ctx.lineWidth = Math.max(2, 4 * scale)
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.globalAlpha = 0.9
      ctx.setLineDash([6 * scale, 6 * scale])
      ctx.stroke()
      ctx.setLineDash([])

      driftRes.trajectory.forEach((pt, idx) => {
        const [px, py] = project(pt.centroid[0], pt.centroid[1])
        const isStart = idx === 0
        const isEnd = idx === driftRes.trajectory!.length - 1
        ctx.beginPath()
        ctx.arc(px, py, (isEnd ? 9 : isStart ? 7 : 5) * scale, 0, Math.PI * 2)
        ctx.fillStyle = isEnd ? '#06b6d4' : isStart ? '#3b82f6' : '#cbd5e1'
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = Math.max(1, 2 * scale)
        ctx.stroke()
      })
      ctx.restore()
    }
  }

  // 4. Admin Borders
  if (showBorders) {
    const isWhiteBg =
      (showBoundaries && showZeroAreas) ||
      (!options.transparent && showBaseMap && baseMapStyle === 'street')
    const provColor = isWhiteBg ? '#0f172a' : '#ffffff'
    const distColor = isWhiteBg ? '#334155' : '#cbd5e1'
    const subColor = isWhiteBg ? '#64748b' : '#94a3b8'

    const drawBorderLevel = (lvl: 'province' | 'district' | 'subdistrict', stroke: string, width: number, alpha: number) => {
      const feats = registry.getFeatures(lvl)
      ctx.save()
      ctx.strokeStyle = stroke
      ctx.lineWidth = Math.max(0.4, width * scale)
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.globalAlpha = alpha
      feats.forEach(f => {
        const { pCode, aCode, tCode } = getLocKeys(f.properties, lvl)
        const ok = lvl === 'province'
          ? (!filters.scopePCodes || filters.scopePCodes.has(pCode))
          : isInScope(pCode, aCode, filters, tCode)
        if (!ok) return
        traceGeoRings(ctx, f.geometry, project)
        ctx.stroke()
      })
      ctx.restore()
    }

    if (adminLevel === 'subdistrict') {
      drawBorderLevel('subdistrict', subColor, 0.5, 0.75)
      drawBorderLevel('district', distColor, 1.2, 0.85)
      drawBorderLevel('province', provColor, 2.0, 1.0)
    } else if (adminLevel === 'district') {
      drawBorderLevel('district', distColor, 0.8, 0.75)
      drawBorderLevel('province', provColor, 1.8, 1.0)
    } else {
      drawBorderLevel('province', provColor, 1.5, 0.85)
    }
  }

  // 5. Multi-Level Area Labels & Callouts (Admin & Coordinate Points)
  if (mapLabelSource !== 'none') {
    const effectiveLevels = getEffectiveLabelLevels(mapLabelLevels, mapLabelNameLevel, adminLevel)
    const isMulti = geoMode !== 'coordinate' && effectiveLevels.length > 1
    const deepest = effectiveLevels[effectiveLevels.length - 1]
    const mapWidget = canvasWidgets.find(w => w.type === 'map')
    const mapCfg = mapWidget ? (widgetConfigs[mapWidget.id] as MapWidgetConfig | undefined) : undefined
    const showCalloutLines = mapCfg?.showLabelCallouts ?? true

    const customByCode = new Map<string, string>()
    if (geoMode !== 'coordinate' && mapLabelSource === 'custom-column' && mapLabelColumn && rawRows.length > 0 && locationResolver.isReady()) {
      const activeKeysSet = useSelection
        ? selectedPeriods
        : isCumulative
          ? new Set(periods.slice(safeStartIdx, stepIdx + 1).map(p => p.key))
          : new Set([period.key])
      rawRows.forEach(row => {
        if (dataKeys.date) {
          const k = parseToKey(row[dataKeys.date], groupingMode)
          if (!activeKeysSet.has(k)) return
        }
        const res = locationResolver.resolve(
          dataKeys.province ? String(row[dataKeys.province] || '') : '',
          dataKeys.district ? String(row[dataKeys.district] || '') : '',
          dataKeys.subdistrict ? String(row[dataKeys.subdistrict] || '') : ''
        )
        if (!res) return
        const codeKey = deepest === 'province' ? res.pCode : deepest === 'district' ? res.aCode : deepest === 'subdistrict' ? res.tCode : ''
        const valStr = String(row[mapLabelColumn] ?? '').trim()
        if (codeKey && valStr) customByCode.set(codeKey, valStr)
      })
    }

    interface LabelDrawItem {
      id: string
      text: string
      val: number
      latLng: [number, number]
      isUpper: boolean
    }
    const upperItems: LabelDrawItem[] = []
    let deepestItems: LabelDrawItem[] = []

    const inLvlScope = (lvl: 'province' | 'district' | 'subdistrict', pCode: string, aCode: string, tCode: string) => {
      if (!filters.rules) return true
      if (lvl === 'province') return !filters.scopePCodes || filters.scopePCodes.has(pCode)
      if (lvl === 'district') return filters.rules.some(r => (r.pCodes === null || r.pCodes.has(pCode)) && (!r.aCode || r.aCode === aCode))
      return isInScope(pCode, aCode, filters, tCode)
    }

    const formatText = (name: string, val: number, nameOnly: boolean, customVal: string) => {
      if (nameOnly || mapLabelSource === 'name') return name
      if (mapLabelSource === 'value') return val.toLocaleString()
      if (mapLabelSource === 'name-value') return `${name} (${val.toLocaleString()})`
      return customVal || name
    }

    if (geoMode === 'coordinate') {
      activePointsSlice.forEach((pt) => {
        if (pt.value <= 0 && !pt.color) return
        const id = pt.color
          ? `point_${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}_${pt.color}`
          : `point_${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}`
        let customVal = ''
        if (mapLabelSource === 'custom-column' && mapLabelColumn && rawRows.length > 0) {
          const matchedRow = rawRows.find(row => {
            const rowLat = parseFloat(String(row[dataKeys.lat] || '').trim())
            const rowLng = parseFloat(String(row[dataKeys.lng] || '').trim())
            return !isNaN(rowLat) && !isNaN(rowLng) &&
              Math.abs(rowLat - pt.lat) < 1e-5 &&
              Math.abs(rowLng - pt.lng) < 1e-5
          })
          if (matchedRow) customVal = String(matchedRow[mapLabelColumn] || '')
        }
        const ptName = pt.label || (language === 'th' ? 'จุดพิกัด' : 'Point')
        const text = formatText(ptName, pt.value, false, customVal)
        if (!text) return
        deepestItems.push({
          id,
          text,
          val: pt.value,
          latLng: [pt.lat, pt.lng],
          isUpper: false,
        })
      })
    } else {
      effectiveLevels.forEach(lvl => {
        const isUpper = isMulti && lvl !== deepest
        if (lvl === 'region') {
          const provFeatures = registry.getFeatures('province')
          HEALTH_ZONES.forEach(zone => {
            const matched = provFeatures.filter(f => {
              const keys = getLocKeys(f.properties, 'province')
              if (filters.scopePCodes && !filters.scopePCodes.has(keys.pCode)) return false
              const canonicalProv = PROVINCE_CODE_MAP[keys.pCode] || String(f.properties.P_Name_T ?? '')
              return zone.provinces.includes(cleanName(canonicalProv))
            })
          if (matched.length === 0) return
          let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity, zVal = 0
          matched.forEach(f => {
            const c = getCentroid(f)
            if (c) {
              if (c[0] < minLat) minLat = c[0]
              if (c[0] > maxLat) maxLat = c[0]
              if (c[1] < minLng) minLng = c[1]
              if (c[1] > maxLng) maxLng = c[1]
            }
            const keys = getLocKeys(f.properties, 'province')
            zVal += lookupSliceValue(periodSlice, 'province', keys.pCode, '', '')
          })
          const latLng: [number, number] = isFinite(minLat)
            ? [(minLat + maxLat) / 2, (minLng + maxLng) / 2]
            : [(zone.bounds[0][0] + zone.bounds[1][0]) / 2, (zone.bounds[0][1] + zone.bounds[1][1]) / 2]
          const nm = language === 'en' ? `Region ${zone.id}` : showLocationPrefix ? zone.label : `เขต ${zone.id}`
          const item: LabelDrawItem = {
            id: `region:${zone.id}`,
            text: formatText(nm, zVal, isUpper, ''),
            val: zVal,
            latLng,
            isUpper,
          }
          if (isUpper) upperItems.push(item)
          else deepestItems.push(item)
        })
        return
      }

      registry.getFeatures(lvl).forEach((f: GeoFeature) => {
        const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, lvl)
        if (!inLvlScope(lvl, pCode, aCode, tCode)) return
        const code = lvl === 'province' ? pCode : lvl === 'district' ? aCode : tCode
        let disp = lvl === 'province' ? p : lvl === 'district' ? a : t
        const resolved = locationResolver.getByCode(code)
        if (resolved) {
          if (language === 'en') {
            disp = (lvl === 'province' ? resolved.pNameEn : lvl === 'district' ? resolved.aNameEn : resolved.tNameEn) || disp
          } else {
            disp = (lvl === 'province' ? resolved.pName : lvl === 'district' ? resolved.aName : resolved.tName) || disp
          }
        }
        if (language !== 'en' && !showLocationPrefix) disp = stripThaiPrefix(disp, lvl)
        const c = getCentroid(f)
        if (!c) return
        const val = lookupSliceValue(periodSlice, lvl, pCode, aCode, tCode)
        const item: LabelDrawItem = {
          id: code,
          text: formatText(disp, val, isUpper, isUpper ? '' : (customByCode.get(code) || '')),
          val,
          latLng: c,
          isUpper,
        }
          if (isUpper) upperItems.push(item)
          else deepestItems.push(item)
        })
      })
    }

    if (mapLabelLimit === 'top-5') {
      deepestItems.sort((a, b) => b.val - a.val)
      deepestItems = deepestItems.slice(0, 5)
    } else if (mapLabelLimit === 'top-10') {
      deepestItems.sort((a, b) => b.val - a.val)
      deepestItems = deepestItems.slice(0, 10)
    } else if (mapLabelLimit === 'top-20') {
      deepestItems.sort((a, b) => b.val - a.val)
      deepestItems = deepestItems.slice(0, 20)
    } else if (mapLabelLimit === 'threshold') {
      deepestItems = deepestItems.filter(it => it.val >= mapLabelThreshold)
    }

    const drawList = [...deepestItems, ...upperItems]

    // Pass 1: Draw all leader lines & target anchor markers before label text
    drawList.forEach(item => {
      const callout = labelCallouts[item.id]
      const dx = (callout?.dx ?? 0) * scaleX
      const dy = (callout?.dy ?? 0) * scaleY
      if (!showCalloutLines || (dx === 0 && dy === 0)) return
      const [cx, cy] = project(item.latLng[0], item.latLng[1])
      const st = { ...globalLabelStyle, ...(callout?.style ?? {}) }
      const lineColor = st.lineColor || '#f1f5f9'

      ctx.save()
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + dx, cy + dy)
      ctx.strokeStyle = lineColor
      ctx.lineWidth = (st.lineWidth || 1.5) * scale
      if (st.lineStyle === 'dashed') ctx.setLineDash([4 * scale, 3 * scale])
      else if (st.lineStyle === 'dotted') ctx.setLineDash([1.5 * scale, 2 * scale])
      ctx.stroke()
      ctx.setLineDash([])

      if (st.markerType === 'dot') {
        ctx.beginPath()
        ctx.arc(cx, cy, 3.5 * scale, 0, Math.PI * 2)
        ctx.fillStyle = lineColor
        ctx.fill()
        ctx.strokeStyle = '#000000'
        ctx.lineWidth = Math.max(0.8, 1 * scale)
        ctx.stroke()
      } else if (st.markerType === 'arrow') {
        const angle = Math.atan2(-dy, -dx)
        const headLen = 6 * scale
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(cx - headLen * Math.cos(angle - Math.PI / 6), cy - headLen * Math.sin(angle - Math.PI / 6))
        ctx.lineTo(cx - headLen * Math.cos(angle + Math.PI / 6), cy - headLen * Math.sin(angle + Math.PI / 6))
        ctx.closePath()
        ctx.fillStyle = '#f43f5e'
        ctx.fill()
      }
      ctx.restore()
    })

    // Pass 2: Draw all label text on top of leader lines
    drawList.forEach(item => {
      const callout = labelCallouts[item.id]
      const dx = (callout?.dx ?? 0) * scaleX
      const dy = (callout?.dy ?? 0) * scaleY
      const [cx, cy] = project(item.latLng[0], item.latLng[1])
      const st = { ...globalLabelStyle, ...(callout?.style ?? {}) }

      const baseFont = st.fontSize || 10
      const fontPx = (isMulti ? (item.isUpper ? Math.round(baseFont * 1.25) : Math.max(8, Math.round(baseFont * 0.95))) : baseFont) * scale
      ctx.save()
      ctx.font = `700 ${fontPx}px 'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const outlineW = (st.textStrokeWidth ?? 1.5) * 2 * scale
      if (outlineW > 0) {
        ctx.strokeStyle = st.textStrokeColor || '#000000'
        ctx.lineWidth = outlineW
        ctx.lineJoin = 'round'
        ctx.strokeText(item.text, cx + dx, cy + dy)
      }
      ctx.fillStyle = st.color || '#ffffff'
      ctx.fillText(item.text, cx + dx, cy + dy)
      ctx.restore()
    })
  }

  return true
}
