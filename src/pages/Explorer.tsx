/**
 * Explorer.tsx — Main Map Explorer Page
 * รวม: Map + File Upload + Timeline Slider + Controls
 * @updated: force-refresh TS language server cache
 */
import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense, memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../store/useAppStore'
import { useTranslation } from '../hooks/useTranslation'
import { initMap, destroyMap, loadGeoDataFromJSON, ensureGeoLevelLoaded, getMap, setPanePriority, switchBaseMap, updateBaseMapVisibility, fitToScopeObject } from '../map/mapController'
import { getScopeFilters } from '../map/layerUtils'
import { getActiveScopeItems } from '../utils/scopeHelpers'
import { getExportUnionScope, resolveExportMapBreaks } from '../utils/exportScaleEngine'
import { mountChoropleth, updateChoropleth, clearChoroplethColors, maskChoropleth, destroyChoropleth, forceRedrawChoropleth } from '../map/choroplethLayer'
import { mountBubbles, destroyBubbles } from '../map/bubbleLayer'
import { mountBorders, applyBorderScope, destroyBorders } from '../map/borderLayer'
import { mountPointLayer, destroyPointLayer } from '../map/pointLayer'
import { ScopeFilter } from '../components/ScopeFilter'
import { MapInfoPanel } from '../components/MapInfoPanel'
import { buildDictionary, buildCumulativeSlice, buildStaticDictionary, STATIC_KEY, clearCumulativeCache, buildSelectionSlice } from '../data/aggregator'
import { isExplicitCssColor } from '../map/pointShapes'
import { getWeekRange } from '../data/dateParser'
import { EpiChart } from '../components/EpiChart'
import { DATE_MODE_CONFIG } from '../utils/dateGrouping'
import {
  Upload, Play, Pause, ChevronLeft, ChevronRight,
  SkipBack, SkipForward, Settings2, Plus, Minus,
  Eye, EyeOff, RotateCcw, Moon, Map, Satellite, Paintbrush
} from 'lucide-react'
import { clsx } from 'clsx'
import { CanvasBoard } from '../components/canvas/CanvasBoard'

const MappingModal = lazy(() => import('../components/MappingModal').then(m => ({ default: m.MappingModal })))
const MapComparisonModal = lazy(() => import('../components/MapComparisonModal').then(m => ({ default: m.MapComparisonModal })))

// ──────────────────────────────────────────
// Types & Labels
// ──────────────────────────────────────────
import type { AdminLevel, DataKeys, IngestionMode, MapWidgetConfig } from '../store/useAppStore'

function computeAvailableLevels(keys: DataKeys, geoMode?: 'admin' | 'coordinate'): Set<AdminLevel> {
  const levels = new Set<AdminLevel>()
  // ในโหมดพิกัดจริง หรือเมื่อระบุพิกัด Lat/Lng: สามารถวิเคราะห์ขอบเขตพื้นที่ครบทั้ง 3 ระดับเสมอ
  if (geoMode === 'coordinate' || (keys.lat && keys.lng)) {
    levels.add('province')
    levels.add('district')
    levels.add('subdistrict')
    return levels
  }
  const hasSub = !!keys.subdistrict; const hasDist = !!keys.district; const hasProv = !!keys.province
  if (hasProv || hasDist || hasSub) levels.add('province')
  if (hasDist || hasSub) levels.add('district')
  if (hasSub) levels.add('subdistrict')
  return levels
}

// ──────────────────────────────────────────
// Worker Singleton
// ──────────────────────────────────────────
let _worker: Worker | null = null
function getWorker(): Worker {
  if (!_worker) {
    _worker = new Worker(new URL('../workers/ingestWorker.ts', import.meta.url), { type: 'module' })
  }
  return _worker
}

const ZoomControls = memo(function ZoomControls({
  mapReady,
  mapVersion,
  isZenMode,
  isExportMode,
  bottomPx,
}: {
  mapReady: boolean
  mapVersion: number
  isZenMode: boolean
  isExportMode: boolean
  bottomPx: number
}) {
  const { t } = useTranslation()
  const [zoomVal, setZoomVal] = useState(6)

  useEffect(() => {
    if (!mapReady) return
    const map = getMap()
    if (!map) return
    setZoomVal(map.getZoom())
    const handleZoom = () => setZoomVal(map.getZoom())
    map.on('zoomend', handleZoom)
    return () => {
      map.off('zoomend', handleZoom)
    }
  }, [mapReady, mapVersion])

  return (
    <div
      style={{ bottom: `${bottomPx}px` }}
      className={clsx(
        "absolute top-4 right-0 z-[1000] flex flex-col items-center rounded-l-xl overflow-hidden shadow-lg border border-r-0 border-spatio-border/35 spatio-glass py-3 transition-all duration-300 ease-out origin-top-right",
        (isZenMode || isExportMode) ? "opacity-0 translate-x-12 scale-95 pointer-events-none" : "opacity-100 translate-x-0 scale-100"
      )}
    >
      <button
        onClick={() => fitToScopeObject(useAppStore.getState().scope)}
        className="w-9 h-8 flex items-center justify-center text-spatio-text hover:bg-black/5 dark:hover:bg-white/10 border-b border-spatio-border/20 transition-colors shrink-0 cursor-pointer"
        title={t('exp_zoom_reset')}
      >
        <RotateCcw size={13} />
      </button>

      <button
        onClick={() => {
          const map = getMap()
          if (map) {
            const newZoom = Math.min(map.getMaxZoom(), map.getZoom() + 0.2)
            map.setZoom(newZoom, { animate: true })
          }
        }}
        className="w-9 h-8 flex items-center justify-center text-spatio-text hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
        title={t('exp_zoom_in')}
      >
        <Plus size={15} />
      </button>

      <div className="flex-1 w-full flex items-center justify-center px-2 py-3 border-t border-b border-spatio-border/20 min-h-[80px]">
        <input
          type="range"
          min={1}
          max={20}
          step={0.1}
          value={zoomVal}
          onChange={(e) => {
            const val = Number(e.target.value)
            setZoomVal(val)
            getMap()?.setZoom(val)
          }}
          style={{
            writingMode: 'vertical-lr',
            direction: 'rtl',
            height: '100%',
            width: '12px',
          }}
          className="accent-slate-500 dark:accent-slate-400 cursor-pointer h-full"
        />
      </div>

      <button
        onClick={() => {
          const map = getMap()
          if (map) {
            const newZoom = Math.max(map.getMinZoom(), map.getZoom() - 0.2)
            map.setZoom(newZoom, { animate: true })
          }
        }}
        className="w-9 h-8 flex items-center justify-center text-spatio-text hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
        title={t('exp_zoom_out')}
      >
        <Minus size={15} />
      </button>
    </div>
  )
})

// ──────────────────────────────────────────
// Explorer Component
// ──────────────────────────────────────────
export function Explorer({ isExportMode = false }: { isExportMode?: boolean }) {
  const { t, language } = useTranslation()
  const mapRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const [geoLoaded, setGeoLoaded] = useState(false)
  const [showChart, setShowChart] = useState(false)
  const playTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const isDragging = useRef(false)
  const [layoutTrigger, setLayoutTrigger] = useState(0)
  const lastLayoutTriggerRef = useRef(0)
  const [geoTick, setGeoTick] = useState(0)
  const dictBuildSeqRef = useRef(0)

  const {
    rawRows, dataKeys, ingestionMode, dictionary, periods, currentStep, isPlaying, groupingMode, adminLevel,
    scope, palette, customColors, isLoading, loadingMsg, displayMode, isCumulative,
    globalBreaks, selectedPeriods, clearPeriodSelection,
    setRawRows, setDataKeys, setDictionary, setPeriods,
    setCurrentStep, setIsPlaying, nextStep, setDisplayMode, setIsCumulative,
    setLoading, notify, mapReady, mapVersion, setAdminLevel, isMappingOpen, setIsMappingOpen, setMapReady,
    setGroupingMode, colorMode, setColorMode, setMappingModalTab, setPendingImport,
    geoMode, setGeoMode, pointStyle, setPointStyle,
    pointColor, pointColorStrategy, kdeKernel, kdeBandwidthMode, kdeBandwidthKm,
    kdeScaleMode, kdeWeighted, kdeClipToScope, kdeOpacity, kdeShowPoints, kdePointColor,
    pointCategoryVisual, pointCategoryStyles, pointSize,
    baseMapStyle, setBaseMapStyle,
    bubbleScale, pointRadiusBuffer,
    showBoundaries, showBaseMap, setShowBaseMap, showBorders,
    showZeroAreas, setShowZeroAreas, isZenMode, includeEpiCurve,
    mapWidgetId,
    primaryMapCustomScope,
    primaryMapShowBaseMap,
    transparentBg,
    canvasTheme,
    colorScaleMode,
    exportScaleSig,
    isBreaksCustomized,
    numClasses,
    scaleStatsToRange,
    timelineStartKey,
    timelineEndKey,
    setTimelineStartKey,
    setTimelineEndKey,
    isCompareModalOpen,
    openCompareModal,
    closeCompareModal,
  } = useAppStore(useShallow(s => {
    const primaryMap = s.canvasWidgets.find(w => w.type === 'map')
    const primaryCfg = primaryMap ? (s.widgetConfigs[primaryMap.id] as MapWidgetConfig | undefined) : undefined
    const scaleSig = isExportMode
      ? `${s.canvasSettings.colorScaleMode ?? 'shared-canvas'}|${s.canvasWidgets
          .filter(w => w.type === 'map')
          .map(w => {
            const cfg = s.widgetConfigs[w.id] as MapWidgetConfig | undefined
            return `${w.id}:${JSON.stringify(cfg?.customScope ?? null)}`
          })
          .join(';')}`
      : ''
    return {
      rawRows: s.rawRows,
      dataKeys: s.dataKeys,
      ingestionMode: s.ingestionMode,
      dictionary: s.dictionary,
      periods: s.periods,
      currentStep: s.currentStep,
      isPlaying: s.isPlaying,
      groupingMode: s.groupingMode,
      adminLevel: s.adminLevel,
      scope: s.scope,
      palette: s.palette,
      customColors: s.customColors,
      isLoading: s.isLoading,
      loadingMsg: s.loadingMsg,
      displayMode: s.displayMode,
      isCumulative: s.isCumulative,
      globalBreaks: s.globalBreaks,
      selectedPeriods: s.selectedPeriods,
      clearPeriodSelection: s.clearPeriodSelection,
      setRawRows: s.setRawRows,
      setDataKeys: s.setDataKeys,
      setDictionary: s.setDictionary,
      setPeriods: s.setPeriods,
      setCurrentStep: s.setCurrentStep,
      setIsPlaying: s.setIsPlaying,
      nextStep: s.nextStep,
      setDisplayMode: s.setDisplayMode,
      setIsCumulative: s.setIsCumulative,
      setLoading: s.setLoading,
      notify: s.notify,
      mapReady: s.mapReady,
      mapVersion: s.mapVersion,
      setAdminLevel: s.setAdminLevel,
      isMappingOpen: s.isMappingOpen,
      setIsMappingOpen: s.setIsMappingOpen,
      setMapReady: s.setMapReady,
      setGroupingMode: s.setGroupingMode,
      colorMode: s.colorMode,
      setColorMode: s.setColorMode,
      setMappingModalTab: s.setMappingModalTab,
      setPendingImport: s.setPendingImport,
      geoMode: s.geoMode,
      setGeoMode: s.setGeoMode,
      pointStyle: s.pointStyle,
      setPointStyle: s.setPointStyle,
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
      baseMapStyle: s.baseMapStyle,
      setBaseMapStyle: s.setBaseMapStyle,
      bubbleScale: s.bubbleScale,
      pointRadiusBuffer: s.pointRadiusBuffer,
      showBoundaries: s.showBoundaries,
      showBaseMap: s.showBaseMap,
      setShowBaseMap: s.setShowBaseMap,
      showBorders: s.showBorders,
      showZeroAreas: s.showZeroAreas,
      setShowZeroAreas: s.setShowZeroAreas,
      isZenMode: s.isZenMode,
      includeEpiCurve: s.includeEpiCurve,
      mapWidgetId: primaryMap?.id,
      primaryMapCustomScope: primaryCfg?.customScope ?? null,
      primaryMapShowBaseMap: primaryCfg?.showBaseMap,
      transparentBg: Boolean(s.canvasSettings.transparentBg),
      canvasTheme: s.canvasSettings.theme,
      colorScaleMode: s.canvasSettings.colorScaleMode ?? 'shared-canvas',
      exportScaleSig: scaleSig,
      isBreaksCustomized: s.isBreaksCustomized,
      numClasses: s.numClasses,
      scaleStatsToRange: s.scaleStatsToRange,
      timelineStartKey: s.timelineStartKey,
      timelineEndKey: s.timelineEndKey,
      setTimelineStartKey: s.setTimelineStartKey,
      setTimelineEndKey: s.setTimelineEndKey,
      isCompareModalOpen: s.isCompareModalOpen,
      openCompareModal: s.openCompareModal,
      closeCompareModal: s.closeCompareModal,
    }
  }))

  const effectiveScope = useMemo(
    () => (isExportMode && primaryMapCustomScope ? primaryMapCustomScope : scope),
    [isExportMode, primaryMapCustomScope, scope]
  )
  const effectiveShowBaseMap = isExportMode
    ? (!transparentBg && (primaryMapShowBaseMap ?? showBaseMap))
    : showBaseMap
  const effectiveBreaks = useMemo(() => {
    void exportScaleSig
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
      mapWidgetId,
      isExportMode
    )
  }, [
    isExportMode, mapWidgetId, colorScaleMode, exportScaleSig,
    globalBreaks, isBreaksCustomized, scope, dictionary, rawRows, periods,
    adminLevel, geoMode, isCumulative, selectedPeriods, timelineStartKey,
    timelineEndKey, numClasses, scaleStatsToRange, dataKeys, groupingMode,
  ])

  const startIdx = useMemo(() => {
    return timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
  }, [periods, timelineStartKey])

  const endIdx = useMemo(() => {
    return timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
  }, [periods, timelineEndKey])

  const clampedStart = startIdx === -1 ? 0 : startIdx
  const clampedEnd = endIdx === -1 ? periods.length - 1 : endIdx

  // ── 1. Init Map ──
  useEffect(() => {
    let cancelled = false
    const created = initMap('spatio-map', isExportMode)
    if (!created) return
    loadGeoDataFromJSON().then(() => {
      if (cancelled) return
      setMapReady(true); setGeoLoaded(true)
      mountBorders(useAppStore.getState().adminLevel)
    }).catch(err => console.error('[Explorer] GeoData load error:', err))
    return () => {
      cancelled = true
      destroyPointLayer()
      destroyBubbles()
      destroyChoropleth()
      destroyBorders()
      destroyMap()
    }
  }, [setMapReady, isExportMode, mapWidgetId])

  // ── 1.25 Lazy-load District / Subdistrict GeoJSON on demand ──
  useEffect(() => {
    if (!geoLoaded) return
    let cancelled = false
    const tasks: Promise<void>[] = []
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
    if (tasks.length === 0) return
    Promise.all(tasks).then(() => {
      if (!cancelled) setGeoTick(t => t + 1)
    }).catch(err => console.warn('[Explorer] GeoJSON lazy-load error:', err))
    return () => { cancelled = true }
  }, [geoLoaded, adminLevel, geoMode, effectiveScope])

  // ── 1.5 Base Map Sync Effect ──
  useEffect(() => {
    if (mapReady) {
      switchBaseMap(baseMapStyle)
    }
  }, [mapReady, baseMapStyle, mapVersion])

  // ── 1.6 Base Map Visibility Effect ──
  useEffect(() => {
    if (mapReady) {
      updateBaseMapVisibility(effectiveShowBaseMap)
    }
  }, [mapReady, effectiveShowBaseMap, mapVersion])

  // ── 1.65 Auto-fit Map to Scope on Change ──
  useEffect(() => {
    if (mapReady) {
      fitToScopeObject(effectiveScope)
    }
  }, [mapReady, effectiveScope, mapVersion])

  // ── 1.7 Refresh map size on layout change & container resizing (EpiChart toggle, Export Mode) ──
  useEffect(() => {
    if (mapReady) {
      const map = getMap()
      if (!map) return

      // Run invalidateSize at intervals to capture layout transitions
      const timeouts = [50, 250, 600].map(delay =>
        setTimeout(() => {
          map.invalidateSize()
          if (delay === 250) {
            setLayoutTrigger(prev => prev + 1)
            if (isExportMode) {
              const curState = useAppStore.getState()
              const primaryId = curState.canvasWidgets.find(w => w.type === 'map')?.id
              const custom = primaryId ? (curState.widgetConfigs[primaryId] as MapWidgetConfig | undefined)?.customScope : undefined
              fitToScopeObject(custom ?? curState.scope)
            }
          }
        }, delay)
      )

      return () => timeouts.forEach(clearTimeout)
    }
  }, [mapReady, isExportMode, includeEpiCurve, mapVersion])  // ── 1.8 Dedicated Border & Scope Mask Effect (decoupled from timeline playback) ──
  useEffect(() => {
    if (!mapReady || !geoLoaded) return

    if (showBorders) {
      mountBorders(adminLevel)
      applyBorderScope(getScopeFilters(effectiveScope), adminLevel, effectiveShowBaseMap)
    } else {
      destroyBorders()
    }
  }, [mapReady, geoLoaded, geoTick, showBorders, adminLevel, effectiveScope, baseMapStyle, effectiveShowBaseMap, showBoundaries, showZeroAreas, canvasTheme, transparentBg, mapVersion])

  // ── 2. Unified Map Data Update (The Source of Truth) ──
  useEffect(() => {
    if (!mapReady || !geoLoaded) return

    const forceBypass = layoutTrigger !== lastLayoutTriggerRef.current
    lastLayoutTriggerRef.current = layoutTrigger

    // จัดการการเปิด-ปิดพิกัดเคสผู้ป่วยจริง (Point Layer / Coordinate Mode)
    if (geoMode === 'coordinate') {
      setPanePriority('bubble')
      destroyBubbles()
      if (showBoundaries) {
        mountChoropleth(adminLevel)
        maskChoropleth(effectiveScope, adminLevel)
      } else {
        destroyChoropleth()
      }
      let primaryKdeScaleScope = effectiveScope
      if (isExportMode && colorScaleMode === 'shared-canvas') {
        const { canvasWidgets: cw, widgetConfigs: wc } = useAppStore.getState()
        primaryKdeScaleScope = getExportUnionScope(cw, wc, scope)
      }
      mountPointLayer(effectiveScope, effectiveBreaks, primaryKdeScaleScope)
    } else {
      destroyPointLayer()

      // จัดการการเปิด-ปิดสีระบายพื้นหลัง/แคนวาสแผนที่ (Choropleth Fill Background)
      if (showBoundaries) {
        mountChoropleth(adminLevel)

        if (periods.length > 0 && dictionary) {
          const period = periods[currentStep]
          if (!period) return

          let dictToUse = dictionary
          let keyToUse = period.key

          if (selectedPeriods.size > 1) {
            dictToUse = buildSelectionSlice(dictionary, periods, selectedPeriods)
            keyToUse = '__selection__'
          } else if (isCumulative) {
            const rawStartIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
            const clampedStart = rawStartIdx >= 0 && rawStartIdx <= currentStep ? rawStartIdx : 0
            dictToUse = buildCumulativeSlice(dictionary, periods, currentStep, clampedStart)
            keyToUse = '__cumulative__'
          }

          if (displayMode === 'choropleth') {
            setPanePriority('choropleth')
            destroyBubbles()
            if (forceBypass) {
              forceRedrawChoropleth()
            }
            updateChoropleth(dictToUse, keyToUse, adminLevel, palette, effectiveScope, false, effectiveBreaks)
          } else {
            setPanePriority('bubble')
            clearChoroplethColors(effectiveScope, adminLevel)
            mountBubbles(dictToUse, keyToUse, adminLevel, palette, effectiveScope, effectiveBreaks, customColors, bubbleScale)
          }
        } else {
          maskChoropleth(effectiveScope, adminLevel)
        }
      } else {
        destroyChoropleth()
        destroyBubbles()
      }
    }
  }, [mapReady, geoLoaded, geoTick, adminLevel, displayMode, scope, effectiveScope, dictionary, periods, currentStep, isCumulative, timelineStartKey, timelineEndKey, globalBreaks, effectiveBreaks, palette, customColors, selectedPeriods, colorMode, geoMode, pointStyle, pointColor, pointColorStrategy, kdeKernel, kdeBandwidthMode, kdeBandwidthKm, kdeScaleMode, kdeWeighted, kdeClipToScope, kdeOpacity, kdeShowPoints, kdePointColor, pointCategoryVisual, pointCategoryStyles, pointSize, baseMapStyle, showBoundaries, showZeroAreas, layoutTrigger, mapVersion, bubbleScale, pointRadiusBuffer, isExportMode, colorScaleMode, exportScaleSig])
  // ── 2.5 Auto-sync Single Period Selection to Map Timeline ──
  useEffect(() => {
    if (selectedPeriods.size === 1) {
      const key = Array.from(selectedPeriods)[0]
      const idx = periods.findIndex(p => p.key === key)
      if (idx !== -1 && idx !== useAppStore.getState().currentStep) {
        setIsPlaying(false)
        setCurrentStep(idx)
      }
    }
  }, [selectedPeriods, periods, setCurrentStep, setIsPlaying])

  // ── 2.6 Guard: Force Choropleth view when Custom Color mode is selected ──
  useEffect(() => {
    if (colorMode === 'custom' && displayMode === 'bubble') {
      setDisplayMode('choropleth')
    }
  }, [colorMode, displayMode, setDisplayMode])

  // ── Auto-play ──
  useEffect(() => {
    if (isPlaying && !isExportMode && periods.length > 1) {
      playTimerRef.current = setInterval(() => nextStep(), 800)
    } else if (playTimerRef.current) {
      clearInterval(playTimerRef.current)
      playTimerRef.current = null
    }
    return () => {
      if (playTimerRef.current) {
        clearInterval(playTimerRef.current)
        playTimerRef.current = null
      }
    }
  }, [isPlaying, isExportMode, periods.length, nextStep])

  // ── File Upload ──
  const handleFile = useCallback((file: File) => {
    if (!file.name.match(/\.(xlsx|xls|csv|ods)$/i)) { notify('error', t('exp_file_type_err')); return }
    const seq = ++dictBuildSeqRef.current
    setLoading(true, t('exp_reading_file', { name: file.name }))
    const reader = new FileReader()
    reader.onerror = () => {
      if (!mountedRef.current || seq !== dictBuildSeqRef.current) return
      setLoading(false)
      notify('error', t('exp_load_failed', { msg: reader.error?.message || 'File read error' }))
    }
    reader.onabort = () => {
      if (!mountedRef.current || seq !== dictBuildSeqRef.current) return
      setLoading(false)
    }
    reader.onload = async (e) => {
      if (!mountedRef.current || seq !== dictBuildSeqRef.current) return
      const buf = e.target?.result as ArrayBuffer
      const worker = getWorker()
      worker.onerror = (err) => {
        if (!mountedRef.current || seq !== dictBuildSeqRef.current) return
        setLoading(false)
        notify('error', t('exp_load_failed', { msg: err.message || 'Worker error' }))
      }
      worker.onmessage = async (msg) => {
        if (!mountedRef.current || seq !== dictBuildSeqRef.current) return
        const { type, rows, columns, guessedMapping, rowCount, message, sheetNames, wideTimeColsCount } = msg.data
        if (type === 'PROGRESS') setLoading(true, `${msg.data.msg} (${msg.data.percent}%)`)
        else if (type === 'DONE') {
          try {
            const freshKeys: DataKeys = {
              date: guessedMapping.date || '',
              province: guessedMapping.province || '',
              district: guessedMapping.district || '',
              subdistrict: guessedMapping.subdistrict || '',
              lat: guessedMapping.lat || '',
              lng: guessedMapping.lng || '',
              value: guessedMapping.value || '',
              color: guessedMapping.color || '',
            }
            const isCoord = !!(freshKeys.lat && freshKeys.lng)
            const hasDate = !!freshKeys.date
            const isMultiSheet = Array.isArray(sheetNames) && sheetNames.length > 1
            const isWideMatrix = !hasDate && (wideTimeColsCount ?? 0) >= 2
            const isIncompleteMapping = !freshKeys.province && !isCoord

            // ถ้าพบหลายชีต, เป็น Wide Matrix, หรือจับคู่ฟิลด์ไม่ครบ -> เปิด MappingModal ให้ผู้ใช้ตรวจสอบ/ตั้งค่าก่อน
            if (isMultiSheet || isWideMatrix || isIncompleteMapping) {
              setPendingImport({
                fileName: file.name,
                rows,
                columns: columns || (rows.length > 0 ? Object.keys(rows[0]) : []),
                guessedMapping: freshKeys,
                sheetNames: sheetNames || [],
                fileBytes: new Uint8Array(buf),
                inferredFlow: isWideMatrix ? 'dynamic' : (hasDate ? (freshKeys.value ? 'dynamic' : 'linelist') : 'static'),
                inferredDynamicLayout: isWideMatrix ? 'wide' : 'long',
              })
              setMappingModalTab('mapping')
              setIsMappingOpen(true)
              return
            }

            const calculatedMode: IngestionMode = isCoord
              ? (hasDate ? 'coord_dynamic' : 'coord_static')
              : (hasDate ? 'admin_dynamic' : 'admin_static')

            clearCumulativeCache()
            const result = hasDate
              ? await buildDictionary(rows, freshKeys, useAppStore.getState().groupingMode)
              : await buildStaticDictionary(rows, freshKeys)

            if (seq !== dictBuildSeqRef.current) return
            useAppStore.setState({
              currentStep: 0,
              selectedPeriods: new Set<string>(),
              lastClickedPeriod: null,
              timelineStartKey: null,
              timelineEndKey: null,
              isPlaying: false,
              isCumulative: false,
              labelCallouts: {},
              selectedLabelId: null,
              globalStats: null,
              globalBreaks: [],
            })
            const hasNonHexCat = !!freshKeys.color && rows.some((r: any) => {
              const v = String(r[freshKeys.color] ?? '').trim()
              return !!v && !isExplicitCssColor(v)
            })
            setDataKeys(freshKeys)
            setRawRows(rows, {
              fileName: file.name,
              rowCount,
              keys: freshKeys,
              loadedAt: new Date(),
              ingestionMode: calculatedMode,
              flowType: hasDate ? (freshKeys.value ? 'dynamic' : 'linelist') : 'static',
              fileBytes: new Uint8Array(buf),
            })
            setGeoMode(isCoord ? 'coordinate' : 'admin')
            if (isCoord && !!freshKeys.value && hasNonHexCat) {
              useAppStore.getState().setPointCategoryVisual('shape')
              setColorMode('value')
            } else if (isCoord && !!freshKeys.color) {
              useAppStore.getState().setPointCategoryVisual('both')
              setColorMode('custom')
            } else if (!hasDate && !!freshKeys.color) {
              setColorMode('custom')
            } else {
              setColorMode('value')
            }
            if (!isCoord) {
              const nextAdminLevel = freshKeys.subdistrict ? 'subdistrict' : freshKeys.district ? 'district' : 'province'
              setAdminLevel(nextAdminLevel)
            }
            setDictionary(result.dictionary); setPeriods(result.periods)
            notify('success', t('exp_load_success', { count: rowCount.toLocaleString(), periods: result.periods.length }))
          } catch (err: any) {
            notify('error', t('exp_load_failed', { msg: err?.message || String(err) }))
          } finally {
            if (seq === dictBuildSeqRef.current) setLoading(false)
          }
        } else if (type === 'ERROR') { setLoading(false); notify('error', t('exp_load_failed', { msg: message })) }
      }
      worker.postMessage({ type: 'LOAD', fileData: buf, fileName: file.name, language: useAppStore.getState().language })
    }
    reader.readAsArrayBuffer(file)
  }, [setLoading, setRawRows, setDataKeys, setDictionary, setPeriods, setGeoMode, setAdminLevel, setColorMode, setMappingModalTab, setPendingImport, notify, setIsMappingOpen, t])

  const period = periods[currentStep]
  const isStatic = periods.length === 1 && periods[0]?.key === STATIC_KEY
  const hasTimelineBar = periods.length > 0 && !isStatic
  const timelineDrawerRef = useRef<HTMLDivElement>(null)
  const [drawerHeight, setDrawerHeight] = useState(0)

  useEffect(() => {
    if (!hasTimelineBar) {
      setDrawerHeight(0)
      return
    }
    const el = timelineDrawerRef.current
    if (!el) return
    const updateHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height)
      setDrawerHeight(prev => (prev === h ? prev : h))
    }
    updateHeight()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(updateHeight)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasTimelineBar, showChart])

  const effectiveBottomOffset = hasTimelineBar
    ? (drawerHeight > 0 ? drawerHeight + 12 : (showChart ? 384 : 84))
    : 16
  const availableLevels = useMemo(() => computeAvailableLevels(dataKeys, geoMode), [dataKeys, geoMode])
  const selectedPeriodObjects = useMemo(() => {
    if (selectedPeriods.size <= 1) return []
    return periods.filter(p => selectedPeriods.has(p.key))
  }, [periods, selectedPeriods])

  return (
    <div className="relative w-full h-full overflow-hidden"
      onDragOver={(e) => { e.preventDefault(); isDragging.current = true }}
      onDrop={(e) => { e.preventDefault(); isDragging.current = false; const f = e.dataTransfer.files[0]; if (f) handleFile(f) }}>

      {isExportMode ? (
        <div className="absolute inset-0 bg-spatio-bg flex items-center justify-center p-8 overflow-auto z-0 animate-fade-in">
          <CanvasBoard mapRef={mapRef} />
        </div>
      ) : (
        <div
          id="spatio-capture-area"
          className="absolute inset-0 z-0 font-sans"
          style={{ fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif" }}
        >
          <div
            ref={mapRef}
            id="spatio-map"
            className="absolute inset-0"
          />
          {/* No MapCallouts rendered in Live Map Explorer mode to separate live map from canvas label settings */}
        </div>
      )}


      {isLoading && (
        <div className="absolute inset-0 z-[2000] flex flex-col items-center justify-center bg-spatio-bg/80 backdrop-blur-sm animate-fade-in">
          <div className="w-10 h-10 border-2 border-spatio-primary border-t-transparent rounded-full animate-spin mb-4" />
          <p className="text-sm text-spatio-text">{loadingMsg}</p>
        </div>
      )}

      {/* Control Panels */}
      <div
        style={{
          maxHeight: hasTimelineBar
            ? `calc(100% - ${effectiveBottomOffset + 16}px)`
            : 'calc(100% - 32px)',
        }}
        className={clsx(
          "absolute top-4 left-4 z-[1010] flex flex-col gap-2 w-[216px] transition-all duration-300",
          isExportMode && "opacity-0 pointer-events-none -translate-x-12 scale-90"
        )}
      >
        {/* Collapsible Surrounding Control Panels */}
        <div className={clsx(
          "flex flex-col gap-2 transition-all duration-350 ease-out origin-top-left",
          isZenMode ? "opacity-0 -translate-x-12 scale-90 pointer-events-none max-h-0 overflow-hidden" : "opacity-100 translate-x-0 scale-100 min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        )}>
          {/* Header Buttons (Import / Manage Data) */}
          <div className="flex items-stretch shadow-md rounded-xl overflow-hidden border border-spatio-border/30 spatio-glass w-full shrink-0">
            <button
              onClick={() => {
                setMappingModalTab('upload')
                setIsMappingOpen(true)
              }}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-spatio-primary hover:opacity-90 text-white text-[10.5px] font-semibold cursor-pointer transition-all active:scale-95"
            >
              <Upload size={12} /> <span>{t('exp_import_btn')}</span>
            </button>
            <button
              onClick={() => {
                setMappingModalTab('mapping')
                setIsMappingOpen(true)
              }}
              className="flex items-center justify-center w-8 bg-spatio-surface text-spatio-text border-l border-spatio-border/30 hover:bg-black/5 dark:hover:bg-white/5 transition-colors active:scale-95 transition-all cursor-pointer shrink-0"
              title={t('nav_settings')}
            >
              <Settings2 size={13} />
            </button>
          </div>

          {/* Base Map Switcher Control */}
          <div className="spatio-glass flex flex-col gap-1 p-1.5 w-full border border-spatio-border/30">
            <span className="block text-[9px] text-spatio-muted font-bold uppercase mb-0.5 px-1 tracking-tight select-none">
              {t('exp_base_map')}
            </span>
            <div className="flex gap-1 items-center">
              <div className="flex gap-0.5 flex-1 min-w-0">
                {(['dark', 'street', 'satellite'] as const).map(style => {
                  const IconComponent = style === 'dark' ? Moon : style === 'street' ? Map : Satellite
                  const label = style === 'dark' ? t('exp_map_dark') : style === 'street' ? t('exp_map_street') : t('exp_map_satellite')
                  return (
                    <button
                      key={style}
                      onClick={() => setBaseMapStyle(style)}
                      title={label}
                      className={clsx(
                        'flex-1 py-1 px-0.5 rounded transition-all cursor-pointer text-center flex items-center justify-center',
                        baseMapStyle === style
                          ? 'bg-spatio-primary text-white shadow'
                          : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
                      )}
                    >
                      <IconComponent size={13} />
                    </button>
                  )
                })}
              </div>

              {/* Eye Icon button inside Base Map switcher row */}
              <button
                onClick={() => setShowBaseMap(!showBaseMap)}
                className={clsx(
                  'p-1 rounded text-xs font-semibold transition-all flex items-center justify-center active:scale-95 border-l border-spatio-border/50 pl-1 ml-0.5 cursor-pointer shrink-0',
                  showBaseMap
                    ? 'text-spatio-primary hover:opacity-85'
                    : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/5'
                )}
                title={showBaseMap ? t('exp_hide_base') : t('exp_show_base')}
              >
                {showBaseMap ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>
            </div>
          </div>

          {/* Administrative Level selection row */}
          <div className="spatio-glass flex flex-col gap-1.5 p-1.5 border border-spatio-border/30 w-full">
            <div className="flex gap-0.5 w-full">
              {(['province', 'district', 'subdistrict'] as const).map(lvl => {
                const isAvail = availableLevels.size === 0 || availableLevels.has(lvl)
                return (
                  <button key={lvl} onClick={() => isAvail && setAdminLevel(lvl)} disabled={!isAvail}
                    className={clsx('flex-1 py-1 px-0.5 rounded text-[9px] font-medium transition-all text-center cursor-pointer truncate', adminLevel === lvl ? 'bg-spatio-primary text-white font-semibold' : isAvail ? 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10' : 'text-spatio-muted opacity-40 cursor-not-allowed')}>
                    {lvl === 'province' ? t('level_province') : lvl === 'district' ? t('level_district') : t('level_subdistrict')}
                  </button>
                )
              })}
            </div>

            <div className="flex gap-1 justify-between items-center border-t border-spatio-border/20 pt-1.5">
              <span className="text-[9px] text-spatio-muted font-bold pl-1 uppercase tracking-tight">{language === 'th' ? 'พื้นหลังขาว' : 'White Fill'}</span>
              <button
                onClick={() => setShowZeroAreas(!showZeroAreas)}
                className={clsx(
                  'p-1 rounded transition-all flex items-center justify-center cursor-pointer',
                  showZeroAreas
                    ? 'text-spatio-primary bg-spatio-primary/10'
                    : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/5'
                )}
                title={showZeroAreas ? t('exp_hide_ghost') : t('exp_show_ghost')}
              >
                <Paintbrush size={13} />
              </button>
            </div>
          </div>

          {/* รูปแบบการแสดงผล (Visualization Mode) */}
          <div className="spatio-glass flex gap-0.5 p-1 border border-spatio-border/30 w-full">
            <button
              onClick={() => {
                setGeoMode('admin')
                setDisplayMode('choropleth')
              }}
              className={clsx(
                'flex-1 py-1 px-0.5 rounded text-[9px] font-medium transition-all cursor-pointer text-center truncate',
                geoMode === 'admin' && displayMode === 'choropleth'
                  ? 'bg-spatio-primary text-white font-semibold shadow'
                  : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
              )}
              title={t('exp_vis_area')}
            >
              {t('exp_vis_area')}
            </button>

            <button
              disabled={geoMode === 'admin' && colorMode === 'custom'}
              onClick={() => {
                setGeoMode('admin')
                setDisplayMode('bubble')
              }}
              className={clsx(
                'flex-1 py-1 px-0.5 rounded text-[9px] font-medium transition-all cursor-pointer text-center truncate',
                geoMode === 'admin' && displayMode === 'bubble'
                  ? 'bg-spatio-primary text-white font-semibold shadow'
                  : (geoMode === 'admin' && colorMode === 'custom')
                    ? 'text-spatio-muted opacity-40 cursor-not-allowed bg-spatio-bg/50'
                    : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
              )}
              title={(geoMode === 'admin' && colorMode === 'custom') ? t('exp_vis_bubble_disabled') : t('exp_vis_bubble')}
            >
              {t('exp_vis_bubble')}
            </button>



            {dataKeys.lat && dataKeys.lng && (
              <button
                onClick={() => {
                  setGeoMode('coordinate')
                }}
                className={clsx(
                  'flex-1 py-1 px-0.5 rounded text-[9px] font-medium transition-all cursor-pointer text-center truncate',
                  geoMode === 'coordinate'
                    ? 'bg-spatio-primary text-white font-semibold shadow'
                    : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
                )}
                title={t('exp_vis_coords')}
              >
                {t('exp_vis_coords')}
              </button>
            )}
          </div>

          {geoMode === 'coordinate' && dataKeys.lat && dataKeys.lng && (
            <div className="spatio-glass flex gap-0.5 p-1 border border-spatio-border/30 w-full">
              {([
                { id: 'cluster', th: 'จุดพิกัด', en: 'Points' },
                { id: 'proportional', th: 'ตามขนาด', en: 'Scaled' },
                { id: 'heatmap', th: 'ความหนาแน่น', en: 'Heatmap' },
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  onClick={() => setPointStyle(opt.id)}
                  className={clsx(
                    'flex-1 py-1 px-0.5 rounded text-[9px] font-medium transition-all cursor-pointer text-center truncate',
                    pointStyle === opt.id
                      ? 'bg-spatio-primary text-white font-semibold shadow'
                      : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
                  )}
                >
                  {language === 'th' ? opt.th : opt.en}
                </button>
              ))}
            </div>
          )}

          {geoMode === 'admin' && dataKeys.color && dataKeys.value && (
            <div className="spatio-glass flex flex-col gap-1 p-1.5 w-full border border-spatio-border/30">
              <span className="block text-[9px] text-spatio-muted font-bold uppercase mb-0.5 px-1 tracking-tight select-none">
                {t('exp_color_mode')}
              </span>
              <div className="flex gap-0.5 w-full">
                <button
                  onClick={() => setColorMode('value')}
                  className={clsx(
                    'flex-1 py-1 px-0.5 rounded text-[9px] font-bold transition-all text-center cursor-pointer truncate',
                    colorMode === 'value'
                      ? 'bg-spatio-primary text-white shadow'
                      : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
                  )}
                  title={t('exp_color_stats')}
                >
                  {t('exp_color_stats')}
                </button>
                <button
                  onClick={() => setColorMode('custom')}
                  className={clsx(
                    'flex-1 py-1 px-0.5 rounded text-[9px] font-bold transition-all text-center cursor-pointer truncate',
                    colorMode === 'custom'
                      ? 'bg-spatio-primary text-white shadow'
                      : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/10'
                  )}
                  title={t('exp_color_custom')}
                >
                  {t('exp_color_custom')}
                </button>
              </div>
            </div>
          )}

          <ScopeFilter />

          {(ingestionMode === 'admin_dynamic' || ingestionMode === 'coord_dynamic') && periods.length > 0 && (
            <div className="spatio-glass p-1.5 border border-spatio-border/30 w-full">
              <div className="flex items-center gap-1 min-w-0">
                {!!dataKeys.date && (
                  <select value={groupingMode} onChange={async (e) => {
                    const newMode = e.target.value as any
                    setIsPlaying(false)
                    setGroupingMode(newMode)
                    if (rawRows.length > 0 && dataKeys.date) {
                      const seq = ++dictBuildSeqRef.current
                      setLoading(true, t('ana_running'))
                      try {
                        const res = await buildDictionary(rawRows, dataKeys, newMode)
                        if (seq !== dictBuildSeqRef.current) return
                        setDictionary(res.dictionary); setPeriods(res.periods)
                      } catch (err: any) {
                        notify('error', t('exp_load_failed', { msg: err?.message || String(err) }))
                      } finally {
                        if (seq === dictBuildSeqRef.current) setLoading(false)
                      }
                    }
                  }} className="flex-1 min-w-0 w-full truncate appearance-none rounded-md px-1.5 py-1 bg-spatio-surface border border-spatio-border text-[10px] text-spatio-text focus:outline-none cursor-pointer">
                    {Object.entries(DATE_MODE_CONFIG).map(([value, config]) => (
                      <option key={value} value={value}>{t(config.translationKey as any)}</option>
                    ))}
                  </select>
                )}
                <button onClick={() => setIsCumulative(!isCumulative)}
                  className={clsx('px-1.5 py-1 rounded-md text-[9px] font-bold border transition-all cursor-pointer text-center whitespace-nowrap', !dataKeys.date ? 'flex-1' : 'shrink-0', isCumulative ? 'bg-spatio-primary border-spatio-primary text-white' : 'bg-spatio-surface border-spatio-border text-spatio-muted')}>
                  Σ {t('exp_cumulative') === 'สะสม' ? 'สะสม' : 'Cum.'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Zoom Controls with Vertical Slider */}
      <ZoomControls
        mapReady={mapReady}
        mapVersion={mapVersion}
        isZenMode={isZenMode}
        isExportMode={isExportMode}
        bottomPx={effectiveBottomOffset}
      />

      {/* Map Info Panel - shifted slightly inwards to avoid overlapping zoom control */}
      <div
        style={{
          bottom: `${effectiveBottomOffset}px`,
          maxHeight: `calc(100% - ${effectiveBottomOffset + 16}px)`,
        }}
        className={clsx(
          'absolute right-12 z-[1000] overflow-y-auto transition-all duration-300 ease-out origin-bottom-right',
          (isZenMode || isExportMode) ? 'opacity-0 translate-x-12 scale-95 pointer-events-none' : 'opacity-100 translate-x-0 scale-100'
        )}
      >
        <MapInfoPanel periodsReady={periods.length > 0} isColorOnly={colorMode === 'custom' && !dataKeys.value && !!dataKeys.color} />
      </div>

      {isMappingOpen && (
        <Suspense fallback={null}>
          <MappingModal />
        </Suspense>
      )}
      {isCompareModalOpen && (
        <Suspense fallback={null}>
          <MapComparisonModal isOpen={isCompareModalOpen} onClose={closeCompareModal} />
        </Suspense>
      )}
      <NotificationBar />

      {/* Floating Compare Areas trigger for Static Map (no bottom timeline bar) */}
      {periods.length > 0 && isStatic && !isZenMode && !isExportMode && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-[1000]">
          <button
            onClick={() => openCompareModal('areas')}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold border spatio-glass border-spatio-border text-spatio-text hover:bg-black/5 dark:hover:bg-white/10 shadow-lg transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer"
          >
            <span>🗺️</span>
            <span>{language === 'th' ? 'เปรียบเทียบต่างพื้นที่' : 'Compare Areas'}</span>
          </button>
        </div>
      )}

      {/* Timeline Control */}
      {hasTimelineBar && (
        <div
          ref={timelineDrawerRef}
          className={clsx(
            "absolute bottom-0 left-0 right-0 z-[1020] spatio-glass border-t border-spatio-border/50 p-3 flex flex-col gap-3 transition-all duration-300 ease-out origin-bottom",
            (isZenMode || isExportMode) ? "opacity-0 translate-y-24 scale-95 pointer-events-none" : "opacity-100 translate-y-0 scale-100"
          )}
        >
          {/* Collapsible Epidemic Curve Chart */}
          {showChart && (
            <div className="w-full border-b border-spatio-border/50 pb-3 animate-fade-in">
              <EpiChart />
            </div>
          )}

          <div className="flex items-center gap-3">
            <div className="min-w-[135px] shrink-0">
              {selectedPeriodObjects.length > 1 ? (
                <>
                  <div className="text-xs font-bold text-blue-500 dark:text-blue-400 leading-tight">
                    {t('exp_cumulative_periods', { count: selectedPeriods.size })}
                  </div>
                  <div className="text-[10px] text-slate-700 dark:text-slate-200 font-medium leading-tight mt-0.5 truncate max-w-[130px]" title={`${selectedPeriodObjects[0].label} — ${selectedPeriodObjects[selectedPeriodObjects.length - 1].label}`}>
                    {selectedPeriodObjects[0].label.replace(/^(สัปดาห์ที่ |Week )/, 'W').split(' ')[0]} — {selectedPeriodObjects[selectedPeriodObjects.length - 1].label.replace(/^(สัปดาห์ที่ |Week )/, 'W').split(' ')[0]}
                  </div>
                  <div className="text-[9px] text-spatio-muted mt-0.5">{t('exp_custom_selection')}</div>
                </>
              ) : (
                <div className="flex flex-col gap-0.5">
                  <select
                    value={currentStep}
                    onChange={(e) => {
                      setIsPlaying(false)
                      clearPeriodSelection()
                      setCurrentStep(Number(e.target.value))
                    }}
                    className="w-full bg-spatio-surface border-none text-sm font-semibold text-spatio-text focus:outline-none cursor-pointer hover:text-spatio-primary transition-colors pr-1 truncate font-sans"
                  >
                    {periods.map((p, idx) => {
                      const isDisabled = idx < clampedStart || idx > clampedEnd
                      return (
                        <option key={p.key} value={idx} disabled={isDisabled} className="bg-white dark:bg-slate-900 text-black dark:text-white">
                          {isCumulative ? '∑ ' : ''}{p.label}
                        </option>
                      )
                    })}
                  </select>
                  {(groupingMode === 'weekly' || groupingMode === 'weekly_epi') && period && (
                    <div className="text-[10px] text-blue-500 dark:text-blue-400 leading-none pl-1">
                      {getWeekRange(period.date, groupingMode === 'weekly_epi' ? 'epi' : 'iso', language)}
                    </div>
                  )}
                  <div className="text-[9px] text-spatio-muted pl-1">
                    {currentStep + 1} / {periods.length}
                  </div>
                </div>
              )}
            </div>
            <button onClick={() => { clearPeriodSelection(); setCurrentStep(clampedStart); }} className="text-spatio-muted hover:text-spatio-text cursor-pointer" title={language === 'th' ? 'ไปช่วงเวลาแรก' : 'First period'}><SkipBack size={14} /></button>
            <button onClick={() => { clearPeriodSelection(); useAppStore.getState().prevStep(); }} className="text-spatio-muted hover:text-spatio-text cursor-pointer" title={language === 'th' ? 'ช่วงเวลาก่อนหน้า' : 'Previous period'}><ChevronLeft size={16} /></button>
            <button onClick={() => {
              if (!isPlaying) clearPeriodSelection();
              setIsPlaying(!isPlaying);
            }} className="w-8 h-8 rounded-full bg-spatio-primary hover:bg-blue-500 dark:hover:bg-blue-400 flex items-center justify-center cursor-pointer" title={isPlaying ? (language === 'th' ? 'หยุด' : 'Pause') : (language === 'th' ? 'เล่น' : 'Play')}>
              {isPlaying ? <Pause size={14} className="text-white" /> : <Play size={14} className="text-white ml-0.5" />}
            </button>
            <button onClick={() => { clearPeriodSelection(); useAppStore.getState().nextStep(); }} className="text-spatio-muted hover:text-spatio-text cursor-pointer" title={language === 'th' ? 'ช่วงเวลาถัดไป' : 'Next period'}><ChevronRight size={16} /></button>
            <button onClick={() => { clearPeriodSelection(); setCurrentStep(clampedEnd); }} className="text-spatio-muted hover:text-spatio-text cursor-pointer" title={language === 'th' ? 'ไปช่วงเวลาสุดท้าย' : 'Last period'}><SkipForward size={14} /></button>

            {/* Start Limit Dropdown */}
            <select
              value={timelineStartKey || 'all'}
              onChange={(e) => {
                const val = e.target.value
                setTimelineStartKey(val === 'all' ? null : val)
              }}
              className="rounded px-2 py-0.5 bg-spatio-surface border border-spatio-border text-[11px] text-spatio-text focus:outline-none cursor-pointer max-w-[100px] text-ellipsis whitespace-nowrap overflow-hidden"
              title={t('exp_time_range_start')}
            >
              <option value="all">— {t('exp_time_start_all')} —</option>
              {periods.map((p, idx) => {
                const isDisabled = clampedEnd !== -1 && idx > clampedEnd
                return (
                  <option key={p.key} value={p.key} disabled={isDisabled}>
                    {p.label}
                  </option>
                )
              })}
            </select>

            <input type="range" min={clampedStart} max={clampedEnd} value={currentStep} onChange={e => { setIsPlaying(false); clearPeriodSelection(); setCurrentStep(Number(e.target.value)) }} className="flex-1 accent-spatio-primary cursor-pointer" />

            {/* End Limit Dropdown */}
            <select
              value={timelineEndKey || 'all'}
              onChange={(e) => {
                const val = e.target.value
                setTimelineEndKey(val === 'all' ? null : val)
              }}
              className="rounded px-2 py-0.5 bg-spatio-surface border border-spatio-border text-[11px] text-spatio-text focus:outline-none cursor-pointer max-w-[100px] text-ellipsis whitespace-nowrap overflow-hidden"
              title={t('exp_time_range_end')}
            >
              <option value="all">— {t('exp_time_end_all')} —</option>
              {periods.map((p, idx) => {
                const isDisabled = clampedStart !== -1 && idx < clampedStart
                return (
                  <option key={p.key} value={p.key} disabled={isDisabled}>
                    {p.label}
                  </option>
                )
              })}
            </select>

            {/* Reset Range Button */}
            {(timelineStartKey || timelineEndKey) && (
              <button
                onClick={() => {
                  setTimelineStartKey(null)
                  setTimelineEndKey(null)
                }}
                className="text-xs text-red-500 hover:text-red-400 font-bold cursor-pointer whitespace-nowrap p-1 bg-red-500/10 hover:bg-red-500/20 rounded transition-colors"
                title={t('exp_time_range_reset')}
              >
                ✕
              </button>
            )}

            {/* Deselect Button */}
            {selectedPeriods.size > 0 && (
              <button
                onClick={clearPeriodSelection}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-red-500/30 bg-red-100 dark:bg-red-950/40 hover:bg-red-200 dark:hover:bg-red-900/60 text-red-700 dark:text-red-300 transition-all flex items-center gap-1 shrink-0 active:scale-95 animate-fade-in"
              >
                <span>✕</span>
                <span>{t('exp_cancel_selection', { count: selectedPeriods.size })}</span>
              </button>
            )}

            {/* Toggle Graph Button */}
            <button
              onClick={() => setShowChart(!showChart)}
              className={clsx(
                "px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all flex items-center gap-1.5 shrink-0",
                showChart
                  ? "bg-blue-600 border-blue-500 text-white"
                  : "bg-spatio-surface border-spatio-border text-spatio-text hover:bg-black/5 dark:hover:bg-white/10"
              )}
            >
              <span>📊</span>
              <span>{t('exp_epi_curve')}</span>
            </button>

            {/* Compare Map Button */}
            <button
              onClick={() => openCompareModal()}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border bg-spatio-surface border-spatio-border text-spatio-text hover:bg-black/5 dark:hover:bg-white/10 transition-all flex items-center gap-1.5 shrink-0 active:scale-95 cursor-pointer"
            >
              <span>🗺️</span>
              <span>{t('exp_compare_map')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function NotificationBar() {
  const { notification, clearNotification } = useAppStore(useShallow(s => ({
    notification: s.notification,
    clearNotification: s.clearNotification,
  })))
  if (!notification) return null
  // Show critical error and warning popups
  if (notification.type !== 'error' && notification.type !== 'warning') return null
  const colors: Record<'error' | 'warning', string> = {
    error: 'bg-red-50 dark:bg-red-500/20 border-red-200 dark:border-red-500/40 text-red-800 dark:text-red-300',
    warning: 'bg-amber-50 dark:bg-amber-500/20 border-amber-200 dark:border-amber-500/40 text-amber-800 dark:text-amber-300',
  }
  return (
    <div className={clsx('absolute top-16 left-1/2 -translate-x-1/2 z-[1500] border rounded-xl px-4 py-2.5 text-sm flex items-center gap-3 shadow-xl cursor-pointer animate-slide-up', colors[notification.type])} onClick={clearNotification}>
      {notification.msg} <span className="text-xs opacity-60">✕</span>
    </div>
  )
}
