import type L from 'leaflet'
import { useAppStore, type MapWidgetConfig } from '../store/useAppStore'
import type { Scope } from '../types'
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
  getCoordinateKdeSurface,
  getPointCategoryEntries,
  hasNumericPointValues,
  resolveCoordinatePointColor,
  type PointRecord,
} from '../map/pointLayer'
import { getContrastingStroke } from '../map/kdeEngine'
import { drawShapeOnCanvas, type PointShape } from '../map/pointShapes'
import { getEffectiveLabelLevels, type LabelLevel } from '../utils/labelHelpers'
import { applyLabelLimitFilter } from '../utils/labelFilter'
import { resolveLabelCollisions } from '../utils/labelCollision'
import { getBorderLevelStyles } from '../map/borderLayer'
import { resolveExportMapBreaks } from '../utils/exportScaleEngine'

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

const _path2dCache = new WeakMap<GeoFeature, { key: string; path: Path2D }>()
const HAS_PATH2D = typeof Path2D !== 'undefined'

const ZONE_PROVINCE_SETS = HEALTH_ZONES.map(z => ({
  zone: z,
  provinces: new Set(z.provinces.map(p => cleanName(p))),
}))

function traceGeoRings(
  target: CanvasRenderingContext2D | Path2D,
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
        if (i === 0) target.moveTo(px, py)
        else target.lineTo(px, py)
      }
      target.closePath()
    }
  }

  if (typeof (target as CanvasRenderingContext2D).beginPath === 'function') {
    ;(target as CanvasRenderingContext2D).beginPath()
  }
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    drawPoly(g.coordinates as number[][][])
  } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    for (const poly of g.coordinates as number[][][][]) {
      drawPoly(poly)
    }
  }
}

function getFeaturePath2D(
  f: GeoFeature,
  cameraKey: string,
  project: (lat: number, lng: number) => [number, number]
): Path2D {
  const cached = _path2dCache.get(f)
  if (cached && cached.key === cameraKey) {
    return cached.path
  }
  const path = new Path2D()
  traceGeoRings(path, f.geometry, project)
  _path2dCache.set(f, { key: cameraKey, path })
  return path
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
  options: {
    transparent: boolean
    bgColor: string
    startIdx?: number
    endIdx?: number
    mapInstance?: L.Map | null
    scopeOverride?: Scope
    widgetId?: string
  }
): boolean {
  const map: L.Map | null = options.mapInstance ?? getMap()
  if (!map) return false
  const container = map.getContainer()
  const rect = container.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false

  const scaleX = targetWidth / rect.width
  const scaleY = targetHeight / rect.height
  const scale = Math.min(scaleX, scaleY)
  const mapCenter = map.getCenter()
  const cameraKey = `${map.getZoom()}|${mapCenter.lat.toFixed(6)},${mapCenter.lng.toFixed(6)}|${targetWidth}x${targetHeight}|${rect.width.toFixed(1)}x${rect.height.toFixed(1)}`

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
    numClasses,
    colorMode,
    geoMode,
    pointStyle,
    pointColor,
    pointColorStrategy,
    kdeKernel,
    kdeBandwidthMode,
    kdeBandwidthKm,
    kdeScaleMode,
    kdeWeighted,
    kdeClipToScope,
    kdeOpacity,
    kdeShowPoints,
    kdePointColor,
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
    mapLabelTopPerArea,
    mapLabelAvoidOverlap,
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

  const activeScope = options.scopeOverride ?? scope
  const filters = getScopeFilters(activeScope)
  const features = registry.getFeatures(adminLevel)

  const resolvedBreaks = resolveExportMapBreaks(s, options.widgetId, true)
  let effectiveAdminBreaks = resolvedBreaks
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

      if (HAS_PATH2D) {
        const path = getFeaturePath2D(f, cameraKey, project)
        if (hasData || showZeroAreas) {
          ctx.fillStyle = hasData ? (directColor || valColor) : '#f8fafc'
          ctx.fill(path, 'evenodd')
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.8)'
        ctx.lineWidth = Math.max(0.5, 0.5 * scale)
        ctx.stroke(path)
      } else {
        traceGeoRings(ctx, f.geometry, project)
        if (hasData || showZeroAreas) {
          ctx.fillStyle = hasData ? (directColor || valColor) : '#f8fafc'
          ctx.fill('evenodd')
        }
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.8)'
        ctx.lineWidth = Math.max(0.5, 0.5 * scale)
        ctx.stroke()
      }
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
    const sliceData = getActiveCoordinatesSlice(keysToUse, activeScope)
    activePointsSlice = sliceData
    const hasNumericVal = hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode })
    const catEntries = getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
    const catMap = new Map(catEntries.map(e => [e.label, e]))
    const pointVals = sliceData.map(pt => pt.value).filter(v => v > 0)
    const breaks = resolvedBreaks.length > 0
      ? resolvedBreaks
      : (pointVals.length > 0 ? calcBreaks(pointVals, numClasses) : [1, 5, 10, 50, 100])

    const resolvePtShape = (pt: PointRecord): PointShape => {
      if (pt.category && (pointCategoryVisual === 'shape' || pointCategoryVisual === 'both')) {
        return catMap.get(pt.category)?.shape ?? 'circle'
      }
      return 'circle'
    }
    const resolvePtColor = (pt: PointRecord, fallback: string) =>
      resolveCoordinatePointColor(pt, {
        colorMode,
        pointColorStrategy,
        pointColor: fallback,
        pointCategoryVisual,
        categoryMap: catMap,
        hasNumericVal,
        breaks,
        palette,
        customColors,
      })

    const basePointColor = pointColor || '#3b82f6'

    if (pointStyle === 'heatmap') {
      const kdeOverridePeriodKeys = useSelection
        ? periods.filter(p => selectedPeriods.has(p.key)).map(p => p.key)
        : undefined
      const { surface } = getCoordinateKdeSurface(sliceData, {
        scope: activeScope,
        scaleScope: activeScope,
        isCumulative: useSelection ? true : isCumulative,
        startIdx: useSelection ? 0 : safeStartIdx,
        endIdx: useSelection ? undefined : options.endIdx,
        overridePeriodKeys: kdeOverridePeriodKeys,
        adminLevel,
        hasNumericVal,
        palette,
        customColors,
        kdeKernel,
        kdeBandwidthMode,
        kdeBandwidthKm,
        kdeScaleMode,
        kdeWeighted,
        kdeClipToScope,
        kdeOpacity,
        gridMaxDim: 220,
      })
      if (surface && surface.canvas) {
        const [south, west] = surface.bounds[0]
        const [north, east] = surface.bounds[1]
        const tl = project(north, west)
        const br = project(south, east)
        const dw = br[0] - tl[0]
        const dh = br[1] - tl[1]
        if (dw > 0 && dh > 0) {
          ctx.drawImage(surface.canvas, tl[0], tl[1], dw, dh)
        }
        surface.canvas.width = 0
        surface.canvas.height = 0
      }
      if (kdeShowPoints) {
        const dotR = Math.max(2.5, Math.min(8, pointSize * 0.55)) * scale
        const dotStroke = getContrastingStroke(kdePointColor)
        sliceData.forEach(pt => {
          if (hasNumericVal && pt.value <= 0) return
          const [cx, cy] = project(pt.lat, pt.lng)
          ctx.save()
          ctx.beginPath()
          ctx.arc(cx, cy, dotR, 0, Math.PI * 2)
          ctx.fillStyle = kdePointColor
          ctx.globalAlpha = 0.92
          ctx.fill()
          ctx.strokeStyle = dotStroke
          ctx.lineWidth = Math.max(0.8, 1.25 * scale)
          ctx.stroke()
          ctx.restore()
        })
      }
    } else {
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0 && !pt.color) return
        const [cx, cy] = project(pt.lat, pt.lng)
        const shape = resolvePtShape(pt)
        const color = resolvePtColor(pt, basePointColor)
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

  // 4. Admin Borders (exact shared styles from borderLayer.ts)
  if (showBorders) {
    const widgetShowBaseMap = options.widgetId
      ? ((widgetConfigs[options.widgetId] as MapWidgetConfig | undefined)?.showBaseMap ?? showBaseMap)
      : showBaseMap
    const isWhiteBg =
      (showBoundaries && showZeroAreas) ||
      (!options.transparent && widgetShowBaseMap && baseMapStyle === 'street') ||
      (!options.transparent && !widgetShowBaseMap && options.bgColor.toLowerCase() === '#ffffff')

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
        if (HAS_PATH2D) {
          ctx.stroke(getFeaturePath2D(f, cameraKey, project))
        } else {
          traceGeoRings(ctx, f.geometry, project)
          ctx.stroke()
        }
      })
      ctx.restore()
    }

    getBorderLevelStyles(adminLevel, isWhiteBg).forEach(spec => {
      drawBorderLevel(spec.level, spec.color, spec.weight, spec.opacity)
    })
  }

  // 5. Multi-Level Area Labels & Callouts (Admin & Coordinate Points)
  if (mapLabelSource !== 'none') {
    const effectiveLevels = getEffectiveLabelLevels(mapLabelLevels, mapLabelNameLevel, adminLevel)
    const isMulti = geoMode !== 'coordinate' && effectiveLevels.length > 1
    const deepest = effectiveLevels[effectiveLevels.length - 1]
    const mapWidget = options.widgetId
      ? canvasWidgets.find(w => w.id === options.widgetId)
      : canvasWidgets.find(w => w.type === 'map')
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
      cx: number
      cy: number
      isUpper: boolean
      pCode?: string
      aCode?: string
      tCode?: string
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
      const coordCustomMap = new Map<string, string>()
      if (mapLabelSource === 'custom-column' && mapLabelColumn && rawRows.length > 0 && dataKeys.lat && dataKeys.lng) {
        const activeKeysSet = useSelection
          ? selectedPeriods
          : isCumulative
            ? new Set(periods.slice(safeStartIdx, stepIdx + 1).map(p => p.key))
            : new Set([period.key])
        for (let rIdx = 0; rIdx < rawRows.length; rIdx++) {
          const row = rawRows[rIdx]
          if (dataKeys.date) {
            const k = parseToKey(row[dataKeys.date], groupingMode)
            if (!activeKeysSet.has(k)) continue
          }
          const rLat = parseFloat(String(row[dataKeys.lat] ?? '').trim())
          const rLng = parseFloat(String(row[dataKeys.lng] ?? '').trim())
          if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue
          const valStr = String(row[mapLabelColumn] ?? '').trim()
          if (!valStr) continue
          const rColor = dataKeys.color ? String(row[dataKeys.color] ?? '').trim() : ''
          const baseKey = `${rLat.toFixed(5)},${rLng.toFixed(5)}`
          if (rColor) coordCustomMap.set(`${baseKey}|${rColor}`, valStr)
          if (!coordCustomMap.has(baseKey)) coordCustomMap.set(baseKey, valStr)
        }
      }

      activePointsSlice.forEach((pt) => {
        if (pt.value <= 0 && !pt.color) return
        const id = pt.color
          ? `point_${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}_${pt.color}`
          : `point_${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}`
        let customVal = ''
        if (mapLabelSource === 'custom-column' && mapLabelColumn) {
          const baseKey = `${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`
          customVal = (pt.color ? coordCustomMap.get(`${baseKey}|${pt.color}`) : undefined) ?? coordCustomMap.get(baseKey) ?? ''
        }
        const ptName = pt.label || (language === 'th' ? 'จุดพิกัด' : 'Point')
        const text = formatText(ptName, pt.value, false, customVal)
        if (!text) return
        const [cx, cy] = project(pt.lat, pt.lng)
        deepestItems.push({
          id,
          text,
          val: pt.value,
          latLng: [pt.lat, pt.lng],
          cx,
          cy,
          isUpper: false,
        })
      })
    } else {
      effectiveLevels.forEach(lvl => {
        const isUpper = isMulti && lvl !== deepest
        if (lvl === 'region') {
          const provFeatures = registry.getFeatures('province')
          ZONE_PROVINCE_SETS.forEach(({ zone, provinces: zoneProvs }) => {
            const matched = provFeatures.filter(f => {
              const keys = getLocKeys(f.properties, 'province')
              if (filters.scopePCodes && !filters.scopePCodes.has(keys.pCode)) return false
              const canonicalProv = PROVINCE_CODE_MAP[keys.pCode] || String(f.properties.P_Name_T ?? '')
              return zoneProvs.has(cleanName(canonicalProv))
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
            const [cx, cy] = project(latLng[0], latLng[1])
            const item: LabelDrawItem = {
              id: `region:${zone.id}`,
              text: formatText(nm, zVal, isUpper, ''),
              val: zVal,
              latLng,
              cx,
              cy,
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
          const [cx, cy] = project(c[0], c[1])
          const item: LabelDrawItem = {
            id: code,
            text: formatText(disp, val, isUpper, isUpper ? '' : (customByCode.get(code) || '')),
            val,
            latLng: c,
            cx,
            cy,
            isUpper,
            pCode,
            aCode,
            tCode,
          }
          if (isUpper) upperItems.push(item)
          else deepestItems.push(item)
        })
      })
    }

    deepestItems = applyLabelLimitFilter(deepestItems, {
      limit: mapLabelLimit,
      threshold: mapLabelThreshold,
      scope: activeScope,
      geoMode,
      perArea: mapLabelTopPerArea,
    })

    const drawList = [...deepestItems, ...upperItems]
    const primaryMapId = canvasWidgets.find(w => w.type === 'map')?.id
    const isPrimaryCanvasMap = !options.widgetId || options.widgetId === primaryMapId
    const getCanvasCallout = (itemId: string) =>
      (options.widgetId ? labelCallouts[`${options.widgetId}::${itemId}`] : undefined) ??
      (isPrimaryCanvasMap ? labelCallouts[itemId] : undefined)

    const collisionMap = resolveLabelCollisions(
      drawList.map(item => {
        const callout = getCanvasCallout(item.id)
        const st = { ...globalLabelStyle, ...(callout?.style ?? {}) }
        const baseFont = st.fontSize || 10
        const fontPx = (isMulti ? (item.isUpper ? Math.round(baseFont * 1.25) : Math.max(8, Math.round(baseFont * 0.95))) : baseFont) * scale
        ctx.save()
        ctx.font = `700 ${fontPx}px 'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif`
        const measuredW = ctx.measureText(item.text).width + 16 * scale
        ctx.restore()
        return {
          id: item.id,
          cx: item.cx,
          cy: item.cy,
          width: Math.max(24 * scale, measuredW),
          height: Math.max(14 * scale, fontPx * 1.35 + 10 * scale),
          manualDx: (callout?.dx ?? 0) * scaleX,
          manualDy: (callout?.dy ?? 0) * scaleY,
          isUpper: item.isUpper,
          val: item.val,
        }
      }),
      {
        enabled: mapLabelAvoidOverlap,
        containerWidth: targetWidth,
        containerHeight: targetHeight,
        scale,
      }
    )

    // Pass 1: Draw all leader lines & target anchor markers before label text
    drawList.forEach(item => {
      const callout = getCanvasCallout(item.id)
      const col = collisionMap.get(item.id)
      const dx = col?.dx ?? (callout?.dx ?? 0) * scaleX
      const dy = col?.dy ?? (callout?.dy ?? 0) * scaleY
      const hasManualMove = (callout?.dx ?? 0) !== 0 || (callout?.dy ?? 0) !== 0
      if (!showCalloutLines || (dx === 0 && dy === 0) || (!hasManualMove && !col?.showAutoLeader)) return
      const { cx, cy } = item
      const st = { ...globalLabelStyle, ...(callout?.style ?? {}) }
      const lineColor = st.lineColor || '#f1f5f9'

      ctx.save()
      ctx.globalAlpha = hasManualMove ? 1 : 0.75
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + dx, cy + dy)
      ctx.strokeStyle = lineColor
      ctx.lineWidth = hasManualMove ? (st.lineWidth || 1.5) * scale : Math.max(0.8 * scale, (st.lineWidth || 1.5) * 0.75 * scale)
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
      const callout = getCanvasCallout(item.id)
      const col = collisionMap.get(item.id)
      const dx = col?.dx ?? (callout?.dx ?? 0) * scaleX
      const dy = col?.dy ?? (callout?.dy ?? 0) * scaleY
      const { cx, cy } = item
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
