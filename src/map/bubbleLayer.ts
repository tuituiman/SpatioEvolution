import L from 'leaflet'
import { registry } from '../data/registry'
import { getDictValue } from '../data/aggregator'
import { getMap, PANES, getColor, calcBreaks } from './mapController'
import { getLocKeys, makeTooltip, getScopeFilters, isInScope, getCentroid } from './layerUtils'
import { useAppStore, type AppState } from '../store/useAppStore'

let _layerGroup: L.LayerGroup | null = null
let _layerMap: L.Map | null = null
let _layerLevel: string = ''
const _markerByKey = new Map<string, L.CircleMarker>()

/** สร้าง / อัปเดต Bubble Layer แบบ in-place (Single Pass + Marker Reuse) */
export function mountBubbles(
  dictionary: AppState['dictionary'], dateKey: string, level: AppState['adminLevel'],
  palette: string, scope: AppState['scope'], breaks?: number[], customColors?: string[],
  bubbleScale: number = 1.0
): void {
  const map = getMap()
  if (!map) return

  if (_layerGroup && (_layerMap !== map || _layerLevel !== level || !map.hasLayer(_layerGroup))) {
    try { _layerMap?.removeLayer(_layerGroup) } catch { /* ignore */ }
    _layerGroup = null
    _markerByKey.clear()
  }
  if (!_layerGroup) {
    _layerGroup = L.layerGroup().addTo(map)
    _layerMap = map
    _layerLevel = level
  }

  const features = registry.getFeatures(level)
  const filters = getScopeFilters(scope)
  const language = useAppStore.getState().language
  const hasForcedBreaks = Boolean(breaks && breaks.length > 0)

  let maxVal = hasForcedBreaks ? breaks![breaks!.length - 1] : 0
  const allVals: number[] = []
  const items: Array<{ key: string; p: string; a: string; t: string; val: number; centroid: [number, number] }> = []

  features.forEach((f, idx) => {
    const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, level)
    if (!isInScope(pCode, aCode, filters, tCode)) return

    const val = getDictValue(dictionary, dateKey, p, a, t, level, pCode, aCode, tCode)
    if (!val || val <= 0) return

    if (!hasForcedBreaks) {
      if (val > maxVal) maxVal = val
      allVals.push(val)
    }

    const centroid = getCentroid(f)
    if (!centroid) return

    const key = level === 'province'
      ? (pCode || `${p}_${idx}`)
      : level === 'district'
        ? (aCode || `${p}|${a}_${idx}`)
        : (tCode || `${p}|${a}|${t}_${idx}`)
    items.push({ key, p, a, t, val, centroid })
  })

  if (!maxVal) maxVal = 1
  const activeBreaks = hasForcedBreaks
    ? breaks!
    : (allVals.length > 0 ? calcBreaks(allVals, useAppStore.getState().numClasses) : [])

  const activeKeys = new Set<string>()
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    activeKeys.add(it.key)
    const safeRatio = (Number.isFinite(maxVal) && maxVal > 0 && Number.isFinite(it.val)) ? Math.max(0, it.val / maxVal) : 0
    const radius = Math.min(60, Math.max(3, Math.sqrt(safeRatio) * 20 * bubbleScale))
    const fillColor = getColor(it.val, activeBreaks, palette, customColors)
    const tooltipKey = `${it.val}_${language}`

    const existing = _markerByKey.get(it.key) as (L.CircleMarker & { _lastTipKey?: string; _lastColor?: string; _lastRadius?: number }) | undefined
    if (existing) {
      if (existing._lastRadius !== radius) {
        existing.setRadius(radius)
        existing._lastRadius = radius
      }
      if (existing._lastColor !== fillColor) {
        existing.setStyle({ fillColor })
        existing._lastColor = fillColor
      }
      if (existing._lastTipKey !== tooltipKey) {
        const html = makeTooltip(it.p, it.a, it.t, it.val, level)
        if (existing.getTooltip()) {
          existing.setTooltipContent(html)
        } else {
          existing.bindTooltip(html, { sticky: true, className: 'spatio-tooltip', opacity: 1 })
        }
        existing._lastTipKey = tooltipKey
      }
    } else {
      const circle = L.circleMarker(it.centroid, {
        pane: PANES.BUBBLE.name, radius, fillColor, color: '#ffffff',
        weight: 1.5, opacity: 0.9, fillOpacity: 0.7, bubblingMouseEvents: true
      }) as L.CircleMarker & { _lastTipKey?: string; _lastColor?: string; _lastRadius?: number }
      circle._lastRadius = radius
      circle._lastColor = fillColor
      circle._lastTipKey = tooltipKey
      circle.bindTooltip(makeTooltip(it.p, it.a, it.t, it.val, level), { sticky: true, className: 'spatio-tooltip', opacity: 1 })
      _layerGroup.addLayer(circle)
      _markerByKey.set(it.key, circle)
    }
  }

  // Remove stale markers no longer present in current slice/scope
  for (const [key, marker] of _markerByKey.entries()) {
    if (!activeKeys.has(key)) {
      _layerGroup.removeLayer(marker)
      _markerByKey.delete(key)
    }
  }
}

export function destroyBubbles(): void {
  if (_layerGroup) {
    try { (_layerMap ?? getMap())?.removeLayer(_layerGroup) } catch { /* ignore */ }
    _layerGroup.clearLayers()
    _layerGroup = null
  }
  _layerMap = null
  _layerLevel = ''
  _markerByKey.clear()
}
