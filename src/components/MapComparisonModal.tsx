import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import L from 'leaflet'
import { useShallow } from 'zustand/react/shallow'
import { domToPng } from 'modern-screenshot'
import {
  X,
  Grid,
  Map as MapIcon,
  Clock,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Download,
  Lock,
  Unlock,
  Layers,
  Globe,
  Loader2,
} from 'lucide-react'
import clsx from 'clsx'
import { useAppStore } from '../store/useAppStore'
import type { Scope, ScopeItem, DateDictionary } from '../types'
import {
  getMap,
  getColor,
  COLOR_PALETTES,
  buildLegendBands,
  ensureGeoLevelLoaded,
  calcBreaks,
} from '../map/mapController'
import { getLocKeys, isInScope, getScopeFilters, getCentroid, escapeHtml } from '../map/layerUtils'
import { getDictValue, getDictColor, buildCumulativeSlice, calculateGlobalStats } from '../data/aggregator'
import { registry } from '../data/registry'
import { locationResolver } from '../data/locationResolver'
import { cleanName } from '../data/thaiNormalizer'
import { computeScopeItemBounds } from '../data/healthZones'
import {
  getActiveCoordinatesSlice,
  getCoordinateKdeSurface,
  getPointCategoryEntries,
  hasNumericPointValues,
  mountKdeLayerOnGroup,
  resolveCoordinatePointColor,
  type PointRecord,
} from '../map/pointLayer'
import { formatKdeDensity } from '../map/kdeEngine'
import { createPointMarker, type PointShape } from '../map/pointShapes'
import { PointShapeIcon } from './PointShapeIcon'
import { AreaPickerPopover } from './comparison/AreaPickerPopover'
import { useTranslation } from '../hooks/useTranslation'
import {
  AREA_COMPARE_PALETTE,
  getActiveScopeItems,
  scopeItemToScope,
  makeScopeItemId,
  formatScopeItemLabel,
} from '../utils/scopeHelpers'

interface MapComparisonModalProps {
  isOpen: boolean
  onClose: () => void
}

const FALLBACK_PROVINCES = [
  'กรุงเทพมหานคร',
  'เชียงใหม่',
  'ขอนแก่น',
  'สงขลา',
  'ชลบุรี',
  'นครราชสีมา',
  'ภูเก็ต',
  'เชียงราย',
]

function buildDefaultScreenScopes(
  targetCount: number,
  storeScope: Scope,
  dictionary: DateDictionary,
  periods: { key: string }[],
  currentStep: number,
  existing?: ScopeItem[]
): ScopeItem[] {
  const result: ScopeItem[] = []
  const usedProvs = new Set<string>()

  // 1. Preserve any existing customized slots if caller passed them (e.g. changing layout 2 -> 4)
  if (existing && existing.length > 0) {
    existing.slice(0, targetCount).forEach((item, idx) => {
      result.push({ ...item, color: item.color || AREA_COMPARE_PALETTE[idx % AREA_COMPARE_PALETTE.length] })
      if (item.province !== 'all') usedProvs.add(item.province)
    })
  } else {
    // Seed from store's active selected areas
    const active = getActiveScopeItems(storeScope)
    active.slice(0, targetCount).forEach((item, idx) => {
      result.push({ ...item, color: item.color || AREA_COMPARE_PALETTE[idx % AREA_COMPARE_PALETTE.length] })
      if (item.province !== 'all') usedProvs.add(item.province)
    })
  }

  if (result.length >= targetCount) return result

  // 2. Rank top provinces present in dictionary so empty slots show meaningful real data
  const rankedProvinces: string[] = []
  const activeKey = periods[currentStep]?.key || periods[0]?.key
  const slice = activeKey ? dictionary[activeKey] : undefined
  if (slice) {
    const rankedNames = new Set(rankedProvinces)
    const provTotals: { name: string; total: number }[] = []
    for (const [pCode, provData] of Object.entries(slice)) {
      const rawName = locationResolver.getByCode(pCode)?.pName
      const pName = rawName ? cleanName(rawName) : ''
      if (pName) provTotals.push({ name: pName, total: provData._total || 0 })
    }
    provTotals.sort((a, b) => b.total - a.total)
    provTotals.forEach(p => {
      if (!rankedNames.has(p.name)) {
        rankedNames.add(p.name)
        rankedProvinces.push(p.name)
      }
    })
  }

  const candidatePool = [...rankedProvinces, ...FALLBACK_PROVINCES]

  for (let i = result.length; i < targetCount; i++) {
    const nextProv = candidatePool.find(p => !usedProvs.has(p)) || FALLBACK_PROVINCES[i % FALLBACK_PROVINCES.length]
    usedProvs.add(nextProv)
    const base = { region: 'all', province: nextProv, district: 'all', subdistrict: 'all' }
    result.push({
      ...base,
      id: makeScopeItemId(base),
      color: AREA_COMPARE_PALETTE[i % AREA_COMPARE_PALETTE.length],
    })
  }

  return result
}

function clampAreaCount(n: number): 2 | 4 | 6 | 8 {
  if (n <= 2) return 2
  if (n <= 4) return 4
  if (n <= 6) return 6
  return 8
}

export const MapComparisonModal: React.FC<MapComparisonModalProps> = ({ isOpen, onClose }) => {
  const { t, language } = useTranslation()
  const isTh = language === 'th'

  const {
    periods,
    dictionary,
    adminLevel,
    palette,
    globalBreaks,
    baseMapStyle,
    showBaseMap,
    colorMode,
    scope,
    showZeroAreas,
    showLegendZeroRow,
    currentStep,
    showBorders,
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
    displayMode,
    showBoundaries,
    customColors,
    isCumulative,
    timelineStartKey,
    timelineEndKey,
    breaksStart,
    bubbleScale,
    pointRadiusBuffer,
    rawRows,
    dataKeys,
    ingestionMode,
    compareModalMode,
    numClasses,
    groupingMode,
    theme,
    notify,
  } = useAppStore(
    useShallow(s => ({
      periods: s.periods,
      dictionary: s.dictionary,
      adminLevel: s.adminLevel,
      palette: s.palette,
      globalBreaks: s.globalBreaks,
      baseMapStyle: s.baseMapStyle,
      showBaseMap: s.showBaseMap,
      colorMode: s.colorMode,
      scope: s.scope,
      showZeroAreas: s.showZeroAreas,
      showLegendZeroRow: s.showLegendZeroRow,
      currentStep: s.currentStep,
      showBorders: s.showBorders,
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
      displayMode: s.displayMode,
      showBoundaries: s.showBoundaries,
      customColors: s.customColors,
      isCumulative: s.isCumulative,
      timelineStartKey: s.timelineStartKey,
      timelineEndKey: s.timelineEndKey,
      breaksStart: s.breaksStart,
      bubbleScale: s.bubbleScale,
      pointRadiusBuffer: s.pointRadiusBuffer,
      rawRows: s.rawRows,
      dataKeys: s.dataKeys,
      ingestionMode: s.ingestionMode,
      compareModalMode: s.compareModalMode,
      numClasses: s.numClasses,
      groupingMode: s.groupingMode,
      theme: s.theme,
      notify: s.notify,
    }))
  )

  const [isSystemDark, setIsSystemDark] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setIsSystemDark(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  const isDark = theme === 'dark' || (theme === 'system' && isSystemDark)
  const isStatic = periods.length <= 1
  const hasPeriods = periods.length > 0
  const clampedStart = useMemo(() => {
    if (!timelineStartKey) return 0
    const idx = periods.findIndex(p => p.key === timelineStartKey)
    return idx === -1 ? 0 : idx
  }, [periods, timelineStartKey])

  // Mode: 'time' | 'areas'
  const [mode, setMode] = useState<'time' | 'areas'>(() =>
    isStatic ? 'areas' : compareModalMode
  )
  const [count, setCount] = useState<2 | 4 | 6 | 8 | 12>(2)
  const [areaScaleMode, setAreaScaleMode] = useState<'global' | 'shared' | 'perArea'>('global')
  const [syncZoom, setSyncZoom] = useState<boolean>(false)
  const [isExporting, setIsExporting] = useState(false)

  // Time mode state
  const [selectedPeriods, setSelectedPeriods] = useState<string[]>([])

  // Area mode state + synced player
  const [screenScopes, setScreenScopes] = useState<ScopeItem[]>([])
  const [compareStep, setCompareStep] = useState<number>(currentStep)
  const [isComparePlaying, setIsComparePlaying] = useState<boolean>(false)
  const [compareSpeed, setCompareSpeed] = useState<0.5 | 1 | 2>(1)
  const [compareCumulative, setCompareCumulative] = useState<boolean>(isCumulative)

  // GeoJSON lazy-loading tick
  const [geoTick, setGeoTick] = useState(0)

  const compareMapsRef = useRef<Record<number, L.Map>>({})
  const dataLayersRef = useRef<Record<number, L.GeoJSON>>({})
  const choroSigRef = useRef<Record<number, string>>({})
  const pointLayersRef = useRef<Record<number, L.LayerGroup>>({})
  const pendingFitScreenRef = useRef<number | null>(null)
  const initialGeoFitDoneRef = useRef<boolean>(false)
  const tileLayersRef = useRef<Record<number, L.TileLayer>>({})
  const provBordersRef = useRef<Record<number, L.GeoJSON>>({})
  const distBordersRef = useRef<Record<number, L.GeoJSON>>({})
  const subBordersRef = useRef<Record<number, L.GeoJSON>>({})
  const fitTimersRef = useRef<Record<number, ReturnType<typeof setTimeout>>>({})
  const isSyncingRef = useRef(false)
  const scopeBoundsRef = useRef<L.LatLngBounds | null>(null)
  const captureRef = useRef<HTMLDivElement>(null)

  // Refs for live event listeners without re-creating maps
  const modeRef = useRef(mode)
  const syncZoomRef = useRef(syncZoom)
  const screenScopesRef = useRef(screenScopes)
  useEffect(() => {
    modeRef.current = mode
    syncZoomRef.current = syncZoom
    screenScopesRef.current = screenScopes
  }, [mode, syncZoom, screenScopes])

  // Reset modal session when opened/closed
  const prevOpenRef = useRef(false)
  useEffect(() => {
    if (isOpen && !prevOpenRef.current) {
      const nextMode: 'time' | 'areas' = periods.length <= 1 ? 'areas' : compareModalMode
      setMode(nextMode)
      setIsComparePlaying(false)
      setCompareStep(Math.min(Math.max(0, currentStep), Math.max(0, periods.length - 1)))
      setCompareCumulative(isCumulative)

      if (nextMode === 'areas') {
        const activeCount = getActiveScopeItems(scope).length
        const nextCount = activeCount > 1 ? clampAreaCount(activeCount) : 2
        setCount(nextCount)
        setScreenScopes(buildDefaultScreenScopes(nextCount, scope, dictionary, periods, currentStep))
      } else {
        setCount(2)
      }
    } else if (!isOpen && prevOpenRef.current) {
      setIsComparePlaying(false)
      initialGeoFitDoneRef.current = false
      pendingFitScreenRef.current = null
    }
    prevOpenRef.current = isOpen
  }, [isOpen, compareModalMode, periods, currentStep, isCumulative, scope, dictionary])

  // Ensure GeoJSON levels loaded (both adminLevel and any district/subdistrict inside screenScopes)
  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const needsDist =
      adminLevel === 'district' ||
      adminLevel === 'subdistrict' ||
      (mode === 'areas' && screenScopes.slice(0, Number(count)).some(s => s.district !== 'all' || s.subdistrict !== 'all'))
    const needsSub =
      adminLevel === 'subdistrict' ||
      (mode === 'areas' && screenScopes.slice(0, Number(count)).some(s => s.subdistrict !== 'all'))

    const tasks: Promise<void>[] = []
    if (needsDist && registry.getFeatures('district').length === 0) tasks.push(ensureGeoLevelLoaded('district'))
    if (needsSub && registry.getFeatures('subdistrict').length === 0) tasks.push(ensureGeoLevelLoaded('subdistrict'))
    if (tasks.length === 0) return
    Promise.all(tasks)
      .then(() => {
        if (!cancelled) setGeoTick(g => g + 1)
      })
      .catch(err => console.warn('[MapCompare] Geo load error:', err))
    return () => {
      cancelled = true
    }
  }, [isOpen, adminLevel, mode, screenScopes, count])

  // Sequential period assignment in Time Mode
  useEffect(() => {
    if (!isOpen || mode !== 'time' || periods.length === 0) return
    const sIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
    const eIdx = timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
    const startRange = sIdx === -1 ? 0 : sIdx
    const endRange = eIdx === -1 ? periods.length - 1 : eIdx

    let startIdx = currentStep
    if (startIdx < startRange) startIdx = startRange
    if (startIdx + count > endRange + 1) {
      startIdx = Math.max(startRange, endRange + 1 - count)
    }
    const keys = Array.from({ length: count }).map((_, idx) => {
      const periodIdx = Math.min(startIdx + idx, endRange)
      return periods[periodIdx]?.key || ''
    })
    setSelectedPeriods(keys)
  }, [isOpen, mode, count, periods, currentStep, timelineStartKey, timelineEndKey])

  // Synced timeline auto-play timer for Compare Areas mode
  useEffect(() => {
    if (!isOpen || mode !== 'areas' || !isComparePlaying || periods.length <= 1) return
    const ms = Math.round(800 / compareSpeed)
    const id = setInterval(() => {
      setCompareStep(prev => (prev + 1) % periods.length)
    }, ms)
    return () => clearInterval(id)
  }, [isOpen, mode, isComparePlaying, compareSpeed, periods.length])

  // Switch between 'time' and 'areas' header tabs
  const handleModeSwitch = (nextMode: 'time' | 'areas') => {
    if (nextMode === 'time' && isStatic) return
    setIsComparePlaying(false)
    setMode(nextMode)
    if (nextMode === 'areas') {
      const validCount = clampAreaCount(Number(count) === 12 ? 8 : Number(count))
      setCount(validCount)
      setScreenScopes(prev =>
        prev.length > 0
          ? buildDefaultScreenScopes(validCount, scope, dictionary, periods, currentStep, prev)
          : buildDefaultScreenScopes(validCount, scope, dictionary, periods, currentStep)
      )
    } else {
      const validTimeCount = Number(count) === 6 ? 4 : (count as 2 | 4 | 8 | 12)
      setCount(validTimeCount)
    }
  }

  // Layout switcher
  const handleLayoutChange = (num: 2 | 4 | 6 | 8 | 12) => {
    setCount(num)
    if (mode === 'areas') {
      setScreenScopes(prev => buildDefaultScreenScopes(num, scope, dictionary, periods, currentStep, prev))
    }
  }

  // Precompute All-Periods Breaks (stable across timeline playback!) & Per-Frame KPI stats
  const activeAreaPeriodKey = periods[compareStep]?.key || periods[0]?.key || '__static__'

  const areaBreaks = useMemo(() => {
    if (mode !== 'areas' || !isOpen || areaScaleMode === 'global') {
      return {
        sharedBreaks: globalBreaks,
        perScreenBreaks: [] as number[][],
      }
    }

    const activeSlots = screenScopes.slice(0, Number(count))

    if (areaScaleMode === 'shared') {
      const unionScope: Scope = {
        region: 'all',
        province: 'all',
        district: 'all',
        subdistrict: 'all',
        areas: activeSlots,
      }
      const res = calculateGlobalStats(
        dictionary,
        periods,
        adminLevel,
        unionScope,
        compareCumulative,
        geoMode,
        rawRows,
        dataKeys,
        groupingMode
      )
      return {
        sharedBreaks: res.allValues.length > 0 ? calcBreaks(res.allValues, numClasses) : globalBreaks,
        perScreenBreaks: [] as number[][],
      }
    }

    // perArea: compute all-periods breaks independently for each screen
    const perScreenBreaks = activeSlots.map(item => {
      const res = calculateGlobalStats(
        dictionary,
        periods,
        adminLevel,
        scopeItemToScope(item),
        compareCumulative,
        geoMode,
        rawRows,
        dataKeys,
        groupingMode
      )
      return res.allValues.length > 0 ? calcBreaks(res.allValues, numClasses) : []
    })

    return {
      sharedBreaks: globalBreaks,
      perScreenBreaks,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    isOpen,
    areaScaleMode,
    screenScopes,
    count,
    periods,
    compareCumulative,
    dictionary,
    geoMode,
    rawRows,
    dataKeys,
    groupingMode,
    adminLevel,
    numClasses,
    globalBreaks,
    geoTick,
  ])

  const hasNumericPointVal = useMemo(
    () => geoMode === 'coordinate' && hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode }),
    [geoMode, rawRows, dataKeys, periods, ingestionMode]
  )
  const pointCategoryEntries = useMemo(
    () => (geoMode === 'coordinate' && dataKeys.color ? getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles) : []),
    [geoMode, rawRows, dataKeys, pointCategoryStyles]
  )
  const pointCategoryMap = useMemo(
    () => new Map(pointCategoryEntries.map(e => [e.label, e])),
    [pointCategoryEntries]
  )

  const screenStats = useMemo(() => {
    if (mode !== 'areas' || !isOpen) {
      return [] as { sum: number; max: number; pointsCount: number }[]
    }

    const activeSlots = screenScopes.slice(0, Number(count))
    const stepIdx = periods.findIndex(p => p.key === activeAreaPeriodKey)
    const activeDict =
      compareCumulative && stepIdx !== -1
        ? buildCumulativeSlice(dictionary, periods, stepIdx, 0)
        : dictionary
    const activeKey = compareCumulative && stepIdx !== -1 ? '__cumulative__' : activeAreaPeriodKey
    const sliceStart = 0
    const keysToUse =
      compareCumulative && stepIdx !== -1 ? periods.slice(sliceStart, stepIdx + 1).map(p => p.key) : [activeAreaPeriodKey]
    const hasNumPt = hasNumericPointVal
    const allFeatures = registry.getFeatures(adminLevel)

    return activeSlots.map(item => {
      const targetScope = scopeItemToScope(item)
      let sum = 0
      let max = 0
      let pointsCount = 0

      if (geoMode === 'coordinate') {
        const sliceData = getActiveCoordinatesSlice(keysToUse, targetScope)
        pointsCount = sliceData.length
        sliceData.forEach(pt => {
          const v = hasNumPt ? Math.max(0, pt.value) : 1
          sum += v
          if (v > max) max = v
        })
      } else {
        const filters = getScopeFilters(targetScope)
        allFeatures.forEach(f => {
          const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
          if (!isInScope(pCode, aCode, filters, tCode)) return
          const v = getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
          sum += v
          if (v > max) max = v
        })
      }

      return { sum, max, pointsCount }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    isOpen,
    screenScopes,
    count,
    periods,
    activeAreaPeriodKey,
    compareCumulative,
    dictionary,
    geoMode,
    rawRows,
    dataKeys,
    ingestionMode,
    adminLevel,
    geoTick,
  ])

  const getChoroplethStyle = (
    inScope: boolean,
    val: number,
    color: string,
    directColor?: string | null
  ) => {
    const hasData = val > 0 || !!directColor
    const activeColor = directColor || color

    if (!inScope) {
      return { fillColor: 'transparent', fillOpacity: 0, color: 'transparent', weight: 0, opacity: 0 }
    }
    if (!hasData) {
      if (!showZeroAreas) {
        return { fillColor: 'transparent', fillOpacity: 0, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
      }
      return { fillColor: '#f8fafc', fillOpacity: 1.0, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
    }
    return { fillColor: activeColor, fillOpacity: 1.0, color: '#94a3b8', weight: 0.5, opacity: 0.8 }
  }

  function destroyMaps() {
    Object.values(fitTimersRef.current).forEach(clearTimeout)
    fitTimersRef.current = {}
    Object.entries(compareMapsRef.current).forEach(([idxStr, m]) => {
      const idx = Number(idxStr)
      if (m) {
        try {
          if (provBordersRef.current[idx]) m.removeLayer(provBordersRef.current[idx])
          if (distBordersRef.current[idx]) m.removeLayer(distBordersRef.current[idx])
          if (subBordersRef.current[idx]) m.removeLayer(subBordersRef.current[idx])
          if (pointLayersRef.current[idx]) m.removeLayer(pointLayersRef.current[idx])
          m.off()
          m.remove()
        } catch (e) {
          console.error('[MapCompare] destroy error:', e)
        }
      }
      delete compareMapsRef.current[idx]
    })
    dataLayersRef.current = {}
    choroSigRef.current = {}
    pointLayersRef.current = {}
    tileLayersRef.current = {}
    provBordersRef.current = {}
    distBordersRef.current = {}
    subBordersRef.current = {}
  }

  function updateTileLayer(idx: number, style: 'dark' | 'street' | 'satellite', show: boolean) {
    const map = compareMapsRef.current[idx]
    if (!map) return

    if (tileLayersRef.current[idx]) {
      map.removeLayer(tileLayersRef.current[idx])
    }

    let url = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
    let maxNativeZoom = 16

    if (style === 'street') {
      url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
      maxNativeZoom = 19
    } else if (style === 'satellite') {
      url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      maxNativeZoom = 17
    }

    const tile = L.tileLayer(url, {
      maxZoom: 20,
      maxNativeZoom,
      opacity: show ? 1 : 0,
      crossOrigin: 'anonymous',
    }).addTo(map)

    tileLayersRef.current[idx] = tile
  }

  const fitScreenBounds = useCallback(
    (idx: number, targetScopeItem?: ScopeItem) => {
      const map = compareMapsRef.current[idx]
      if (!map) return

      if (modeRef.current === 'areas' && targetScopeItem) {
        const itemBounds = computeScopeItemBounds(targetScopeItem)
        if (itemBounds) {
          map.fitBounds(itemBounds, { padding: [15, 15], animate: false })
          return
        }
        const layer = dataLayersRef.current[idx]
        if (layer && layer.getBounds().isValid()) {
          map.fitBounds(layer.getBounds(), { padding: [15, 15], animate: false })
          return
        }
        map.fitBounds([[5.5, 97.3], [20.5, 105.7]], { padding: [10, 10], animate: false })
        return
      }

      if (scopeBoundsRef.current && scopeBoundsRef.current.isValid()) {
        map.fitBounds(scopeBoundsRef.current, { padding: [15, 15], animate: false })
      } else {
        const mainMap = getMap()
        if (mainMap) {
          map.setView(mainMap.getCenter(), mainMap.getZoom(), { animate: false })
        }
      }
    },
    []
  )

  const fitAllMapBounds = useCallback(() => {
    Object.keys(compareMapsRef.current).forEach(idxStr => {
      const idx = Number(idxStr)
      fitScreenBounds(idx, screenScopesRef.current[idx])
    })
  }, [fitScreenBounds])

  // Initialize Leaflet maps when open or layout count changes
  useEffect(() => {
    if (!isOpen || !hasPeriods) return

    destroyMaps()

    const mainMap = getMap()
    const center = mainMap ? mainMap.getCenter() : new L.LatLng(13.736717, 100.523186)
    const zoom = mainMap ? mainMap.getZoom() : 6

    const syncPanZoom = (e: L.LeafletEvent) => {
      if (isSyncingRef.current) return
      const targetMap = e.target as L.Map
      if (modeRef.current === 'time') {
        isSyncingRef.current = true
        const targetCenter = targetMap.getCenter()
        const targetZoom = targetMap.getZoom()
        Object.values(compareMapsRef.current).forEach(m => {
          if (m && m !== targetMap) {
            m.setView(targetCenter, targetZoom, { animate: false })
          }
        })
        isSyncingRef.current = false
      } else if (syncZoomRef.current && e.type === 'zoom') {
        isSyncingRef.current = true
        const targetZoom = targetMap.getZoom()
        Object.values(compareMapsRef.current).forEach(m => {
          if (m && m !== targetMap) {
            m.setZoom(targetZoom, { animate: false })
          }
        })
        isSyncingRef.current = false
      }
    }

    for (let i = 0; i < count; i++) {
      const containerId = `compare-map-${i}`
      const containerEl = document.getElementById(containerId)
      if (!containerEl) continue

      const map = L.map(containerId, {
        preferCanvas: true,
        zoomControl: false,
        attributionControl: false,
      })
      compareMapsRef.current[i] = map

      const choroPane = map.createPane('choroplethPane')
      choroPane.style.zIndex = '400'
      const bubblePane = map.createPane('bubblePane')
      bubblePane.style.zIndex = '450'
      const borderPane = map.createPane('borderPane')
      borderPane.style.zIndex = '600'
      borderPane.style.pointerEvents = 'none'

      L.control.zoom({ position: 'topright' }).addTo(map)
      map.setView(center, zoom, { animate: false })

      map.on('drag', syncPanZoom)
      map.on('zoom', syncPanZoom)
    }

    return () => {
      destroyMaps()
    }
  }, [isOpen, count, hasPeriods])

  // Sync base map tile layer without recreating maps
  useEffect(() => {
    if (!isOpen) return
    for (let i = 0; i < count; i++) {
      if (compareMapsRef.current[i]) {
        updateTileLayer(i, baseMapStyle, showBaseMap)
      }
    }
  }, [isOpen, count, baseMapStyle, showBaseMap])

  // Invalidate Leaflet layout and fit bounds when open/count/mode changes
  useEffect(() => {
    if (!isOpen) return
    const invalidateAndFit = () => {
      Object.values(compareMapsRef.current).forEach(m => {
        if (m) m.invalidateSize({ animate: false })
      })
      fitAllMapBounds()
    }
    const fastTimer = setTimeout(invalidateAndFit, 100)
    const settleTimer = setTimeout(invalidateAndFit, 320)
    return () => {
      clearTimeout(fastTimer)
      clearTimeout(settleTimer)
    }
  }, [isOpen, count, mode, fitAllMapBounds])

  // Re-fit bounds when district/subdistrict GeoJSON finishes lazy-loading in areas mode
  useEffect(() => {
    if (!isOpen || mode !== 'areas' || geoTick === 0) return
    const targetIdx = pendingFitScreenRef.current
    const timer = setTimeout(() => {
      if (targetIdx !== null) {
        pendingFitScreenRef.current = null
        fitScreenBounds(targetIdx, screenScopesRef.current[targetIdx])
      } else if (!initialGeoFitDoneRef.current) {
        initialGeoFitDoneRef.current = true
        fitAllMapBounds()
      }
    }, 60)
    return () => clearTimeout(timer)
  }, [isOpen, mode, geoTick, fitAllMapBounds, fitScreenBounds])

  const renderBordersForMap = (idx: number, map: L.Map, filters: ReturnType<typeof getScopeFilters>) => {
    if (provBordersRef.current[idx]) map.removeLayer(provBordersRef.current[idx])
    if (distBordersRef.current[idx]) map.removeLayer(distBordersRef.current[idx])
    if (subBordersRef.current[idx]) map.removeLayer(subBordersRef.current[idx])

    if (!showBorders) return

    const isWhiteBg = (showBoundaries && showZeroAreas) || (showBaseMap && baseMapStyle === 'street')
    const provColor = isWhiteBg ? '#0f172a' : '#ffffff'
    const distColor = isWhiteBg ? '#334155' : '#cbd5e1'
    const subColor = isWhiteBg ? '#64748b' : '#94a3b8'

    const provFeatures = registry.getFeatures('province').filter(f => {
      const { pCode } = getLocKeys(f.properties, 'province')
      return !filters.scopePCodes || filters.scopePCodes.has(pCode)
    })
    provBordersRef.current[idx] = L.geoJSON({ type: 'FeatureCollection', features: provFeatures } as GeoJSON.FeatureCollection, {
      pane: 'borderPane',
      style: { fill: false, color: provColor, weight: 2.5, opacity: 1.0, interactive: false },
    }).addTo(map)

    if (adminLevel === 'district' || adminLevel === 'subdistrict') {
      const distFeatures = registry.getFeatures('district').filter(f => {
        const { pCode, aCode, tCode } = getLocKeys(f.properties, 'district')
        return isInScope(pCode, aCode, filters, tCode)
      })
      distBordersRef.current[idx] = L.geoJSON({ type: 'FeatureCollection', features: distFeatures } as GeoJSON.FeatureCollection, {
        pane: 'borderPane',
        style: { fill: false, color: distColor, weight: 1.2, opacity: 0.85, interactive: false },
      }).addTo(map)
    }

    if (adminLevel === 'subdistrict') {
      const subFeatures = registry.getFeatures('subdistrict').filter(f => {
        const { pCode, aCode, tCode } = getLocKeys(f.properties, 'subdistrict')
        return isInScope(pCode, aCode, filters, tCode)
      })
      subBordersRef.current[idx] = L.geoJSON({ type: 'FeatureCollection', features: subFeatures } as GeoJSON.FeatureCollection, {
        pane: 'borderPane',
        style: { fill: false, color: subColor, weight: 0.5, opacity: 0.6, interactive: false },
      }).addTo(map)
    }

    try {
      if (subBordersRef.current[idx]) subBordersRef.current[idx].bringToFront()
      if (distBordersRef.current[idx]) distBordersRef.current[idx].bringToFront()
      if (provBordersRef.current[idx]) provBordersRef.current[idx].bringToFront()
    } catch (e) {
      console.warn('[MapCompare] bringToFront error:', e)
    }
  }

  // Compute shared scopeBounds once in Time Mode when scope/adminLevel/geoTick changes
  useEffect(() => {
    if (!isOpen || mode !== 'time') {
      scopeBoundsRef.current = null
      return
    }
    const allFeatures = registry.getFeatures(adminLevel)
    if (allFeatures.length === 0) {
      scopeBoundsRef.current = null
      return
    }
    const filters = getScopeFilters(scope)
    const features = allFeatures.filter(f => {
      const { pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
      return isInScope(pCode, aCode, filters, tCode)
    })
    if (features.length === 0) {
      scopeBoundsRef.current = null
      return
    }
    const tempGeo = L.geoJSON(features as unknown as GeoJSON.GeoJsonObject)
    scopeBoundsRef.current = tempGeo.getBounds().isValid() ? tempGeo.getBounds() : null
  }, [isOpen, mode, adminLevel, scope, geoTick])

  const unionCompareScope = useMemo<Scope>(
    () => ({
      region: 'all',
      province: 'all',
      district: 'all',
      subdistrict: 'all',
      areas: screenScopes.slice(0, Number(count)),
    }),
    [screenScopes, count]
  )

  const renderPointLayerForMap = (
    idx: number,
    map: L.Map,
    periodKey: string,
    targetScope: Scope,
    activeBreaks: number[],
    useCumulative: boolean
  ) => {
    const stepIdx = periods.findIndex(p => p.key === periodKey)
    const sliceStart = mode === 'areas' ? 0 : (stepIdx !== -1 ? Math.min(clampedStart, stepIdx) : 0)
    const keysToUse = useCumulative && stepIdx !== -1 ? periods.slice(sliceStart, stepIdx + 1).map(p => p.key) : [periodKey]
    const sliceData = getActiveCoordinatesSlice(keysToUse, targetScope)
    if (sliceData.length === 0) return

    const hasNumericVal = hasNumericPointVal
    const categoryMap = pointCategoryMap

    const pointGroup = L.layerGroup([])
    const breaks = activeBreaks.length > 0 ? activeBreaks : [1, 5, 10, 50, 100]

    const resolvePtShape = (pt: PointRecord): PointShape => {
      if (pt.category && (pointCategoryVisual === 'shape' || pointCategoryVisual === 'both')) {
        return categoryMap.get(pt.category)?.shape ?? 'circle'
      }
      return 'circle'
    }

    const resolvePtColor = (pt: PointRecord, fallback: string) =>
      resolveCoordinatePointColor(pt, {
        colorMode,
        pointColorStrategy,
        pointColor: fallback,
        pointCategoryVisual,
        categoryMap,
        hasNumericVal,
        breaks,
        palette,
        customColors,
      })

    const basePointColor = pointColor || '#3b82f6'
    const textStatVal = isTh ? 'ค่าตัวเลขสถิติ:' : 'Statistical value:'
    const textCoords = isTh ? 'พิกัด:' : 'Coords:'
    const textPatientLocation = isTh ? 'จุดพิกัด' : 'Point'

    const buildCompareTooltip = (pt: PointRecord, defaultTitle: string) => {
      const catHtml = pt.category
        ? `<div>${escapeHtml(dataKeys.color || (isTh ? 'หมวดหมู่' : 'Category'))}: <span class="text-emerald-500 font-bold">${escapeHtml(pt.category)}</span></div>`
        : ''
      const valHtml = hasNumericVal
        ? `<div>${textStatVal} <span class="text-indigo-600 dark:text-indigo-400 font-bold">${pt.value.toLocaleString()}</span></div>`
        : ''
      return `
        <div class="p-1 text-spatio-text text-xs font-semibold">
          <div class="font-bold border-b border-spatio-border pb-1 mb-1">${escapeHtml(pt.label ?? defaultTitle)}</div>
          ${catHtml}
          ${valHtml}
          <div class="text-[10px] text-spatio-muted mt-0.5">${textCoords} ${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}</div>
        </div>
      `
    }

    if (pointStyle === 'proportional') {
      const markers: L.Layer[] = []
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0 && !pt.color) return
        const color = resolvePtColor(pt, basePointColor)
        const shape = resolvePtShape(pt)
        const baseRadius = Math.max(4, pointSize - 1)
        const scaleFactor = Math.sqrt(Math.max(0, pt.value)) * 2.5
        const radius = hasNumericVal ? Math.min(65, Math.max(baseRadius, baseRadius + scaleFactor)) : pointSize

        const marker = createPointMarker([pt.lat, pt.lng], {
          pane: 'bubblePane',
          shape,
          radius,
          fillColor: color,
          fillOpacity: 0.7,
          color: '#ffffff',
          weight: 1.5,
          opacity: 0.9,
        })
        marker.bindTooltip(buildCompareTooltip(pt, textPatientLocation), {
          direction: 'top',
          className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2 shadow-2xl backdrop-blur-sm',
        })
        if (pointRadiusBuffer > 0) {
          pointGroup.addLayer(L.circle([pt.lat, pt.lng], {
            pane: 'bubblePane',
            radius: pointRadiusBuffer,
            fillColor: color,
            fillOpacity: 0.15,
            color,
            weight: 1,
            opacity: 0.4,
            dashArray: '4, 4',
            interactive: false,
          }))
        }
        markers.push(marker)
      })
      markers.forEach(m => pointGroup.addLayer(m))
    } else if (pointStyle === 'heatmap') {
      const kdeScaleScope: Scope =
        mode === 'time'
          ? scope
          : areaScaleMode === 'global'
            ? scope
            : areaScaleMode === 'shared'
              ? unionCompareScope
              : targetScope
      const kdeOverridePeriodKeys =
        mode === 'time'
          ? (useCumulative
              ? periods.map(p => p.key)
              : selectedPeriods.slice(0, Number(count)).filter(Boolean))
          : (useCumulative ? periods.map(p => p.key) : (activeAreaPeriodKey ? [activeAreaPeriodKey] : undefined))
      mountKdeLayerOnGroup(pointGroup, sliceData, {
        paneName: 'bubblePane',
        scope: targetScope,
        scaleScope: kdeScaleScope,
        isCumulative: useCumulative,
        startIdx: mode === 'time' && useCumulative ? clampedStart : 0,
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
        kdeShowPoints,
        kdePointColor,
        pointSize,
        buildTooltip: pt => buildCompareTooltip(pt, textPatientLocation),
      })
    } else {
      const markers: L.Layer[] = []
      sliceData.forEach(pt => {
        if (hasNumericVal && pt.value <= 0 && !pt.color) return
        const fillColor = resolvePtColor(pt, basePointColor)
        const shape = resolvePtShape(pt)
        const marker = createPointMarker([pt.lat, pt.lng], {
          pane: 'bubblePane',
          shape,
          radius: pointSize,
          fillColor,
          fillOpacity: 0.85,
          color: '#ffffff',
          weight: 1.5,
          opacity: 1,
        })
        marker.bindTooltip(buildCompareTooltip(pt, textPatientLocation), {
          direction: 'top',
          className: 'spatio-tooltip-leaflet border border-spatio-border bg-spatio-surface/90 rounded-lg p-2',
        })
        if (pointRadiusBuffer > 0) {
          pointGroup.addLayer(L.circle([pt.lat, pt.lng], {
            pane: 'bubblePane',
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
      markers.forEach(m => pointGroup.addLayer(m))
    }

    pointGroup.addTo(map)
    pointLayersRef.current[idx] = pointGroup
  }

  const renderBubbleLayerForMap = (
    idx: number,
    map: L.Map,
    activeDict: DateDictionary,
    activeKey: string,
    features: ReturnType<typeof registry.getFeatures>,
    filters: ReturnType<typeof getScopeFilters>,
    activeBreaks: number[]
  ) => {
    const baseLayer = L.geoJSON(features as unknown as GeoJSON.GeoJsonObject, {
      pane: 'choroplethPane',
      style: feature => {
        const props = feature?.properties
        const { pCode, aCode, tCode } = getLocKeys(props, adminLevel)
        const inScope = isInScope(pCode, aCode, filters, tCode)
        return getChoroplethStyle(inScope, 0, '#f8fafc')
      },
    }).addTo(map)

    dataLayersRef.current[idx] = baseLayer

    let maxVal = activeBreaks.length > 0 ? activeBreaks[activeBreaks.length - 1] : 0
    if (!maxVal) {
      features.forEach(f => {
        const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
        if (!isInScope(pCode, aCode, filters, tCode)) return
        const v = getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
        if (v > maxVal) maxVal = v
      })
    }
    if (!maxVal) maxVal = 1

    const bubbleGroup = L.layerGroup([])
    features.forEach(f => {
      const { p, a, t, pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
      if (!isInScope(pCode, aCode, filters, tCode)) return

      const val = getDictValue(activeDict, activeKey, p, a, t, adminLevel, pCode, aCode, tCode)
      if (!val || val <= 0) return

      const centroid = getCentroid(f)
      if (!centroid) return

      const radius = Math.min(60, Math.max(3, Math.sqrt(val / maxVal) * 20 * bubbleScale))
      const fillColor = activeBreaks.length > 0 ? getColor(val, activeBreaks, palette, customColors) : '#4f46e5'
      const circle = L.circleMarker(centroid, {
        pane: 'bubblePane',
        radius,
        fillColor,
        color: '#ffffff',
        weight: 1.5,
        opacity: 0.9,
        fillOpacity: 0.7,
      })

      let title: string
      if (language === 'en') {
        title = p
        if (adminLevel === 'district') title = `${a}, ${p}`
        if (adminLevel === 'subdistrict') title = `${t}, ${a}, ${p}`
      } else {
        const cp = p.replace(/^(จังหวัด|จ\.)/, '').trim()
        const ca = a.replace(/^(อำเภอ|เขต|อ\.)/, '').trim()
        const ct = t.replace(/^(ตำบล|แขวง|ต\.)/, '').trim()
        title = `จ.${cp}`
        if (adminLevel === 'district') title = `อ.${ca}, ${title}`
        if (adminLevel === 'subdistrict') title = `ต.${ct}, อ.${ca}, ${title}`
      }

      circle.bindTooltip(
        `
        <div class="flex flex-col gap-0.5 font-sans">
          <div class="font-bold text-spatio-text border-b border-spatio-border pb-0.5 mb-0.5 text-[10px]">${escapeHtml(title)}</div>
          <div class="flex items-center justify-between gap-3 text-[9px]">
            <span class="text-spatio-muted">${isTh ? 'จำนวน:' : 'Count:'}</span>
            <span class="font-bold text-indigo-600 dark:text-indigo-400 font-mono">${val.toLocaleString()}</span>
          </div>
        </div>
      `,
        { sticky: true, className: 'spatio-tooltip bg-spatio-surface/90 border border-spatio-border rounded-lg p-1.5', opacity: 1 }
      )

      bubbleGroup.addLayer(circle)
    })

    bubbleGroup.addTo(map)
    pointLayersRef.current[idx] = bubbleGroup
  }

  const renderMapData = (
    idx: number,
    periodKey: string,
    targetScope: Scope,
    activeBreaks: number[],
    useCumulative: boolean
  ) => {
    const map = compareMapsRef.current[idx]
    if (!map) return

    if (pointLayersRef.current[idx]) {
      map.removeLayer(pointLayersRef.current[idx])
      delete pointLayersRef.current[idx]
    }

    const allFeatures = registry.getFeatures(adminLevel)
    if (allFeatures.length === 0) return

    const filters = getScopeFilters(targetScope)
    const scopeSig = JSON.stringify(targetScope)
    const nextChoroSig = `${adminLevel}|${geoMode}|${displayMode}|${showBoundaries ? 1 : 0}|${geoTick}|${scopeSig}`
    const canReuseChoro =
      geoMode !== 'coordinate' &&
      displayMode !== 'bubble' &&
      showBoundaries &&
      dataLayersRef.current[idx] != null &&
      choroSigRef.current[idx] === nextChoroSig

    if (!canReuseChoro && dataLayersRef.current[idx]) {
      map.removeLayer(dataLayersRef.current[idx])
      delete dataLayersRef.current[idx]
      delete choroSigRef.current[idx]
    }

    const features = canReuseChoro
      ? []
      : allFeatures.filter(f => {
          const { pCode, aCode, tCode } = getLocKeys(f.properties, adminLevel)
          return isInScope(pCode, aCode, filters, tCode)
        })

    if (!canReuseChoro && features.length === 0) {
      return
    }

    const stepIdx = periods.findIndex(p => p.key === periodKey)
    const cumStart = mode === 'areas' ? 0 : clampedStart
    const activeDict =
      useCumulative && stepIdx !== -1 ? buildCumulativeSlice(dictionary, periods, stepIdx, cumStart) : dictionary
    const activeKey = useCumulative && stepIdx !== -1 ? '__cumulative__' : periodKey
    const hideChoroValue = colorMode === 'custom' && !dataKeys.value && !!dataKeys.color

    const buildChoroTooltip = (p: string, a: string, tName: string, val: number) => {
      let title: string
      if (language === 'en') {
        title = p
        if (adminLevel === 'district') title = `${a}, ${p}`
        if (adminLevel === 'subdistrict') title = `${tName}, ${a}, ${p}`
      } else {
        const cp = p.replace(/^(จังหวัด|จ\.)/, '').trim()
        const ca = a.replace(/^(อำเภอ|เขต|อ\.)/, '').trim()
        const ct = tName.replace(/^(ตำบล|แขวง|ต\.)/, '').trim()
        title = `จ.${cp}`
        if (adminLevel === 'district') title = `อ.${ca}, ${title}`
        if (adminLevel === 'subdistrict') title = `ต.${ct}, อ.${ca}, ${title}`
      }
      const valRow = hideChoroValue
        ? ''
        : `<div class="flex items-center justify-between gap-3 text-[9px]"><span class="text-spatio-muted">${isTh ? 'จำนวน:' : 'Count:'}</span><span class="font-bold text-indigo-600 dark:text-indigo-400 font-mono">${val.toLocaleString()}</span></div>`
      return `<div class="flex flex-col gap-0.5 font-sans"><div class="font-bold text-spatio-text border-b border-spatio-border pb-0.5 mb-0.5 text-[10px]">${escapeHtml(title)}</div>${valRow}</div>`
    }

    if (geoMode === 'coordinate') {
      if (showBoundaries && !dataLayersRef.current[idx]) {
        const baseLayer = L.geoJSON(features as unknown as GeoJSON.GeoJsonObject, {
          pane: 'choroplethPane',
          style: feature => {
            const { pCode, aCode, tCode } = getLocKeys(feature?.properties, adminLevel)
            const inScope = isInScope(pCode, aCode, filters, tCode)
            return getChoroplethStyle(inScope, 0, '#f8fafc')
          },
        }).addTo(map)
        dataLayersRef.current[idx] = baseLayer
        choroSigRef.current[idx] = nextChoroSig
      }
      renderPointLayerForMap(idx, map, periodKey, targetScope, activeBreaks, useCumulative)
    } else if (!showBoundaries) {
      // Skip polygons when showBoundaries is false
    } else if (displayMode === 'bubble') {
      renderBubbleLayerForMap(idx, map, activeDict, activeKey, features, filters, activeBreaks)
    } else if (canReuseChoro) {
      dataLayersRef.current[idx].eachLayer((rawLayer: any) => {
        const props = rawLayer?.feature?.properties
        if (!props) return
        const { p, a, t: tName, pCode, aCode, tCode } = getLocKeys(props, adminLevel)
        const val = getDictValue(activeDict, activeKey, p, a, tName, adminLevel, pCode, aCode, tCode)
        const inScope = isInScope(pCode, aCode, filters, tCode)
        const directColor =
          colorMode === 'custom'
            ? getDictColor(activeDict, activeKey, p, a, tName, adminLevel, pCode, aCode, tCode)
            : null
        const valColor = activeBreaks.length > 0 ? getColor(val, activeBreaks, palette, customColors) : '#f8fafc'
        const styleKey = `${inScope ? 1 : 0}|${val}|${valColor}|${directColor ?? ''}|${showZeroAreas ? 1 : 0}`
        if (rawLayer._lastCompareStyleKey !== styleKey) {
          rawLayer._lastCompareStyleKey = styleKey
          rawLayer.setStyle(getChoroplethStyle(inScope, val, valColor, directColor))
        }
        if (inScope) {
          const tipKey = `${val}|${language}|${hideChoroValue ? 1 : 0}`
          if (rawLayer._lastCompareTipKey !== tipKey) {
            rawLayer._lastCompareTipKey = tipKey
            const html = buildChoroTooltip(p, a, tName, val)
            if (rawLayer.getTooltip()) {
              rawLayer.setTooltipContent(html)
            } else {
              rawLayer.bindTooltip(html, {
                sticky: true,
                className: 'spatio-tooltip bg-spatio-surface/90 border border-spatio-border rounded-lg p-1.5',
                opacity: 1,
              })
            }
          }
        }
      })
    } else {
      const geoJsonLayer = L.geoJSON(features as unknown as GeoJSON.GeoJsonObject, {
        pane: 'choroplethPane',
        style: feature => {
          const props = feature?.properties
          const { p, a, t: tName, pCode, aCode, tCode } = getLocKeys(props, adminLevel)
          const val = getDictValue(activeDict, activeKey, p, a, tName, adminLevel, pCode, aCode, tCode)
          const inScope = isInScope(pCode, aCode, filters, tCode)

          const directColor =
            colorMode === 'custom'
              ? getDictColor(activeDict, activeKey, p, a, tName, adminLevel, pCode, aCode, tCode)
              : null

          const valColor = activeBreaks.length > 0 ? getColor(val, activeBreaks, palette, customColors) : '#f8fafc'

          return getChoroplethStyle(inScope, val, valColor, directColor)
        },
        onEachFeature: (feature, layer: any) => {
          const props = feature.properties
          const { p, a, t: tName, pCode, aCode, tCode } = getLocKeys(props, adminLevel)
          const val = getDictValue(activeDict, activeKey, p, a, tName, adminLevel, pCode, aCode, tCode)
          const inScope = isInScope(pCode, aCode, filters, tCode)

          if (inScope) {
            layer._lastCompareTipKey = `${val}|${language}|${hideChoroValue ? 1 : 0}`
            layer.bindTooltip(
              buildChoroTooltip(p, a, tName, val),
              { sticky: true, className: 'spatio-tooltip bg-spatio-surface/90 border border-spatio-border rounded-lg p-1.5', opacity: 1 }
            )
          }
        },
      }).addTo(map)

      dataLayersRef.current[idx] = geoJsonLayer
      choroSigRef.current[idx] = nextChoroSig
    }
  }

  // Re-render comparison borders only when scope/admin/visibility/style changes (not on timeline ticks)
  useEffect(() => {
    if (!isOpen || !hasPeriods) return
    if (mode === 'time') {
      const filters = getScopeFilters(scope)
      for (let idx = 0; idx < Number(count); idx++) {
        const map = compareMapsRef.current[idx]
        if (map) renderBordersForMap(idx, map, filters)
      }
    } else {
      screenScopes.slice(0, Number(count)).forEach((item, idx) => {
        const map = compareMapsRef.current[idx]
        if (map) renderBordersForMap(idx, map, getScopeFilters(scopeItemToScope(item)))
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOpen,
    hasPeriods,
    mode,
    count,
    scope,
    screenScopes,
    showBorders,
    showBoundaries,
    showZeroAreas,
    showBaseMap,
    baseMapStyle,
    adminLevel,
    geoTick,
  ])

  // Re-render all visible comparison maps when state changes
  useEffect(() => {
    if (!isOpen || !hasPeriods) return
    if (mode === 'time') {
      selectedPeriods.slice(0, Number(count)).forEach((periodKey, idx) => {
        if (periodKey) {
          renderMapData(idx, periodKey, scope, globalBreaks, isCumulative)
        }
      })
    } else {
      screenScopes.slice(0, Number(count)).forEach((item, idx) => {
        const targetScope = scopeItemToScope(item)
        const breaks =
          areaScaleMode === 'perArea'
            ? areaBreaks.perScreenBreaks[idx] ?? []
            : areaBreaks.sharedBreaks
        renderMapData(idx, activeAreaPeriodKey, targetScope, breaks, compareCumulative)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOpen,
    hasPeriods,
    mode,
    count,
    scope,
    screenScopes,
    areaScaleMode,
    areaBreaks,
    activeAreaPeriodKey,
    compareCumulative,
    bubbleScale,
    periods,
    clampedStart,
    language,
    selectedPeriods,
    dictionary,
    palette,
    globalBreaks,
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
    displayMode,
    showBoundaries,
    customColors,
    showZeroAreas,
    adminLevel,
    isCumulative,
    geoTick,
    dataKeys,
    rawRows,
    ingestionMode,
    pointRadiusBuffer,
  ])

  const periodOptions = useMemo(() => {
    const sIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
    const eIdx = timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
    const startRange = sIdx === -1 ? 0 : sIdx
    const endRange = eIdx === -1 ? periods.length - 1 : eIdx

    return periods.map((p, idx) => ({
      value: p.key,
      label: p.label,
      disabled: idx < startRange || idx > endRange,
    }))
  }, [periods, timelineStartKey, timelineEndKey])

  // Export Compare View as PNG
  const handleExportPng = async () => {
    if (!captureRef.current || isExporting) return
    setIsExporting(true)
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready
      }
      await new Promise(resolve => setTimeout(resolve, 120))
      const dataUrl = await domToPng(captureRef.current, {
        scale: 2,
        backgroundColor: isDark ? '#0f172a' : '#f8fafc',
        filter: el => {
          if (!(el instanceof Element)) return true
          if (el.classList.contains('no-export')) return false
          if (el.classList.contains('leaflet-control-container')) return false
          return true
        },
      })
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `spatio-compare-${mode}-${Date.now()}.png`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      notify('success', isTh ? 'ส่งออกภาพเปรียบเทียบสำเร็จ' : 'Comparison PNG exported')
    } catch (err) {
      console.error('[MapCompare] Export PNG error:', err)
      notify('error', isTh ? 'ส่งออกภาพไม่สำเร็จ' : 'Failed to export PNG')
    } finally {
      setIsExporting(false)
    }
  }

  if (!isOpen) return null

  const paletteColors =
    palette === 'Custom' && customColors && customColors.length > 0
      ? customColors
      : COLOR_PALETTES[palette] ?? COLOR_PALETTES.YlOrRd

  const formatLegendBands = (breaksToRender: number[]) =>
    buildLegendBands(breaksToRender, breaksStart, paletteColors)

  const renderLegend = (breaksOverride?: number[]) => {
    const activeBreaks = breaksOverride ?? globalBreaks
    const isCoord = geoMode === 'coordinate'
    const catEntries = pointCategoryEntries

    if (isCoord) {
      if (pointStyle === 'heatmap') {
        const useCumulative = mode === 'areas' ? compareCumulative : isCumulative
        const activePeriodKey = mode === 'areas' ? activeAreaPeriodKey : (selectedPeriods[0] || periods[currentStep]?.key || '')
        const stepIdx = periods.findIndex(p => p.key === activePeriodKey)
        const sliceStart = mode === 'areas' ? 0 : (stepIdx !== -1 ? Math.min(clampedStart, stepIdx) : 0)
        const keysToUse = useCumulative && stepIdx !== -1
          ? periods.slice(sliceStart, stepIdx + 1).map(p => p.key)
          : (activePeriodKey ? [activePeriodKey] : [])
        const legendScope: Scope =
          mode === 'time'
            ? scope
            : areaScaleMode === 'global'
              ? scope
              : unionCompareScope
        const sliceData = keysToUse.length > 0
          ? getActiveCoordinatesSlice(keysToUse, legendScope)
          : []
        const overridePeriodKeys =
          mode === 'time'
            ? (useCumulative ? periods.map(p => p.key) : selectedPeriods.slice(0, Number(count)).filter(Boolean))
            : (useCumulative ? periods.map(p => p.key) : (activeAreaPeriodKey ? [activeAreaPeriodKey] : undefined))
        const kdeOut = getCoordinateKdeSurface(sliceData, {
          scope: legendScope,
          scaleScope: legendScope,
          isCumulative: useCumulative,
          startIdx: mode === 'time' && useCumulative ? clampedStart : 0,
          overridePeriodKeys,
          adminLevel,
          hasNumericVal: hasNumericPointVal,
          palette,
          customColors,
          kdeKernel,
          kdeBandwidthMode,
          kdeBandwidthKm,
          kdeScaleMode,
          kdeWeighted,
          kdeClipToScope: false,
          kdeOpacity,
          gridMaxDim: 160,
          skipRender: true,
        })
        const unit = kdeOut.weighted
          ? (isTh ? 'ราย/ตร.กม.' : 'cases/km²')
          : (isTh ? 'จุด/ตร.กม.' : 'pts/km²')
        const kernelLabel = kdeKernel === 'quartic' ? 'Quartic' : 'Gaussian'
        return (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 bg-spatio-surface border border-spatio-border rounded-xl select-none">
            <span className="text-[9px] font-bold text-spatio-muted uppercase tracking-widest pr-1 border-r border-spatio-border">
              2D KDE ({kernelLabel}, h={kdeOut.bandwidthKm.toFixed(1)} km)
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-[9px] font-mono tabular-nums text-spatio-muted">0</span>
              <div
                className="w-24 h-2.5 rounded-sm border border-spatio-border/50"
                style={{ background: `linear-gradient(to right, ${paletteColors.join(', ')})` }}
              />
              <span className="text-[9px] font-mono tabular-nums text-spatio-text font-bold">
                {kdeOut.scaleMax > 0 ? `${formatKdeDensity(kdeOut.scaleMax)} ${unit}` : `0 ${unit}`}
              </span>
            </div>
          </div>
        )
      }

      const showNumeric =
        activeBreaks.length > 0 &&
        hasNumericPointVal &&
        pointColorStrategy === 'value' &&
        (catEntries.length === 0 || pointCategoryVisual === 'shape') &&
        !(dataKeys.color && catEntries.length === 0 && colorMode === 'custom')
      if (catEntries.length === 0 && !showNumeric) return null

      const numBands = showNumeric ? formatLegendBands(activeBreaks) : []

      return (
        <div className="flex flex-wrap gap-x-3 gap-y-1.5 px-2.5 py-1.5 bg-spatio-surface border border-spatio-border rounded-xl select-none">
          <span className="text-[9px] font-bold text-spatio-muted uppercase tracking-widest self-center pr-1 border-r border-spatio-border mr-1">
            {t('info_legend')}:
          </span>
          {catEntries.map((entry, idx) => (
            <div key={`cat-${idx}`} className="flex items-center gap-1">
              <PointShapeIcon
                shape={pointCategoryVisual === 'color' ? 'circle' : entry.shape}
                color={pointCategoryVisual === 'shape' ? (hasNumericPointVal && pointColorStrategy === 'value' ? '#94a3b8' : (pointColor || '#3b82f6')) : entry.color}
                size={12}
                className="shrink-0"
              />
              <span className="text-[9px] text-spatio-text font-medium">{entry.label}</span>
            </div>
          ))}
          {numBands.map((b, idx) => (
            <div key={`num-${idx}`} className="flex items-center gap-1">
              <div className="w-3.5 h-2.5 rounded-sm shadow-inner shrink-0" style={{ background: b.color }} />
              <span className="text-[9px] text-spatio-text font-mono tabular-nums font-medium">{b.label}</span>
            </div>
          ))}
        </div>
      )
    }

    if (!showBoundaries) return null
    if (activeBreaks.length === 0 || colorMode === 'custom') return null
    if (displayMode !== 'choropleth' && displayMode !== 'bubble') return null

    const bands = formatLegendBands(activeBreaks)

    return (
      <div className="flex flex-wrap gap-x-3 gap-y-1.5 px-2.5 py-1.5 bg-spatio-surface border border-spatio-border rounded-xl select-none">
        <span className="text-[9px] font-bold text-spatio-muted uppercase tracking-widest self-center pr-1 border-r border-spatio-border mr-1">
          {t('info_legend')}:
        </span>
        {bands.map((b, idx) => (
          <div key={idx} className="flex items-center gap-1">
            <div className="w-3.5 h-2.5 rounded-sm shadow-inner shrink-0" style={{ background: b.color }} />
            <span className="text-[9px] text-spatio-text font-mono tabular-nums font-medium">{b.label}</span>
          </div>
        ))}
        {showLegendZeroRow && (
          <div className="flex items-center gap-1 border-l border-spatio-border pl-2">
            <div
              className="w-3.5 h-2.5 rounded-sm border border-spatio-border"
              style={{ backgroundColor: showZeroAreas ? '#f8fafc' : 'transparent' }}
            />
            <span className="text-[9px] text-spatio-muted">{t('info_no_data_short')}</span>
          </div>
        )}
      </div>
    )
  }

  let gridClass = 'grid-cols-2 grid-rows-1'
  if (count === 4) gridClass = 'grid-cols-2 grid-rows-2'
  else if (count === 6) gridClass = 'grid-cols-3 grid-rows-2'
  else if (count === 8) gridClass = 'grid-cols-4 grid-rows-2'
  else if (count === 12) gridClass = 'grid-cols-4 grid-rows-3'

  const layoutChoices: readonly (2 | 4 | 6 | 8 | 12)[] = mode === 'areas' ? [2, 4, 6, 8] : [2, 4, 8, 12]
  const currentPeriodObj = periods[compareStep] || periods[0]

  return (
    <div className="fixed inset-0 z-[4000] bg-spatio-bg flex flex-col font-sans select-none animate-fade-in">
      {/* Header Toolbar */}
      <header className="flex flex-wrap justify-between items-center gap-2 px-4 py-2.5 bg-spatio-surface border-b border-spatio-border shadow-xl shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-600 shadow-md">
            <Grid size={15} className="text-white" />
          </div>
          <div>
            <div className="text-xs font-bold text-spatio-text">
              {mode === 'areas'
                ? isTh
                  ? 'โหมดเปรียบเทียบต่างพื้นที่ (Side-by-Side Areas)'
                  : 'Side-by-Side Area Comparison'
                : isTh
                  ? 'โหมดเปรียบเทียบช่วงเวลาระบาด (Multi-Time)'
                  : 'Multi-Time Outbreak Comparison'}
            </div>
            <div className="text-[10px] text-spatio-muted mt-0.5">
              {isTh ? 'แสดงผล:' : 'Visualization:'}{' '}
              <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                {geoMode === 'coordinate'
                  ? isTh
                    ? `จุดพิกัด (${pointStyle === 'cluster' ? 'กลุ่มหมุด' : pointStyle === 'heatmap' ? 'ความร้อน' : 'ตามสถิติ'})`
                    : `Coordinates (${pointStyle})`
                  : isTh
                    ? `พื้นที่ (${adminLevel === 'province' ? 'จังหวัด' : adminLevel === 'district' ? 'อำเภอ' : 'ตำบล'})`
                    : `Area (${adminLevel})`}
              </span>{' '}
              |{' '}
              {mode === 'areas'
                ? isTh
                  ? syncZoom
                    ? 'ซิงค์ระดับซูม'
                    : 'อิสระทุกหน้าจอ'
                  : syncZoom
                    ? 'Sync Zoom On'
                    : 'Independent pan/zoom'
                : isTh
                  ? 'แผนที่ฐานซิงโครไนซ์แล้ว'
                  : 'Synchronized base maps'}
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="flex items-center bg-spatio-bg p-0.5 rounded-lg border border-spatio-border ml-2">
            <button
              type="button"
              disabled={isStatic}
              onClick={() => handleModeSwitch('time')}
              className={clsx(
                'flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                mode === 'time'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-spatio-muted hover:text-spatio-text'
              )}
              title={isStatic ? (isTh ? 'ต้องมีอย่างน้อย 2 ช่วงเวลา' : 'Requires >= 2 time periods') : undefined}
            >
              <Clock size={11} />
              <span>{isTh ? 'เทียบต่างเวลา' : 'Compare Time'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('areas')}
              className={clsx(
                'flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition-all cursor-pointer',
                mode === 'areas'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-spatio-muted hover:text-spatio-text'
              )}
            >
              <MapIcon size={11} />
              <span>{isTh ? 'เทียบต่างพื้นที่' : 'Compare Areas'}</span>
            </button>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Areas mode extra controls: Scale mode & Sync Zoom */}
          {mode === 'areas' && (
            <>
              <div className="flex items-center gap-0.5 p-0.5 bg-spatio-bg border border-spatio-border rounded-lg">
                <button
                  type="button"
                  onClick={() => setAreaScaleMode('global')}
                  className={clsx(
                    'flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold transition-all cursor-pointer',
                    areaScaleMode === 'global'
                      ? 'bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/40'
                      : 'text-spatio-muted hover:text-spatio-text border border-transparent'
                  )}
                  title={isTh ? 'ใช้ช่วงสีเดียวกับแผนที่หลัก (นิ่งตลอดเวลาและเทียบตรงตามเกณฑ์หลัก)' : 'Use main map color scale (fixed across timeline)'}
                >
                  <Globe size={11} />
                  <span>{isTh ? 'ตามหน้าหลัก' : 'Global'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAreaScaleMode('shared')}
                  className={clsx(
                    'flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold transition-all cursor-pointer',
                    areaScaleMode === 'shared'
                      ? 'bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/40'
                      : 'text-spatio-muted hover:text-spatio-text border border-transparent'
                  )}
                  title={isTh ? 'คำนวณช่วงสีร่วมจากทุกช่วงเวลาเฉพาะพื้นที่ที่เทียบ' : 'Unified scale across all periods for compared areas'}
                >
                  <Layers size={11} />
                  <span>{isTh ? 'สเกลร่วม' : 'Areas'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAreaScaleMode('perArea')}
                  className={clsx(
                    'px-2 py-1 rounded text-[10px] font-bold transition-all cursor-pointer',
                    areaScaleMode === 'perArea'
                      ? 'bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/40'
                      : 'text-spatio-muted hover:text-spatio-text border border-transparent'
                  )}
                  title={isTh ? 'คำนวณช่วงสีจากทุกช่วงเวลาแยกอิสระรายจอ' : 'Independent all-periods scale per screen'}
                >
                  {isTh ? 'แยกจอ' : 'Per-Area'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSyncZoom(z => !z)}
                className={clsx(
                  'flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold transition-all cursor-pointer',
                  syncZoom
                    ? 'bg-emerald-600/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                    : 'bg-spatio-surface border-spatio-border text-spatio-muted hover:text-spatio-text'
                )}
                title={isTh ? 'ล็อกระดับซูมให้เปลี่ยนพร้อมกัน (คงจุดศูนย์กลางแต่ละพื้นที่)' : 'Sync zoom level across screens'}
              >
                {syncZoom ? <Lock size={11} /> : <Unlock size={11} />}
                <span>{isTh ? 'ซิงค์ซูม' : 'Sync Zoom'}</span>
              </button>
            </>
          )}

          {/* Layout buttons */}
          <div className="flex items-center gap-1 p-0.5 bg-spatio-bg border border-spatio-border rounded-lg shadow-inner">
            {layoutChoices.map(num => (
              <button
                key={num}
                type="button"
                onClick={() => handleLayoutChange(num)}
                className={clsx(
                  'px-2 py-1 rounded text-[10px] font-bold transition-all cursor-pointer',
                  count === num
                    ? 'bg-indigo-600/25 border border-indigo-500/40 text-indigo-600 dark:text-indigo-400 shadow-md'
                    : 'text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface border border-transparent'
                )}
              >
                {isTh ? `${num} จอ` : `${num} Screens`}
              </button>
            ))}
          </div>

          {/* Export PNG */}
          <button
            type="button"
            disabled={isExporting}
            onClick={handleExportPng}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-[11px] font-bold shadow-md transition-all cursor-pointer disabled:opacity-50"
          >
            {isExporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            <span>{isTh ? 'ส่งออก PNG' : 'Export PNG'}</span>
          </button>

          {/* Exit */}
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-spatio-surface hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400 border border-spatio-border hover:border-red-500/30 rounded-xl text-xs font-semibold text-spatio-text transition-all cursor-pointer active:scale-95"
          >
            <X size={14} />
            <span>{isTh ? 'ออก' : 'Exit'}</span>
          </button>
        </div>
      </header>

      {/* Capture Area: Legend strip + Grid */}
      <div id="spatio-compare-capture" ref={captureRef} className="flex-1 flex flex-col min-h-0 bg-spatio-bg">
        {/* Shared Legend & Period Banner Strip (fixed min-h prevents layout shift) */}
        {(mode === 'time' || areaScaleMode !== 'perArea' || (!isStatic && mode === 'areas')) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2 min-h-[38px] shrink-0">
            {mode === 'areas' && currentPeriodObj && (
              <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-spatio-surface border border-spatio-border text-[10px] font-bold text-spatio-text">
                <Clock size={12} className="text-indigo-500" />
                <span className="tabular-nums">{currentPeriodObj.label}</span>
                {compareCumulative && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[9px]">
                    {isTh ? 'Σ สะสม' : 'Σ Cumulative'}
                  </span>
                )}
              </div>
            )}

            {(mode === 'time' || areaScaleMode !== 'perArea') && (
              <div className="ml-auto">
                {renderLegend(mode === 'areas' ? areaBreaks.sharedBreaks : globalBreaks)}
              </div>
            )}
          </div>
        )}

        {/* Grid Container */}
        <main className={clsx('flex-1 grid gap-2 p-2 min-h-0 overflow-hidden', gridClass)}>
          {Array.from({ length: count }).map((_, idx) => {
            const currentVal = selectedPeriods[idx] || ''
            const screenItem: ScopeItem = screenScopes[idx] || {
              id: `slot-${idx}`,
              region: 'all',
              province: FALLBACK_PROVINCES[idx % FALLBACK_PROVINCES.length],
              district: 'all',
              subdistrict: 'all',
              color: AREA_COMPARE_PALETTE[idx % AREA_COMPARE_PALETTE.length],
            }
            const stats = screenStats[idx] ?? { sum: 0, max: 0, pointsCount: 0 }
            const perBreaks = areaBreaks.perScreenBreaks[idx] ?? []
            const perBands = areaScaleMode === 'perArea' ? formatLegendBands(perBreaks) : []

            return (
              <div
                key={idx}
                className="relative w-full h-full rounded-xl border border-spatio-border bg-spatio-bg shadow-inner flex flex-col"
              >
                {/* Permanent Leaflet Map Wrapper (never unmounts when switching Time <-> Areas) */}
                <div key="map-wrap" className="absolute inset-0 rounded-xl overflow-hidden">
                  <div id={`compare-map-${idx}`} className="w-full h-full relative" />
                </div>

                {mode === 'time' ? (
                  <div className="absolute top-2 left-2 z-[1000] p-1 rounded-lg bg-spatio-surface/90 border border-spatio-border backdrop-blur-md flex items-center gap-1 max-w-[210px] shadow-lg">
                    <span className="text-[9px] text-spatio-muted px-1 font-bold">
                      {isTh ? `จอที่ ${idx + 1}` : `Screen ${idx + 1}`}
                    </span>
                    <select
                      value={currentVal}
                      onChange={e => {
                        const newKeys = [...selectedPeriods]
                        newKeys[idx] = e.target.value
                        setSelectedPeriods(newKeys)
                      }}
                      className="bg-spatio-surface text-spatio-text text-[10px] font-bold focus:outline-none cursor-pointer pr-1"
                    >
                      <option value="" disabled className="bg-white dark:bg-slate-900 text-black dark:text-white">
                        {isTh ? 'เลือกช่วงเวลา' : 'Select period'}
                      </option>
                      {periodOptions.map(opt => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          disabled={opt.disabled}
                          className="bg-white dark:bg-slate-900 text-black dark:text-white disabled:opacity-40"
                        >
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <>
                    {/* Top-Left Area Selector + Re-fit */}
                    <div className="absolute top-2 left-2 z-[1100]">
                      <AreaPickerPopover
                        value={screenItem}
                        language={language}
                        screenIndex={idx}
                        onChange={next => {
                          pendingFitScreenRef.current = idx
                          setScreenScopes(prev => {
                            const copy = [...prev]
                            copy[idx] = next
                            return copy
                          })
                          if (fitTimersRef.current[idx]) clearTimeout(fitTimersRef.current[idx])
                          fitTimersRef.current[idx] = setTimeout(() => {
                            delete fitTimersRef.current[idx]
                            fitScreenBounds(idx, next)
                          }, 60)
                        }}
                        onFit={() => fitScreenBounds(idx, screenItem)}
                      />
                    </div>

                    {/* Bottom-Left KPI Badge */}
                    <div className="absolute bottom-2 left-2 z-[1000] px-2 py-1 rounded-lg bg-spatio-surface/90 border border-spatio-border backdrop-blur-md shadow-md text-[9.5px] flex items-center gap-2.5">
                      <span className="font-bold text-spatio-text truncate max-w-[110px]">
                        {formatScopeItemLabel(screenItem, language)}
                      </span>
                      <span className="text-spatio-muted">
                        {isTh ? 'รวม' : 'Sum'}:{' '}
                        <strong className="text-indigo-600 dark:text-indigo-400 font-mono tabular-nums">
                          {stats.sum.toLocaleString()}
                        </strong>
                      </span>
                      <span className="text-spatio-muted">
                        {isTh ? 'สูงสุด' : 'Max'}:{' '}
                        <strong className="text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                          {stats.max.toLocaleString()}
                        </strong>
                      </span>
                      {geoMode === 'coordinate' && (
                        <span className="text-spatio-muted">
                          {isTh ? 'จุด' : 'Pts'}:{' '}
                          <strong className="font-mono tabular-nums text-spatio-text">{stats.pointsCount.toLocaleString()}</strong>
                        </span>
                      )}
                    </div>

                    {/* Bottom-Right Mini Legend when Per-Area Scale is active */}
                    {areaScaleMode === 'perArea' && (() => {
                      if (geoMode === 'coordinate' && pointStyle === 'heatmap') {
                        const sIdx = periods.findIndex(p => p.key === activeAreaPeriodKey)
                        const areaKeys = compareCumulative && sIdx !== -1
                          ? periods.slice(0, sIdx + 1).map(p => p.key)
                          : (activeAreaPeriodKey ? [activeAreaPeriodKey] : [])
                        const tScope = scopeItemToScope(screenItem)
                        const areaSlice = areaKeys.length > 0 ? getActiveCoordinatesSlice(areaKeys, tScope) : []
                        const kdeMini = getCoordinateKdeSurface(areaSlice, {
                          scope: tScope,
                          scaleScope: tScope,
                          isCumulative: compareCumulative,
                          startIdx: 0,
                          overridePeriodKeys: compareCumulative ? periods.map(p => p.key) : (activeAreaPeriodKey ? [activeAreaPeriodKey] : undefined),
                          adminLevel,
                          hasNumericVal: hasNumericPointVal,
                          palette,
                          customColors,
                          kdeKernel,
                          kdeBandwidthMode,
                          kdeBandwidthKm,
                          kdeScaleMode,
                          kdeWeighted,
                          kdeClipToScope: false,
                          kdeOpacity,
                          gridMaxDim: 160,
                          skipRender: true,
                        })
                        if (kdeMini.scaleMax <= 0) return null
                        const unit = kdeMini.weighted ? (isTh ? 'ราย/ตร.กม.' : 'cases/km²') : (isTh ? 'จุด/ตร.กม.' : 'pts/km²')
                        return (
                          <div className="absolute bottom-2 right-2 z-[1000] px-1.5 py-1 rounded-lg bg-spatio-surface/90 border border-spatio-border backdrop-blur-md shadow-md flex flex-col gap-0.5 max-w-[150px]">
                            <div
                              className="w-20 h-2 rounded-sm border border-spatio-border/50"
                              style={{ background: `linear-gradient(to right, ${paletteColors.join(', ')})` }}
                            />
                            <div className="flex justify-between text-[7.5px] font-mono tabular-nums text-spatio-text">
                              <span>0</span>
                              <span className="font-bold">{formatKdeDensity(kdeMini.scaleMax)} {unit}</span>
                            </div>
                          </div>
                        )
                      }
                      const showMiniNumeric = geoMode === 'coordinate'
                        ? (
                            pointStyle !== 'heatmap' &&
                            hasNumericPointVal &&
                            pointColorStrategy === 'value' &&
                            (pointCategoryEntries.length === 0 || pointCategoryVisual === 'shape') &&
                            !(dataKeys.color && pointCategoryEntries.length === 0 && colorMode === 'custom')
                          )
                        : (showBoundaries && colorMode !== 'custom' && (displayMode === 'choropleth' || displayMode === 'bubble'))
                      if (!showMiniNumeric || perBands.length === 0) return null
                      return (
                        <div className="absolute bottom-2 right-2 z-[1000] px-1.5 py-1 rounded-lg bg-spatio-surface/90 border border-spatio-border backdrop-blur-md shadow-md flex flex-col gap-0.5 max-w-[150px]">
                          {perBands.map((b, bIdx) => (
                            <div key={bIdx} className="flex items-center gap-1 text-[8px] text-spatio-text leading-tight">
                              <span className="w-2.5 h-2 rounded-sm shrink-0" style={{ backgroundColor: b.color }} />
                              <span className="font-mono tabular-nums truncate">{b.label}</span>
                            </div>
                          ))}
                        </div>
                      )
                    })()}
                  </>
                )}
              </div>
            )
          })}
        </main>
      </div>

      {/* Synced Bottom Timeline Player Bar (Compare Areas mode with >1 period) */}
      {mode === 'areas' && periods.length > 1 && (
        <footer className="px-4 py-2 bg-spatio-surface border-t border-spatio-border flex flex-wrap items-center gap-3 shrink-0 shadow-lg">
          {/* Play / Step Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setIsComparePlaying(false)
                setCompareStep(s => (s - 1 + periods.length) % periods.length)
              }}
              className="p-1.5 rounded-lg bg-spatio-bg border border-spatio-border text-spatio-text hover:text-indigo-500 cursor-pointer"
              title={isTh ? 'ก่อนหน้า' : 'Previous'}
            >
              <SkipBack size={13} />
            </button>
            <button
              type="button"
              onClick={() => setIsComparePlaying(p => !p)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer shadow"
            >
              {isComparePlaying ? <Pause size={13} /> : <Play size={13} />}
              <span>{isComparePlaying ? (isTh ? 'หยุด' : 'Pause') : (isTh ? 'เล่น' : 'Play')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsComparePlaying(false)
                setCompareStep(s => (s + 1) % periods.length)
              }}
              className="p-1.5 rounded-lg bg-spatio-bg border border-spatio-border text-spatio-text hover:text-indigo-500 cursor-pointer"
              title={isTh ? 'ถัดไป' : 'Next'}
            >
              <SkipForward size={13} />
            </button>
          </div>

          {/* Scrubber Slider */}
          <div className="flex-1 min-w-[160px] flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={Math.max(0, periods.length - 1)}
              value={compareStep}
              onChange={e => {
                setIsComparePlaying(false)
                setCompareStep(Number(e.target.value))
              }}
              className="flex-1 accent-indigo-600 cursor-pointer"
            />
            <span className="text-[10px] font-mono text-spatio-muted w-14 text-right">
              {compareStep + 1} / {periods.length}
            </span>
          </div>

          {/* Period Select */}
          <select
            value={activeAreaPeriodKey}
            onChange={e => {
              setIsComparePlaying(false)
              const idx = periods.findIndex(p => p.key === e.target.value)
              if (idx !== -1) setCompareStep(idx)
            }}
            className="rounded-lg px-2 py-1 bg-spatio-bg border border-spatio-border text-[11px] font-bold text-spatio-text focus:outline-none focus:border-indigo-500 cursor-pointer"
          >
            {periods.map(p => (
              <option key={p.key} value={p.key} className="bg-white dark:bg-slate-900 text-black dark:text-white">
                {p.label}
              </option>
            ))}
          </select>

          {/* Speed Selector */}
          <div className="flex items-center gap-0.5 p-0.5 bg-spatio-bg border border-spatio-border rounded-lg">
            {([0.5, 1, 2] as const).map(spd => (
              <button
                key={spd}
                type="button"
                onClick={() => setCompareSpeed(spd)}
                className={clsx(
                  'px-1.5 py-0.5 rounded text-[10px] font-bold font-mono cursor-pointer transition-colors',
                  compareSpeed === spd
                    ? 'bg-indigo-600 text-white'
                    : 'text-spatio-muted hover:text-spatio-text'
                )}
              >
                {spd}x
              </button>
            ))}
          </div>

          {/* Cumulative Toggle */}
          <button
            type="button"
            onClick={() => setCompareCumulative(c => !c)}
            className={clsx(
              'px-2.5 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-all',
                compareCumulative
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400'
                  : 'bg-spatio-bg border-spatio-border text-spatio-muted hover:text-spatio-text'
            )}
          >
            {isTh ? 'Σ สะสม' : 'Σ Cumulative'}
          </button>
        </footer>
      )}
    </div>
  )
}
