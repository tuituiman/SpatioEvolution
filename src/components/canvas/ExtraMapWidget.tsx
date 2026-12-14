import React, { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { clsx } from 'clsx'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, type CanvasWidget, type MapWidgetConfig } from '../../store/useAppStore'
import type { Scope } from '../../types'
import { registry, type GeoFeature } from '../../data/registry'
import { buildCumulativeSlice, buildSelectionSlice, getDictColor, getDictValue } from '../../data/aggregator'
import {
  PANES,
  calcBreaks,
  createBaseTileLayer,
  ensureGeoLevelLoaded,
  fitLeafletMapToScope,
  getColor,
} from '../../map/mapController'
import { registerExportMap, unregisterExportMap } from '../../map/exportMapRegistry'
import { getBorderLevelStyles } from '../../map/borderLayer'
import { escapeHtml, getCentroid, getLocKeys, getScopeFilters, isInScope, makeTooltip } from '../../map/layerUtils'
import {
  getActiveCoordinatesSlice,
  getPointCategoryEntries,
  hasNumericPointValues,
  mountKdeLayerOnGroup,
  resolveCoordinatePointColor,
  type PointRecord,
} from '../../map/pointLayer'
import { createPointMarker, type PointShape } from '../../map/pointShapes'
import { getActiveScopeItems } from '../../utils/scopeHelpers'
import { getExportUnionScope, resolveExportMapBreaks } from '../../utils/exportScaleEngine'
import { MapCallouts } from '../MapCallouts'

interface ExtraMapWidgetProps {
  widget: CanvasWidget
  mapConfig?: MapWidgetConfig
  isTransparentPreview: boolean
  aspectRatio: '16:9' | '4:3' | 'A4-landscape'
}

const hexToRgba = (hex: string, alpha: number) => {
  if (!hex || hex === 'transparent') return 'transparent'
  const clean = hex.replace('#', '').trim()
  if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(clean)) return hex
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean
  const r = parseInt(full.substring(0, 2), 16)
  const g = parseInt(full.substring(2, 4), 16)
  const b = parseInt(full.substring(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export const ExtraMapWidget: React.FC<ExtraMapWidgetProps> = React.memo(({
  widget,
  mapConfig,
  isTransparentPreview,
  aspectRatio,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const tileLayerRef = useRef<L.TileLayer | null>(null)
  const dataLayerRef = useRef<L.GeoJSON | null>(null)
  const choroSigRef = useRef<string>('')
  const overlayGroupRef = useRef<L.LayerGroup | null>(null)
  const borderGroupRef = useRef<L.LayerGroup | null>(null)
  const lastFittedScopeRef = useRef<string | null>(null)

  const [localMap, setLocalMap] = useState<L.Map | null>(null)
  const [geoTick, setGeoTick] = useState(0)

  const {
    adminLevel,
    displayMode,
    scope,
    dictionary,
    periods,
    currentStep,
    isCumulative,
    timelineStartKey,
    timelineEndKey,
    selectedPeriods,
    globalBreaks,
    numClasses,
    palette,
    customColors,
    isBreaksCustomized,
    scaleStatsToRange,
    groupingMode,
    exportScaleSig,
    colorScaleMode,
    canvasTheme,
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
    baseMapStyle,
    showBaseMap,
    showBoundaries,
    showZeroAreas,
    showBorders,
    rawRows,
    dataKeys,
    ingestionMode,
    language,
    mapVersion,
  } = useAppStore(
    useShallow(s => ({
      adminLevel: s.adminLevel,
      displayMode: s.displayMode,
      scope: s.scope,
      dictionary: s.dictionary,
      periods: s.periods,
      currentStep: s.currentStep,
      isCumulative: s.isCumulative,
      timelineStartKey: s.timelineStartKey,
      timelineEndKey: s.timelineEndKey,
      selectedPeriods: s.selectedPeriods,
      globalBreaks: s.globalBreaks,
      numClasses: s.numClasses,
      isBreaksCustomized: s.isBreaksCustomized,
      scaleStatsToRange: s.scaleStatsToRange,
      groupingMode: s.groupingMode,
      exportScaleSig: s.canvasWidgets
        .filter(w => w.type === 'map')
        .map(w => {
          const c = s.widgetConfigs[w.id] as MapWidgetConfig | undefined
          return `${w.id}:${JSON.stringify(c?.customScope ?? null)}`
        })
        .join(';'),
      colorScaleMode: s.canvasSettings.colorScaleMode ?? 'shared-canvas',
      canvasTheme: s.canvasSettings.theme,
      palette: s.palette,
      customColors: s.customColors,
      colorMode: s.colorMode,
      geoMode: s.geoMode,
      pointStyle: s.pointStyle,
      pointColor: s.pointColor,
      pointColorStrategy: s.pointColorStrategy,
      kdeKernel: s.kdeKernel,
      kdeBandwidthMode: s.kdeBandwidthMode,
      kdeBandwidthKm: s.kdeBandwidthKm,
      kdeScaleMode: s.kdeScaleMode,
      kdeWeighted: s.kdeWeighted,
      kdeClipToScope: s.kdeClipToScope,
      kdeOpacity: s.kdeOpacity,
      kdeShowPoints: s.kdeShowPoints,
      kdePointColor: s.kdePointColor,
      pointCategoryVisual: s.pointCategoryVisual,
      pointCategoryStyles: s.pointCategoryStyles,
      pointSize: s.pointSize,
      pointRadiusBuffer: s.pointRadiusBuffer,
      bubbleScale: s.bubbleScale,
      baseMapStyle: s.baseMapStyle,
      showBaseMap: s.showBaseMap,
      showBoundaries: s.showBoundaries,
      showZeroAreas: s.showZeroAreas,
      showBorders: s.showBorders,
      rawRows: s.rawRows,
      dataKeys: s.dataKeys,
      ingestionMode: s.ingestionMode,
      language: s.language,
      mapVersion: s.mapVersion,
    }))
  )

  const effectiveScope: Scope = useMemo(
    () => mapConfig?.customScope ?? scope,
    [mapConfig?.customScope, scope]
  )
  const effectiveScopeKey = useMemo(() => JSON.stringify(effectiveScope), [effectiveScope])
  const effectiveBreaks = useMemo(() => {
    const { canvasWidgets, widgetConfigs } = useAppStore.getState()
    return resolveExportMapBreaks(
      {
        canvasSettings: { colorScaleMode },
        canvasWidgets,
        widgetConfigs,
        globalBreaks,
        isBreaksCustomized,
        scope,
        dictionary,
        rawRows,
        periods,
        adminLevel,
        geoMode,
        isCumulative,
        selectedPeriods,
        timelineStartKey,
        timelineEndKey,
        numClasses,
        scaleStatsToRange,
        dataKeys,
        groupingMode,
      },
      widget.id,
      true
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    widget.id, colorScaleMode, exportScaleSig, globalBreaks,
    isBreaksCustomized, scope, dictionary, rawRows, periods, adminLevel,
    geoMode, isCumulative, selectedPeriods, timelineStartKey, timelineEndKey,
    numClasses, scaleStatsToRange, dataKeys, groupingMode, geoTick,
  ])
  const effectiveShowBaseMap = !isTransparentPreview && (mapConfig?.showBaseMap ?? showBaseMap)
  const effectiveShowBaseMapRef = useRef(effectiveShowBaseMap)
  useEffect(() => {
    effectiveShowBaseMapRef.current = effectiveShowBaseMap
  }, [effectiveShowBaseMap])

  // Subscribe to GeoJSON registry loads
  useEffect(() => {
    const onLoad = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(onLoad)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(onLoad)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])

  // Ensure needed admin GeoJSON level is loaded
  useEffect(() => {
    let cancelled = false
    const tasks: Promise<void>[] = [ensureGeoLevelLoaded('province')]
    if (adminLevel === 'district' || adminLevel === 'subdistrict') {
      tasks.push(ensureGeoLevelLoaded('district'))
    }
    if (adminLevel === 'subdistrict') {
      tasks.push(ensureGeoLevelLoaded('subdistrict'))
    }
    const activeItems = getActiveScopeItems(effectiveScope)
    if (geoMode === 'coordinate') {
      if (activeItems.some(i => i.district !== 'all')) tasks.push(ensureGeoLevelLoaded('district'))
      if (activeItems.some(i => i.subdistrict && i.subdistrict !== 'all')) tasks.push(ensureGeoLevelLoaded('subdistrict'))
    }
    Promise.all(tasks)
      .then(() => {
        if (!cancelled) setGeoTick(v => v + 1)
      })
      .catch(err => console.warn('ExtraMapWidget geo load error:', err))
    return () => { cancelled = true }
  }, [adminLevel, geoMode, effectiveScope])

  // Initialize independent Leaflet instance
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const c = el as unknown as Record<string, unknown>
    delete c._leaflet_id
    delete c._leaflet

    const map = L.map(el, {
      center: [13.0, 101.5],
      zoom: 5.5,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      zoomSnap: 0.2,
      zoomDelta: 0.2,
      maxZoom: 20,
      wheelPxPerZoomLevel: 120,
    })

    const paneList = [PANES.BASE, PANES.CHOROPLETH, PANES.BUBBLE, PANES.BORDER]
    paneList.forEach(p => {
      const pane = map.createPane(p.name)
      pane.style.zIndex = String(p.z)
      if (p.name === PANES.BORDER.name || p.name === PANES.BASE.name) {
        pane.style.pointerEvents = 'none'
      }
    })

    mapRef.current = map
    registerExportMap(widget.id, map)
    setLocalMap(map)

    let resizeObserver: ResizeObserver | null = null
    let resizeRafId: number | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect
        if (rect && rect.width > 0 && rect.height > 0) {
          if (resizeRafId !== null) cancelAnimationFrame(resizeRafId)
          resizeRafId = requestAnimationFrame(() => {
            resizeRafId = null
            if (mapRef.current === map) {
              map.invalidateSize({ animate: false })
            }
          })
        }
      })
      resizeObserver.observe(el)
    }

    return () => {
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId)
      resizeObserver?.disconnect()
      unregisterExportMap(widget.id)
      setLocalMap(null)
      mapRef.current = null
      tileLayerRef.current = null
      dataLayerRef.current = null
      choroSigRef.current = ''
      overlayGroupRef.current = null
      borderGroupRef.current = null
      lastFittedScopeRef.current = null
      try { map.remove() } catch { /* ignore */ }
    }
  }, [widget.id])

  // Sync container size changes
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const timer = setTimeout(() => {
      map.invalidateSize({ animate: false })
    }, 150)
    return () => clearTimeout(timer)
  }, [widget.w, widget.h, widget.x, widget.y, aspectRatio])

  // Sync base tile layer style without unnecessary teardown on opacity toggle
  useEffect(() => {
    const map = mapRef.current
    if (!map || !localMap) return
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current)
      tileLayerRef.current = null
    }
    tileLayerRef.current = createBaseTileLayer(
      baseMapStyle,
      PANES.BASE.name,
      effectiveShowBaseMapRef.current ? 1 : 0
    ).addTo(map)
  }, [localMap, baseMapStyle])

  useEffect(() => {
    const layer = tileLayerRef.current
    if (!layer) return
    layer.setOpacity(effectiveShowBaseMap ? 1 : 0)
  }, [localMap, baseMapStyle, effectiveShowBaseMap])

  // Manage export-transparent-bg imperatively so React never overwrites Leaflet's .leaflet-container class
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    if (localMap && !el.classList.contains('leaflet-container')) {
      el.classList.add('leaflet-container')
    }
    el.classList.toggle('export-transparent-bg', isTransparentPreview)
    return () => {
      el.classList.remove('export-transparent-bg')
    }
  }, [isTransparentPreview, localMap])

  // Auto-fit on mount (only after localMap exists!) or when this widget's effective scope changes
  useEffect(() => {
    const map = mapRef.current
    if (!map || !localMap) return
    if (lastFittedScopeRef.current === effectiveScopeKey) return
    let cancelled = false
    const isInitial = lastFittedScopeRef.current === null
    const timer = setTimeout(() => {
      if (cancelled || mapRef.current !== map) return
      lastFittedScopeRef.current = effectiveScopeKey
      map.invalidateSize({ animate: false })
      fitLeafletMapToScope(
        map,
        effectiveScope,
        { padding: [20, 20], duration: isInitial ? 0 : 0.4 },
        () => cancelled || mapRef.current !== map
      )
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [localMap, effectiveScope, effectiveScopeKey])

  const hasNumericPointVal = useMemo(
    () => geoMode === 'coordinate' && hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode }),
    [geoMode, rawRows, dataKeys, periods, ingestionMode]
  )
  const pointCatEntries = useMemo(
    () => (geoMode === 'coordinate' ? getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles) : []),
    [geoMode, rawRows, dataKeys, pointCategoryStyles]
  )
  const pointCatMap = useMemo(
    () => new globalThis.Map(pointCatEntries.map(e => [e.label, e])),
    [pointCatEntries]
  )

  // Sync borders independently from timeline ticks
  useEffect(() => {
    const map = mapRef.current
    if (!map || !localMap) return
    if (borderGroupRef.current) {
      map.removeLayer(borderGroupRef.current)
      borderGroupRef.current = null
    }
    if (!showBorders) return

    const filters = getScopeFilters(effectiveScope)
    const borderGroup = L.layerGroup([], { pane: PANES.BORDER.name })
    const isWhiteBg =
      (showBoundaries && showZeroAreas) ||
      (effectiveShowBaseMap && baseMapStyle === 'street') ||
      (!isTransparentPreview && !effectiveShowBaseMap && canvasTheme === 'light')

    const addBorderLevel = (lvl: 'province' | 'district' | 'subdistrict', color: string, weight: number, opacity: number) => {
      const lvlFeatures = registry.getFeatures(lvl)
      if (lvlFeatures.length === 0) return
      const layer = L.geoJSON(lvlFeatures as any, {
        pane: PANES.BORDER.name,
        interactive: false,
        style: (feature) => {
          const f = feature as GeoFeature
          const { pCode, aCode, tCode } = getLocKeys(f.properties, lvl)
          let visible = true
          if (filters.rules) {
            if (lvl === 'province') visible = !filters.scopePCodes || filters.scopePCodes.has(pCode)
            else if (lvl === 'district') visible = filters.rules.some(r => (r.pCodes === null || r.pCodes.has(pCode)) && (!r.aCode || r.aCode === aCode))
            else visible = isInScope(pCode, aCode, filters, tCode)
          }
          return visible
            ? { fill: false, color, weight, opacity, interactive: false }
            : { fill: false, color, weight, opacity: 0, interactive: false }
        },
      })
      borderGroup.addLayer(layer)
    }

    getBorderLevelStyles(adminLevel, isWhiteBg).forEach(spec => {
      addBorderLevel(spec.level, spec.color, spec.weight, spec.opacity)
    })
    borderGroup.addTo(map)
    borderGroupRef.current = borderGroup
  }, [
    localMap,
    geoTick,
    adminLevel,
    effectiveScope,
    effectiveShowBaseMap,
    baseMapStyle,
    showBoundaries,
    showZeroAreas,
    showBorders,
    canvasTheme,
    isTransparentPreview,
    mapVersion,
  ])

  // Sync data layers (choropleth in-place + bubbles / coordinate points)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !localMap) return

    if (overlayGroupRef.current) {
      map.removeLayer(overlayGroupRef.current)
      overlayGroupRef.current = null
    }

    const cPane = map.getPane(PANES.CHOROPLETH.name)
    const bPane = map.getPane(PANES.BUBBLE.name)
    if (cPane && bPane) {
      if (geoMode === 'admin' && displayMode === 'choropleth') {
        cPane.style.zIndex = '450'
        bPane.style.zIndex = '400'
      } else {
        cPane.style.zIndex = '400'
        bPane.style.zIndex = '450'
      }
    }

    const filters = getScopeFilters(effectiveScope)
    const period = periods[currentStep]
    let dictToUse = dictionary
    let keyToUse = period?.key ?? ''

    if (periods.length > 0 && dictionary) {
      if (selectedPeriods.size > 1) {
        dictToUse = buildSelectionSlice(dictionary, periods, selectedPeriods)
        keyToUse = '__selection__'
      } else if (isCumulative && period) {
        const rawStartIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
        const clampedStart = rawStartIdx >= 0 && rawStartIdx <= currentStep ? rawStartIdx : 0
        dictToUse = buildCumulativeSlice(dictionary, periods, currentStep, clampedStart)
        keyToUse = '__cumulative__'
      }
    }

    const features = registry.getFeatures(adminLevel)
    const wantsChoro = showBoundaries && features.length > 0
    const nextChoroSig = wantsChoro ? `${adminLevel}|${geoMode}|${displayMode}|${geoTick}|${effectiveScopeKey}` : ''
    const canReuseChoro =
      wantsChoro &&
      dataLayerRef.current !== null &&
      choroSigRef.current === nextChoroSig

    if (!canReuseChoro && dataLayerRef.current) {
      map.removeLayer(dataLayerRef.current)
      dataLayerRef.current = null
      choroSigRef.current = ''
    }

    // 1. Admin polygons (choropleth or scoped base silhouettes)
    if (wantsChoro) {
      const isAdminChoro = geoMode === 'admin' && displayMode === 'choropleth' && periods.length > 0 && !!keyToUse
      const hideChoroValue = colorMode === 'custom' && !dataKeys.value && !!dataKeys.color
      let activeBreaks = effectiveBreaks
      if (isAdminChoro && activeBreaks.length === 0) {
        const vals: number[] = []
        features.forEach(f => {
          const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
          if (!isInScope(pCode, aCode, filters, tCode)) return
          const v = getDictValue(dictToUse, keyToUse, p, a, t, adminLevel, pCode, aCode, tCode)
          if (v > 0) vals.push(v)
        })
        if (vals.length > 0) activeBreaks = calcBreaks(vals, numClasses)
      }

      const computeStyleAndData = (f: GeoFeature) => {
        const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
        const inScp = isInScope(pCode, aCode, filters, tCode)
        if (!inScp) {
          return {
            inScp: false, p, a, t, val: 0,
            styleKey: 'out',
            style: { fillColor: 'transparent', fillOpacity: 0, color: 'transparent', weight: 0, opacity: 0 },
          }
        }
        if (!isAdminChoro) {
          return {
            inScp: true, p, a, t, val: 0,
            styleKey: `base|${showZeroAreas ? 1 : 0}`,
            style: showZeroAreas
              ? { fillColor: '#f8fafc', fillOpacity: 1, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
              : { fillColor: 'transparent', fillOpacity: 0, color: '#94a3b8', weight: 0.5, opacity: 0.8 },
          }
        }
        const val = getDictValue(dictToUse, keyToUse, p, a, t, adminLevel, pCode, aCode, tCode)
        const directColor = colorMode === 'custom'
          ? getDictColor(dictToUse, keyToUse, p, a, t, adminLevel, pCode, aCode, tCode)
          : null
        const hasData = val > 0 || !!directColor
        if (!hasData) {
          return {
            inScp: true, p, a, t, val,
            styleKey: `zero|${showZeroAreas ? 1 : 0}`,
            style: showZeroAreas
              ? { fillColor: '#f8fafc', fillOpacity: 1, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
              : { fillColor: 'transparent', fillOpacity: 0, color: '#94a3b8', weight: 0.5, opacity: 0.8 },
          }
        }
        const fill = directColor || (activeBreaks.length > 0 ? getColor(val, activeBreaks, palette, customColors) : '#f8fafc')
        return {
          inScp: true, p, a, t, val,
          styleKey: `fill|${fill}`,
          style: { fillColor: fill, fillOpacity: 1, color: '#94a3b8', weight: 0.5, opacity: 0.8 },
        }
      }

      if (canReuseChoro && dataLayerRef.current) {
        dataLayerRef.current.eachLayer((rawLayer: any) => {
          const f = rawLayer?.feature as GeoFeature | undefined
          if (!f) return
          const res = computeStyleAndData(f)
          if (rawLayer._lastWidgetStyleKey !== res.styleKey) {
            rawLayer._lastWidgetStyleKey = res.styleKey
            rawLayer.setStyle(res.style)
          }
          if (isAdminChoro && res.inScp) {
            const tipKey = `${res.val}|${language}|${hideChoroValue ? 1 : 0}`
            if (rawLayer._lastWidgetTipKey !== tipKey) {
              rawLayer._lastWidgetTipKey = tipKey
              const html = makeTooltip(res.p, res.a, res.t, res.val, adminLevel, hideChoroValue)
              if (rawLayer.getTooltip()) {
                rawLayer.setTooltipContent(html)
              } else {
                rawLayer.bindTooltip(html, { sticky: true, className: 'spatio-tooltip', opacity: 1 })
              }
            }
          } else if (rawLayer.getTooltip()) {
            rawLayer._lastWidgetTipKey = ''
            rawLayer.unbindTooltip()
          }
        })
      } else {
        dataLayerRef.current = L.geoJSON(features as any, {
          pane: PANES.CHOROPLETH.name,
          style: (feature) => computeStyleAndData(feature as GeoFeature).style,
          onEachFeature: (feature, layer: any) => {
            if (!isAdminChoro) return
            const res = computeStyleAndData(feature as GeoFeature)
            if (!res.inScp) return
            layer._lastWidgetStyleKey = res.styleKey
            layer._lastWidgetTipKey = `${res.val}|${language}|${hideChoroValue ? 1 : 0}`
            layer.bindTooltip(makeTooltip(res.p, res.a, res.t, res.val, adminLevel, hideChoroValue), {
              sticky: true,
              className: 'spatio-tooltip',
              opacity: 1,
            })
          },
        }).addTo(map)
        choroSigRef.current = nextChoroSig
      }
    }

    // 2. Bubbles or Coordinate points
    if (geoMode === 'coordinate') {
      const sliceData = getActiveCoordinatesSlice(undefined, effectiveScope)
      if (sliceData.length > 0) {
        const group = L.layerGroup([], { pane: PANES.BUBBLE.name })
        const hasNumericVal = hasNumericPointVal
        const breaks = effectiveBreaks.length > 0 ? effectiveBreaks : [1, 5, 10, 50, 100]
        const catMap = pointCatMap
        const isTh = language === 'th'

        const resolveShape = (pt: PointRecord): PointShape => {
          if (pt.category && (pointCategoryVisual === 'shape' || pointCategoryVisual === 'both')) {
            return catMap.get(pt.category)?.shape ?? 'circle'
          }
          return 'circle'
        }
        const resolveColor = (pt: PointRecord, fallback: string) =>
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
        const buildTip = (pt: PointRecord) => {
          const title = escapeHtml(pt.label ?? (isTh ? 'จุดพิกัด' : 'Point'))
          const catHtml = pt.category
            ? `<div>${escapeHtml(dataKeys.color || (isTh ? 'หมวดหมู่' : 'Category'))}: <span class="text-emerald-600 dark:text-emerald-400 font-bold">${escapeHtml(pt.category)}</span></div>`
            : ''
          const valLabel = escapeHtml(dataKeys.value || (isTh ? 'ค่าตัวเลข:' : 'Value:'))
          const valHtml = hasNumericVal
            ? `<div>${valLabel} <span class="text-blue-600 dark:text-blue-400 font-bold">${pt.value.toLocaleString()}</span></div>`
            : ''
          return `<div class="p-1 text-spatio-text text-xs font-semibold"><div class="font-bold border-b border-spatio-border pb-1 mb-1">${title}</div>${catHtml}${valHtml}</div>`
        }

        if (pointStyle === 'heatmap') {
          const { canvasWidgets: cWidgets, widgetConfigs: wConfigs } = useAppStore.getState()
          const kdeScaleScope =
            colorScaleMode === 'shared-canvas'
              ? getExportUnionScope(cWidgets, wConfigs, scope)
              : effectiveScope
          mountKdeLayerOnGroup(group, sliceData, {
            paneName: PANES.BUBBLE.name,
            scope: effectiveScope,
            scaleScope: kdeScaleScope,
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
            kdeShowPoints,
            kdePointColor,
            pointSize,
            buildTooltip: buildTip,
          })
        } else {
          const markers: L.Layer[] = []
          sliceData.forEach(pt => {
            if (hasNumericVal && pt.value <= 0 && !pt.color) return
            const fillColor = resolveColor(pt, basePointColor)
            const shape = resolveShape(pt)
            const radius = pointStyle === 'proportional' && hasNumericVal
              ? Math.min(65, Math.max(Math.max(4, pointSize - 1), Math.max(4, pointSize - 1) + Math.sqrt(Math.max(0, pt.value)) * 2.5))
              : pointSize
            const marker = createPointMarker([pt.lat, pt.lng], {
              pane: PANES.BUBBLE.name,
              shape,
              radius,
              fillColor,
              fillOpacity: pointStyle === 'proportional' ? 0.7 : 0.85,
              color: '#ffffff',
              weight: 1.5,
              opacity: 1,
            })
            marker.bindTooltip(buildTip(pt), { direction: 'top', className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2' })
            if (pointRadiusBuffer > 0) {
              group.addLayer(L.circle([pt.lat, pt.lng], {
                pane: PANES.BUBBLE.name,
                radius: pointRadiusBuffer,
                fillColor,
                fillOpacity: 0.15,
                color: fillColor,
                weight: 1,
                opacity: 0.4,
                dashArray: '4, 4',
                interactive: false,
              }))
            }
            markers.push(marker)
          })
          markers.forEach(m => group.addLayer(m))
        }

        group.addTo(map)
        overlayGroupRef.current = group
      }
    } else if (showBoundaries && displayMode === 'bubble' && periods.length > 0 && keyToUse && features.length > 0) {
      let maxVal = effectiveBreaks.length > 0 ? effectiveBreaks[effectiveBreaks.length - 1] : 0
      if (!maxVal) {
        features.forEach(f => {
          const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
          if (!isInScope(pCode, aCode, filters, tCode)) return
          const v = getDictValue(dictToUse, keyToUse, p, a, t, adminLevel, pCode, aCode, tCode)
          if (v > maxVal) maxVal = v
        })
      }
      if (!maxVal) maxVal = 1

      const activeBreaks = effectiveBreaks.length > 0 ? effectiveBreaks : (() => {
        const vals: number[] = []
        features.forEach(f => {
          const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
          if (!isInScope(pCode, aCode, filters, tCode)) return
          const v = getDictValue(dictToUse, keyToUse, p, a, t, adminLevel, pCode, aCode, tCode)
          if (v > 0) vals.push(v)
        })
        return vals.length > 0 ? calcBreaks(vals, numClasses) : []
      })()

      const group = L.layerGroup([], { pane: PANES.BUBBLE.name })
      features.forEach(f => {
        const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
        if (!isInScope(pCode, aCode, filters, tCode)) return
        const val = getDictValue(dictToUse, keyToUse, p, a, t, adminLevel, pCode, aCode, tCode)
        if (!val || val <= 0) return
        const centroid = getCentroid(f)
        if (!centroid) return
        const radius = Math.min(60, Math.max(3, Math.sqrt(val / maxVal) * 20 * bubbleScale))
        const fillColor = activeBreaks.length > 0 ? getColor(val, activeBreaks, palette, customColors) : '#4f46e5'
        const circle = L.circleMarker(centroid, {
          pane: PANES.BUBBLE.name,
          radius,
          fillColor,
          color: '#ffffff',
          weight: 1.5,
          opacity: 0.9,
          fillOpacity: 0.7,
        })
        circle.bindTooltip(makeTooltip(p, a, t, val, adminLevel), { sticky: true, className: 'spatio-tooltip', opacity: 1 })
        group.addLayer(circle)
      })
      group.addTo(map)
      overlayGroupRef.current = group
    }
  }, [
    localMap,
    geoTick,
    adminLevel,
    displayMode,
    effectiveScope,
    effectiveScopeKey,
    dictionary,
    periods,
    currentStep,
    isCumulative,
    timelineStartKey,
    selectedPeriods,
    numClasses,
    palette,
    customColors,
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
    pointSize,
    pointRadiusBuffer,
    bubbleScale,
    effectiveBreaks,
    exportScaleSig,
    showBoundaries,
    showZeroAreas,
    hasNumericPointVal,
    pointCatMap,
    rawRows,
    groupingMode,
    ingestionMode,
    timelineEndKey,
    dataKeys,
    dataKeys.color,
    dataKeys.value,
    colorScaleMode,
    scope,
    language,
    mapVersion,
  ])

  const shadowValue = (() => {
    switch (mapConfig?.boxShadow) {
      case 'sm': return '0 1px 2px 0 rgba(0,0,0,0.15)'
      case 'md': return '0 4px 6px -1px rgba(0,0,0,0.2), 0 2px 4px -2px rgba(0,0,0,0.15)'
      case 'lg': return '0 10px 15px -3px rgba(0,0,0,0.25), 0 4px 6px -4px rgba(0,0,0,0.2)'
      case 'xl': return '0 20px 25px -5px rgba(0,0,0,0.3), 0 8px 10px -6px rgba(0,0,0,0.25)'
      default: return 'none'
    }
  })()

  const mapStyle: React.CSSProperties = {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
    zIndex: 0,
    backgroundColor: mapConfig?.bgColor && mapConfig?.bgOpacity !== undefined
      ? hexToRgba(mapConfig.bgColor, mapConfig.bgOpacity)
      : 'transparent',
    borderWidth: `${mapConfig?.borderWidth ?? 0}px`,
    borderColor: mapConfig?.borderColor || '#334155',
    borderStyle: (mapConfig?.borderWidth ?? 0) > 0 ? 'solid' : 'none',
    borderRadius: `${mapConfig?.borderRadius ?? 12}px`,
    boxShadow: shadowValue,
    overflow: 'hidden',
    pointerEvents: (mapConfig?.isLocked ?? true) ? 'auto' : 'none',
  }

  return (
    <div
      id={`spatio-map-export-wrapper-${widget.id}`}
      className={clsx(
        isTransparentPreview && 'export-transparent-bg',
        !effectiveShowBaseMap && 'export-hide-base-pane'
      )}
      style={{
        position: 'absolute',
        left: `${widget.x}%`,
        top: `${widget.y}%`,
        width: `${widget.w}%`,
        height: `${widget.h}%`,
        zIndex: widget.zIndex,
        pointerEvents: 'none',
      }}
    >
      <div
        ref={containerRef}
        id={`spatio-map-${widget.id}`}
        style={mapStyle}
      />
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: '100%',
          height: '100%',
          zIndex: 10,
          pointerEvents: 'none',
        }}
      >
        <MapCallouts
          isExportMode={true}
          mapInstance={localMap}
          widgetId={widget.id}
          scopeOverride={effectiveScope}
        />
      </div>
    </div>
  )
})
