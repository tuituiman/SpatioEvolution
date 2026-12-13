import type L from 'leaflet'
import { useAppStore, type MapWidgetConfig } from '../store/useAppStore'
import { getMap, getColor } from '../map/mapController'
import { getLocKeys, isInScope, getScopeFilters, getCentroid } from '../map/layerUtils'
import { getDictValue, getDictColor, buildCumulativeSlice, buildSelectionSlice } from '../data/aggregator'
import { registry, type GeoFeature } from '../data/registry'
import { locationResolver } from '../data/locationResolver'
import { HEALTH_ZONES } from '../data/healthZones'
import { cleanName } from '../data/thaiNormalizer'
import { parseToKey } from '../data/dateParser'
import {
  getActiveCoordinatesSlice,
  getPointCategoryEntries,
  hasNumericPointValues,
  isExplicitCssColor,
  type PointRecord,
} from '../map/pointLayer'
import type { PointShape } from '../map/pointShapes'
import { getEffectiveLabelLevels, type LabelLevel } from '../utils/labelHelpers'

/** Draw any PointShape centered at (x, y) on a 2D canvas context */
export function drawPointShapeOnCanvas(
  ctx: CanvasRenderingContext2D,
  shape: PointShape,
  x: number,
  y: number,
  r: number
): void {
  ctx.beginPath()
  switch (shape) {
    case 'square':
      ctx.rect(x - r, y - r, r * 2, r * 2)
      break
    case 'diamond':
      ctx.moveTo(x, y - r * 1.2)
      ctx.lineTo(x + r * 1.2, y)
      ctx.lineTo(x, y + r * 1.2)
      ctx.lineTo(x - r * 1.2, y)
      ctx.closePath()
      break
    case 'triangle':
      ctx.moveTo(x, y - r * 1.2)
      ctx.lineTo(x + r * 1.1, y + r * 0.9)
      ctx.lineTo(x - r * 1.1, y + r * 0.9)
      ctx.closePath()
      break
    case 'star': {
      const outer = r * 1.3
      const inner = r * 0.55
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? outer : inner
        const angle = -Math.PI / 2 + (i * Math.PI) / 5
        const px = x + Math.cos(angle) * rad
        const py = y + Math.sin(angle) * rad
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
      break
    }
    case 'cross': {
      const arm = r * 1.1
      const th = Math.max(1.5, r * 0.38)
      ctx.moveTo(x - th, y - arm)
      ctx.lineTo(x + th, y - arm)
      ctx.lineTo(x + th, y - th)
      ctx.lineTo(x + arm, y - th)
      ctx.lineTo(x + arm, y + th)
      ctx.lineTo(x + th, y + th)
      ctx.lineTo(x + th, y + arm)
      ctx.lineTo(x - th, y + arm)
      ctx.lineTo(x - th, y + th)
      ctx.lineTo(x - arm, y + th)
      ctx.lineTo(x - arm, y - th)
      ctx.lineTo(x - th, y - th)
      ctx.closePath()
      break
    }
    case 'circle':
    default:
      ctx.arc(x, y, r, 0, Math.PI * 2)
      break
  }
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
    colorMode,
    geoMode,
    pointStyle,
    pointCategoryVisual,
    pointCategoryStyles,
    pointSize,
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

  // 1. Admin polygons (choropleth / bubble base / point base)
  if (showBoundaries && features.length > 0) {
    let maxBubbleVal = globalBreaks.length > 0 ? globalBreaks[globalBreaks.length - 1] : 0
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
      const valColor = isChoropleth && globalBreaks.length > 0
        ? getColor(val, globalBreaks, palette, customColors)
        : '#f8fafc'

      const hasData = isChoropleth && (val > 0 || !!directColor)
      if (!hasData && !showZeroAreas) return

      traceGeoRings(ctx, f.geometry, project)
      ctx.fillStyle = hasData ? (directColor || valColor) : '#f8fafc'
      ctx.fill()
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
        const radius = Math.max(3, Math.sqrt(val / maxBubbleVal) * 20 * bubbleScale) * scale
        const fill = globalBreaks.length > 0 ? getColor(val, globalBreaks, palette, customColors) : '#4f46e5'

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

  // 3. Coordinate points
  if (geoMode === 'coordinate') {
    const keysToUse = useSelection
      ? periods.filter(p => selectedPeriods.has(p.key)).map(p => p.key)
      : isCumulative
        ? periods.slice(safeStartIdx, stepIdx + 1).map(p => p.key)
        : [period.key]
    const sliceData = getActiveCoordinatesSlice(keysToUse)
    const hasNumericVal = hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode })
    const catEntries = getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
    const catMap = new Map(catEntries.map(e => [e.label, e]))
    const breaks = globalBreaks.length > 0 ? globalBreaks : [1, 5, 10, 50, 100]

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
        const r = Math.max(10, 18 * scale)
        const c = pt.color ? resolvePtColor(pt, '#ef4444') : '#ef4444'
        ctx.save()
        ctx.globalAlpha = Math.min(0.25, 0.04 * Math.max(1, pt.value))
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.fillStyle = c
        ctx.fill()
        ctx.restore()
      })
    } else {
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0 && !pt.color) return
        const [cx, cy] = project(pt.lat, pt.lng)
        const shape = resolvePtShape(pt)
        const color = resolvePtColor(pt, pointStyle === 'proportional' ? '#3b82f6' : '#4f46e5')
        const baseR = Math.max(4, pointSize - 1)
        const radius = (pointStyle === 'proportional' && hasNumericVal
          ? Math.min(65, Math.max(baseR, baseR + Math.sqrt(Math.max(0, pt.value)) * 2.5))
          : pointSize) * scale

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
  }

  // 4. Admin Borders
  if (showBorders) {
    const isWhiteBg =
      (showBoundaries && showZeroAreas) ||
      (showBaseMap && baseMapStyle === 'street') ||
      (options.transparent && showBoundaries)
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

    if (adminLevel === 'subdistrict') drawBorderLevel('subdistrict', subColor, 0.5, 0.6)
    if (adminLevel === 'district' || adminLevel === 'subdistrict') drawBorderLevel('district', distColor, 1.2, 0.85)
    drawBorderLevel('province', provColor, 2.5, 1.0)
  }

  // 5. Multi-Level Area Labels & Callouts
  if (mapLabelSource !== 'none' && geoMode !== 'coordinate') {
    const effectiveLevels = getEffectiveLabelLevels(mapLabelLevels, mapLabelNameLevel, adminLevel)
    const isMulti = effectiveLevels.length > 1
    const deepest = effectiveLevels[effectiveLevels.length - 1]
    const mapWidget = canvasWidgets.find(w => w.type === 'map')
    const mapCfg = mapWidget ? (widgetConfigs[mapWidget.id] as MapWidgetConfig | undefined) : undefined
    const showCalloutLines = mapCfg?.showLabelCallouts ?? true

    const customByCode = new Map<string, string>()
    if (mapLabelSource === 'custom-column' && mapLabelColumn && rawRows.length > 0 && locationResolver.isReady()) {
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

    effectiveLevels.forEach(lvl => {
      const isUpper = isMulti && lvl !== deepest
      if (lvl === 'region') {
        const provFeatures = registry.getFeatures('province')
        HEALTH_ZONES.forEach(zone => {
          const matched = provFeatures.filter(f => {
            const keys = getLocKeys(f.properties, 'province')
            if (filters.scopePCodes && !filters.scopePCodes.has(keys.pCode)) return false
            return zone.provinces.includes(cleanName(keys.p))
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
    drawList.forEach(item => {
      const callout = labelCallouts[item.id]
      const dx = (callout?.dx ?? 0) * scaleX
      const dy = (callout?.dy ?? 0) * scaleY
      const [cx, cy] = project(item.latLng[0], item.latLng[1])
      const st = { ...globalLabelStyle, ...(callout?.style ?? {}) }

      if (showCalloutLines && (dx !== 0 || dy !== 0)) {
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(cx + dx, cy + dy)
        ctx.strokeStyle = st.lineColor || '#f1f5f9'
        ctx.lineWidth = (st.lineWidth || 1.5) * scale
        if (st.lineStyle === 'dashed') ctx.setLineDash([4 * scale, 3 * scale])
        else if (st.lineStyle === 'dotted') ctx.setLineDash([1.5 * scale, 2 * scale])
        ctx.stroke()
        ctx.restore()
      }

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
