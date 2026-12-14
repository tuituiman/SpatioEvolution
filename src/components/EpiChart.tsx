import React, { useState, useMemo, useRef, useEffect, useCallback, useId, memo } from 'react'
import { flushSync } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, type ChartWidgetConfig } from '../store/useAppStore'
import { ZoomIn, ZoomOut, Maximize2, Trash2 } from 'lucide-react'
import { getScopeFilters } from '../map/layerUtils'
import { isPointInScope } from '../data/healthZones'
import { formatScopeItemLabel, resolveChartAreas, scopeItemToScope } from '../utils/scopeHelpers'
import type { Scope, DateDictionary } from '../types'
import { registry } from '../data/registry'
import { parseDate, toDateKey } from '../data/dateParser'
import { useTranslation } from '../hooks/useTranslation'
import { clsx } from 'clsx'

const MONTHS_FULL_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const MONTHS_SHORT_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const MONTHS_FULL_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTHS_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const EpiChart: React.FC<{ isExportPreview?: boolean; config?: ChartWidgetConfig; widgetId?: string }> = memo(({ isExportPreview = false, config, widgetId: _widgetId }) => {
  void _widgetId
  const rawUid = useId()
  const gradUid = rawUid.replace(/:/g, '')
  const { language } = useTranslation()
  const [geoTick, setGeoTick] = useState(0)
  useEffect(() => {
    const onGeoLoad = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(onGeoLoad)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(onGeoLoad)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])
  // Resolved config values (with defaults)
  const barColor = config?.barColor ?? '#4f46e5'
  const barActiveColor = config?.barActiveColor ?? '#a855f7'
  const peakColor = config?.peakColor ?? '#fbbf24'
  const showGrid = config?.showGrid ?? true
  const showMaxMarker = config?.showMaxMarker ?? true
  const showNowMarker = config?.showNowMarker ?? true
  const maxLabelFormat = config?.maxLabelFormat ?? 'label'
  const legendPosition = config?.legendPosition ?? 'top'
  const legendAlign = config?.legendAlign ?? 'left'

  const {
    periods,
    dictionary,
    groupingMode,
    selectedPeriods,
    togglePeriodSelection,
    clearPeriodSelection,
    setSelectedPeriods,
    scope,
    geoMode,
    rawRows,
    dataKeys,
    currentStep,
    adminLevel,
    theme,
    canvasSettings,
    isCumulative,
    epiCurveMode,
    setEpiCurveMode,
    timelineStartKey,
    timelineEndKey,
    cropChartToRange,
    setCropChartToRange,
    epiCompareMode,
    setEpiCompareMode,
    canvasScopeSig,
  } = useAppStore(useShallow(s => ({
    periods: s.periods,
    dictionary: s.dictionary,
    groupingMode: s.groupingMode,
    selectedPeriods: s.selectedPeriods,
    togglePeriodSelection: s.togglePeriodSelection,
    clearPeriodSelection: s.clearPeriodSelection,
    setSelectedPeriods: s.setSelectedPeriods,
    scope: s.scope,
    geoMode: s.geoMode,
    rawRows: s.rawRows,
    dataKeys: s.dataKeys,
    currentStep: s.currentStep,
    adminLevel: s.adminLevel,
    theme: s.theme,
    canvasSettings: s.canvasSettings,
    isCumulative: s.isCumulative,
    epiCurveMode: s.epiCurveMode,
    setEpiCurveMode: s.setEpiCurveMode,
    timelineStartKey: s.timelineStartKey,
    timelineEndKey: s.timelineEndKey,
    cropChartToRange: s.cropChartToRange,
    setCropChartToRange: s.setCropChartToRange,
    epiCompareMode: s.epiCompareMode,
    setEpiCompareMode: s.setEpiCompareMode,
    canvasScopeSig: isExportPreview
      ? s.canvasWidgets
          .filter(w => w.type === 'map')
          .map(w => {
            const c = s.widgetConfigs[w.id] as { customScope?: Scope | null } | undefined
            return `${w.id}:${JSON.stringify(c?.customScope ?? null)}`
          })
          .join(';')
      : '',
  })))

  const effectiveEpiCurveMode = config?.cumulativeMode ?? epiCurveMode
  const defaultYAxisLabel = language === 'th'
    ? (isCumulative && effectiveEpiCurveMode === 'cumulative' ? 'จำนวนสะสม' : 'จำนวนราย')
    : (isCumulative && effectiveEpiCurveMode === 'cumulative' ? 'Cumulative Cases' : 'Cases')
  const yAxisLabel = config?.yAxisLabel ?? defaultYAxisLabel
  const xAxisLabel = config?.xAxisLabel ?? ''
  const axisFontSize = config?.fontSize ?? 9



  const startIdx = useMemo(() => {
    const idx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
    return idx === -1 ? 0 : idx
  }, [periods, timelineStartKey])

  const endIdx = useMemo(() => {
    const idx = timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
    return idx === -1 ? periods.length - 1 : idx
  }, [periods, timelineEndKey])

  const [isSystemDark, setIsSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setIsSystemDark(e.matches)
    setIsSystemDark(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])
  const isDark = isExportPreview
    ? canvasSettings.theme === 'dark'
    : theme === 'dark' || (theme === 'system' && isSystemDark)
  const textColor = config?.textColor ?? (isDark ? '#cbd5e1' : '#334155')
  const mutedColor = config?.textColor ?? (isDark ? '#94a3b8' : '#64748b')
  const gridColor = config?.gridColor ?? (isDark ? '#334155' : '#e2e8f0')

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

  const [zoom, setZoom] = useState<number>(1.0)
  const [explorerChartOverride, setExplorerChartOverride] = useState<'line' | 'bar' | null>(null)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [containerWidth, setContainerWidth] = useState<number>(600)
  const [containerHeight, setContainerHeight] = useState<number>(260)
  const [tooltip, setTooltip] = useState<{
    label: string
    val: number
    x: number
    y: number
    items?: { label: string; color: string; val: number }[]
  } | null>(null)

  // Drag Selection States
  const [dragStart, setDragStart] = useState<number | null>(null)
  const [dragCurrent, setDragCurrent] = useState<number | null>(null)
  const justDragged = useRef(false)
  const svgRef = useRef<SVGSVGElement>(null)

  const scrollWrapperRef = useRef<HTMLDivElement>(null)
  const hasPeriods = periods.length > 0

  const paddingLeftConfig = config?.paddingLeft ?? 60
  const paddingBottomConfig = config?.paddingBottom ?? 80
  const paddingTopConfig = config?.paddingTop ?? 35

  const rawPaddingBottom = isExportPreview ? Math.max(44, paddingBottomConfig - 24) : paddingBottomConfig
  const rawPaddingTop = isExportPreview ? Math.max(20, paddingTopConfig - 12) : paddingTopConfig
  const availH = Math.max(70, containerHeight)
  const paddingLeft = isExportPreview ? Math.max(40, paddingLeftConfig - 10) : paddingLeftConfig
  const paddingBottom = isExportPreview
    ? Math.min(rawPaddingBottom, Math.max(34, Math.floor(availH * 0.42)))
    : rawPaddingBottom
  const paddingTop = isExportPreview
    ? Math.min(rawPaddingTop, Math.max(16, Math.floor(availH * 0.2)))
    : rawPaddingTop
  const paddingRight = isExportPreview ? 20 : 30

  const paddingLeftRef = useRef(paddingLeft)
  useEffect(() => {
    paddingLeftRef.current = paddingLeft
  }, [paddingLeft])

  // Ref to track current zoom value inside wheel listener
  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  // Track scrollable container width dynamically
  useEffect(() => {
    const el = scrollWrapperRef.current
    if (!el) return

    // Set initial content-box dimensions (subtract p-2 = 16px)
    setContainerWidth(Math.max(80, el.clientWidth - 16))
    setContainerHeight(Math.max(60, el.clientHeight - 16))

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width)
        setContainerHeight(entry.contentRect.height)
      }
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [hasPeriods])

  // 1. Zoom Anchor calculation in Wheel Event (Fully Synchronous using flushSync)
  useEffect(() => {
    const el = scrollWrapperRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      // If Ctrl key is pressed (matches trackpad pinch-to-zoom or Ctrl+Wheel)
      if (e.ctrlKey) {
        e.preventDefault()

        const canvasEl = el.firstElementChild as HTMLElement
        if (!canvasEl) return

        const canvasRect = canvasEl.getBoundingClientRect()

        // Exact horizontal position of the mouse relative to the start of the scrollable content canvas
        const mouseXInContent = e.clientX - canvasRect.left

        const oldZoom = zoomRef.current
        const scaleFactor = e.deltaY < 0 ? 0.08 : -0.08
        const newZoom = Math.max(0.5, Math.min(10.0, oldZoom + scaleFactor))
        if (newZoom === oldZoom) return

        // Force synchronous DOM render so that clientWidth and scrollable area update immediately
        flushSync(() => {
          setZoom(newZoom)
        })

        // Calculate the expanded target coordinate of the point under the mouse
        const curPaddingLeft = paddingLeftRef.current
        const oldChartX = mouseXInContent - curPaddingLeft
        const newChartX = oldChartX * (newZoom / oldZoom)
        const newContentX = newChartX + curPaddingLeft

        // Adjust scroll position synchronously to freeze the point under the mouse
        const scrollDiff = newContentX - mouseXInContent
        el.scrollLeft += scrollDiff
      }
    }

    // Must be passive: false to allow e.preventDefault() to block browser-level page zoom
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [hasPeriods])

  // 1.5 Pre-compute active areas & union scope for this chart (supports auto-canvas, linked-map, custom-areas, global)
  const { areas: activeAreas, combinedScope: effectiveChartScope, autoMulti: hasMultiMapAreas } = useMemo(() => {
    void canvasScopeSig
    const { canvasWidgets, widgetConfigs } = useAppStore.getState()
    return resolveChartAreas({
      dataSourceMode: config?.dataSourceMode,
      linkedMapId: config?.linkedMapId,
      customAreas: config?.customAreas,
      globalScope: scope,
      canvasWidgets,
      widgetConfigs,
      isExportPreview,
    })
  }, [config?.dataSourceMode, config?.linkedMapId, config?.customAreas, scope, canvasScopeSig, isExportPreview])

  const isMultiCompare =
    config?.compareMode === 'combined'
      ? false
      : config?.compareMode === 'compare'
        ? activeAreas.length > 1
        : activeAreas.length > 1 && (epiCompareMode === 'compare' || hasMultiMapAreas)

  const chartType = isExportPreview
    ? (config?.chartType ?? (isMultiCompare ? 'line' : 'bar'))
    : (explorerChartOverride ?? (isMultiCompare ? 'line' : 'bar'))

  const rangeStart = Math.min(startIdx, endIdx)
  const rangeEnd = Math.max(startIdx, endIdx)

  const parsedCoordEvents = useMemo(() => {
    if (geoMode !== 'coordinate' || rawRows.length === 0 || !dataKeys.lat || !dataKeys.lng) {
      return null
    }
    const hasDateCol = !!dataKeys.date
    const hasValCol = !!dataKeys.value
    const isStatic = periods.length === 1 && periods[0]?.key === '__static__'
    const isWide = !hasDateCol && !isStatic

    return rawRows.map((row) => {
      const lat = parseFloat(String(row[dataKeys.lat] ?? '').trim())
      const lng = parseFloat(String(row[dataKeys.lng] ?? '').trim())
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null

      if (isWide) {
        const wideVals: Array<{ key: string; val: number }> = []
        for (let i = 0; i < periods.length; i++) {
          const pk = periods[i].key
          const rawVal = row[pk]
          if (rawVal === undefined || rawVal === null || rawVal === '') continue
          const parsed = parseFloat(String(rawVal).replace(/,/g, '').trim())
          if (!isNaN(parsed) && parsed > 0) wideVals.push({ key: pk, val: parsed })
        }
        return { lat, lng, isWide: true as const, wideVals }
      }

      let periodKey = '__static__'
      if (hasDateCol) {
        const parsedDate = parseDate(row[dataKeys.date] as string | number | Date | null | undefined, groupingMode)
        if (!parsedDate || isNaN(parsedDate.getTime())) return null
        periodKey = toDateKey(parsedDate, groupingMode)
      }
      let weight = 1
      if (hasValCol) {
        const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
        weight = isNaN(parsed) ? 0 : parsed
      }
      if (weight <= 0) return null
      return { lat, lng, isWide: false as const, periodKey, weight }
    })
  }, [rawRows, dataKeys.lat, dataKeys.lng, dataKeys.date, dataKeys.value, geoMode, periods, groupingMode])

  const rowInScope = useMemo(() => {
    void geoTick
    if (!parsedCoordEvents || parsedCoordEvents.length === 0) return []
    return parsedCoordEvents.map((pt) => (pt ? isPointInScope(pt.lat, pt.lng, effectiveChartScope) : false))
  }, [parsedCoordEvents, effectiveChartScope, geoTick])

  const computeSeriesForScope = useCallback((
    targetScope: Scope,
    targetRowInScope: boolean[]
  ) => {
    const labels: string[] = []
    const values: number[] = []
    const keys: string[] = []

    if (geoMode === 'coordinate' && parsedCoordEvents && parsedCoordEvents.length > 0) {
      const periodCounts = new Map<string, number>()
      periods.forEach(p => {
        labels.push(p.label)
        keys.push(p.key)
        periodCounts.set(p.key, 0)
      })

      for (let idx = 0; idx < parsedCoordEvents.length; idx++) {
        if (!targetRowInScope[idx]) continue
        const ev = parsedCoordEvents[idx]
        if (!ev) continue
        if (ev.isWide) {
          for (let j = 0; j < ev.wideVals.length; j++) {
            const { key, val } = ev.wideVals[j]
            periodCounts.set(key, (periodCounts.get(key) || 0) + val)
          }
        } else {
          periodCounts.set(ev.periodKey, (periodCounts.get(ev.periodKey) || 0) + ev.weight)
        }
      }

      periods.forEach(p => {
        values.push(periodCounts.get(p.key) || 0)
      })
    } else {
      const { rules } = getScopeFilters(targetScope)

      const sumSubdistricts = (distData: { subdistricts?: Record<string, number> }): number =>
        Object.values(distData.subdistricts ?? {}).reduce<number>(
          (ss, v) => ss + (typeof v === 'number' ? v : 0), 0
        )

      const sumProvince = (provData: { _total?: number; districts?: Record<string, { _total?: number; subdistricts?: Record<string, number> }> }): number => {
        if (adminLevel === 'province') return provData._total || 0
        if (adminLevel === 'district') {
          return Object.values(provData.districts ?? {}).reduce<number>((s, d) => s + (d._total || 0), 0)
        }
        return Object.values(provData.districts ?? {}).reduce<number>((s, d) => s + sumSubdistricts(d), 0)
      }

      periods.forEach(p => {
        labels.push(p.label)
        const slice = (dictionary as DateDictionary)[p.key] ?? {}
        let periodTotal = 0

        if (!rules) {
          for (const provData of Object.values(slice)) {
            periodTotal += sumProvince(provData)
          }
        } else {
          for (const [pCode, provData] of Object.entries(slice)) {
            const pRules = rules.filter(r => r.pCodes === null || r.pCodes.has(pCode))
            if (pRules.length === 0) continue

            if (pRules.some(r => !r.aCode)) {
              periodTotal += sumProvince(provData)
              continue
            }

            for (const [aCode, distData] of Object.entries(provData.districts ?? {})) {
              const dRules = pRules.filter(r => r.aCode === aCode)
              if (dRules.length === 0) continue

              if (dRules.some(r => !r.tCode)) {
                periodTotal += adminLevel === 'subdistrict' ? sumSubdistricts(distData) : (distData._total || 0)
              } else {
                const tCodes = new Set(dRules.map(r => r.tCode!).filter(Boolean))
                for (const tCode of tCodes) {
                  const subVal = distData.subdistricts?.[tCode]
                  periodTotal += typeof subVal === 'number' ? subVal : 0
                }
              }
            }
          }
        }

        values.push(periodTotal)
        keys.push(p.key)
      })
    }

    const sIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
    const eIdx = timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
    const validStart = sIdx === -1 ? 0 : sIdx
    const validEnd = eIdx === -1 ? periods.length - 1 : eIdx

    const shouldAccumulate = isCumulative && effectiveEpiCurveMode === 'cumulative'
    const finalValues = shouldAccumulate
      ? values.reduce<number[]>((acc, val, idx) => {
          if (idx < validStart) {
            acc.push(0)
          } else {
            const prev = idx > validStart ? acc[idx - 1] : 0
            acc.push(prev + val)
          }
          return acc
        }, [])
      : values

    let labelsToUse = labels
    let valuesToUse = finalValues
    let keysToUse = keys

    if (cropChartToRange && (timelineStartKey || timelineEndKey)) {
      labelsToUse = labels.slice(validStart, validEnd + 1)
      valuesToUse = finalValues.slice(validStart, validEnd + 1)
      keysToUse = keys.slice(validStart, validEnd + 1)
    }

    let maxVal = 1
    for (let i = 0; i < valuesToUse.length; i++) {
      if (valuesToUse[i] > maxVal) maxVal = valuesToUse[i]
    }
    return { labels: labelsToUse, values: valuesToUse, keys: keysToUse, maxVal }
  }, [periods, dictionary, geoMode, parsedCoordEvents, adminLevel, isCumulative, effectiveEpiCurveMode, cropChartToRange, timelineStartKey, timelineEndKey])

  // 2. Prepare data (Combined / Single for effectiveChartScope)
  const chartData = useMemo(
    () => computeSeriesForScope(effectiveChartScope, rowInScope),
    [computeSeriesForScope, effectiveChartScope, rowInScope]
  )

  // 2.5 Prepare multi-line series when Compare mode is active with >1 area
  const compareSeriesData = useMemo(() => {
    void geoTick
    if (!isMultiCompare) return []
    return activeAreas.map((area) => {
      const targetScope = scopeItemToScope(area)
      const areaRowFlags = geoMode === 'coordinate' && parsedCoordEvents && parsedCoordEvents.length > 0
        ? parsedCoordEvents.map((pt) => (pt ? isPointInScope(pt.lat, pt.lng, targetScope) : false))
        : []
      const series = computeSeriesForScope(targetScope, areaRowFlags)
      return {
        id: area.id,
        label: formatScopeItemLabel(area, language),
        color: config?.seriesColors?.[area.id] || area.color,
        values: series.values,
      }
    })
  }, [isMultiCompare, activeAreas, geoMode, parsedCoordEvents, computeSeriesForScope, language, geoTick, config?.seriesColors])

  const effectiveMaxVal = useMemo(() => {
    if (!isMultiCompare || compareSeriesData.length === 0) return chartData.maxVal
    let m = 1
    for (const s of compareSeriesData) {
      for (const v of s.values) {
        if (v > m) m = v
      }
    }
    return m
  }, [isMultiCompare, compareSeriesData, chartData.maxVal])

  // Width and height settings (computed unconditionally so drag effect can precede early return)
  const activeZoom = isExportPreview ? 1.0 : zoom

  const minBarSpace = 3
  const chartW = Math.max(
    40,
    Math.max(containerWidth, 100) * activeZoom - paddingLeft - paddingRight,
    isExportPreview ? 0 : chartData.labels.length * minBarSpace
  )
  const chartH = isExportPreview
    ? Math.max(24, availH - paddingTop - paddingBottom)
    : Math.max(40, Math.max(containerHeight, 100) - paddingTop - paddingBottom)
  const width = chartW + paddingLeft + paddingRight
  const height = chartH + paddingTop + paddingBottom

  const barWidth = (chartW / Math.max(chartData.labels.length, 1)) * 0.8
  const barGap = (chartW / Math.max(chartData.labels.length, 1)) * 0.2
  const barSpace = Math.max(1, barWidth + barGap)

  const periodIndexMap = useMemo(() => new Map(periods.map((p, i) => [p.key, i])), [periods])

  // Adaptive labels
  const labelStep = Math.max(1, Math.ceil(80 / barSpace))

  const dragMetaRef = useRef({
    barSpace,
    barWidth,
    paddingLeft,
    keys: chartData.keys,
    selectedPeriods,
  })
  dragMetaRef.current = {
    barSpace,
    barWidth,
    paddingLeft,
    keys: chartData.keys,
    selectedPeriods,
  }

  const resetClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (resetClickTimerRef.current) clearTimeout(resetClickTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (dragStart === null) return
    let latestX = dragStart
    const onMove = (ev: MouseEvent) => {
      const svg = svgRef.current
      if (!svg) return
      const rect = svg.getBoundingClientRect()
      latestX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left))
      setDragCurrent(latestX)
    }
    const onUp = () => {
      const minX = Math.min(dragStart, latestX)
      const maxX = Math.max(dragStart, latestX)
      if (maxX - minX >= 5) {
        const meta = dragMetaRef.current
        justDragged.current = true
        if (resetClickTimerRef.current) clearTimeout(resetClickTimerRef.current)
        resetClickTimerRef.current = setTimeout(() => {
          justDragged.current = false
          resetClickTimerRef.current = null
        }, 0)
        const newSelected = new Set<string>(meta.selectedPeriods)
        let addedAny = false
        meta.keys.forEach((key, idx) => {
          const xBar = meta.paddingLeft + idx * meta.barSpace
          const xBarEnd = xBar + meta.barWidth
          if (xBarEnd >= minX && xBar <= maxX) {
            newSelected.add(key)
            addedAny = true
          }
        })
        if (addedAny && newSelected.size > 0) {
          setSelectedPeriods(newSelected)
        }
      }
      setDragStart(null)
      setDragCurrent(null)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragStart, setSelectedPeriods])

  const multiCompareLayout = useMemo(() => {
    if (!isMultiCompare || compareSeriesData.length === 0) return null
    const comparePeaks = compareSeriesData.map(s => {
      let maxV = 0
      let maxIdx = -1
      for (let i = 0; i < s.values.length; i++) {
        if (s.values[i] > maxV) {
          maxV = s.values[i]
          maxIdx = i
        }
      }
      return maxIdx
    })
    const seriesCount = compareSeriesData.length
    const groupGap = barWidth >= 10 && seriesCount <= 4 ? 1 : 0
    const subBarW = Math.max(1.5, (barWidth - groupGap * (seriesCount - 1)) / seriesCount)

    interface MaxCalloutItem {
      key: string
      color: string
      text: string
      ax: number
      ay: number
      lx: number
      ly: number
      tx: number
      ty: number
      pillW: number
      pillH: number
    }
    const maxCallouts: MaxCalloutItem[] = []
    if (showMaxMarker) {
      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
      if (showNowMarker) {
        const nowIdx = chartData.keys.indexOf(periods[currentStep]?.key ?? '')
        if (nowIdx >= 0) {
          const rawNowCx = paddingLeft + nowIdx * barSpace + barWidth / 2
          const nowCx = Math.max(paddingLeft + 16, Math.min(width - paddingRight - 16, rawNowCx))
          placedBoxes.push({
            x1: nowCx - 18,
            y1: Math.max(2, paddingTop - 16),
            x2: nowCx + 18,
            y2: paddingTop + 2,
          })
        }
      }

      const sortedPeaks = compareSeriesData
        .map((series, sIdx) => {
          const pIdx = comparePeaks[sIdx]
          const pv = pIdx >= 0 ? (series.values[pIdx] || 0) : 0
          return { series, sIdx, pIdx, pv }
        })
        .filter(item => item.pIdx >= 0 && item.pv > 0)
        .sort((a, b) => b.pv - a.pv)

      const candidateOffsets: Array<[number, number]> = [
        [0, -22], [28, -20], [-28, -20], [0, -38],
        [42, -10], [-42, -10], [28, -36], [-28, -36],
        [0, 22], [32, 16], [-32, 16],
      ]

      sortedPeaks.forEach(({ series, sIdx, pIdx, pv }) => {
        const text = maxLabelFormat === 'label-value' ? `MAX ${pv.toLocaleString()}` : 'MAX'
        const pillW = Math.max(30, Math.round(text.length * 5.8 + 10))
        const pillH = 15
        const barH = (pv / effectiveMaxVal) * chartH
        const ax = chartType === 'bar'
          ? paddingLeft + pIdx * barSpace + sIdx * (subBarW + groupGap) + subBarW / 2
          : paddingLeft + pIdx * barSpace + barWidth / 2
        const ay = height - paddingBottom - barH

        const minX = paddingLeft + pillW / 2 + 2
        const maxX = Math.max(minX, width - paddingRight - pillW / 2 - 2)
        const minY = paddingTop + pillH / 2 + 2
        const maxY = Math.max(minY, height - paddingBottom - pillH / 2 - 2)

        let bestLx = Math.max(minX, Math.min(maxX, ax))
        let bestLy = Math.max(minY, Math.min(maxY, ay - 22))
        let bestScore = Infinity

        for (const [dx, dy] of candidateOffsets) {
          const cx = Math.max(minX, Math.min(maxX, ax + dx))
          const cy = Math.max(minY, Math.min(maxY, ay + dy))
          const box = { x1: cx - pillW / 2 - 2, y1: cy - pillH / 2 - 2, x2: cx + pillW / 2 + 2, y2: cy + pillH / 2 + 2 }
          let overlapArea = 0
          for (const prev of placedBoxes) {
            const ox = Math.max(0, Math.min(box.x2, prev.x2) - Math.max(box.x1, prev.x1))
            const oy = Math.max(0, Math.min(box.y2, prev.y2) - Math.max(box.y1, prev.y1))
            overlapArea += ox * oy
          }
          if (overlapArea === 0) {
            bestLx = cx
            bestLy = cy
            break
          }
          if (overlapArea < bestScore) {
            bestScore = overlapArea
            bestLx = cx
            bestLy = cy
          }
        }

        placedBoxes.push({
          x1: bestLx - pillW / 2 - 2,
          y1: bestLy - pillH / 2 - 2,
          x2: bestLx + pillW / 2 + 2,
          y2: bestLy + pillH / 2 + 2,
        })

        const vx = ax - bestLx
        const vy = ay - bestLy
        const dist = Math.hypot(vx, vy)
        const stopDist = chartType === 'bar' ? 2 : 5
        const tx = dist > stopDist ? ax - (vx / dist) * stopDist : ax
        const ty = dist > stopDist ? ay - (vy / dist) * stopDist : ay

        maxCallouts.push({
          key: `${series.id}-max`,
          color: series.color,
          text,
          ax,
          ay,
          lx: bestLx,
          ly: bestLy,
          tx,
          ty,
          pillW,
          pillH,
        })
      })
    }

    return { comparePeaks, groupGap, subBarW, maxCallouts }
  }, [isMultiCompare, compareSeriesData, barWidth, showMaxMarker, showNowMarker, chartData.keys, periods, currentStep, paddingLeft, barSpace, paddingTop, maxLabelFormat, effectiveMaxVal, chartH, chartType, height, paddingBottom, width, paddingRight])

  if (periods.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-spatio-muted text-sm">
        {language === 'th' ? 'ไม่มีข้อมูลกราฟ' : 'No chart data'}
      </div>
    )
  }

  const handleZoom = (delta: number) => {
    if (delta === 0) {
      setZoom(1.0)
    } else {
      const el = scrollWrapperRef.current
      if (el) {
        const canvasEl = el.firstElementChild as HTMLElement
        if (canvasEl) {
          const canvasRect = canvasEl.getBoundingClientRect()
          const containerRect = el.getBoundingClientRect()

          // Center of the visible scroll container relative to screen
          const centerScreenX = containerRect.left + el.clientWidth / 2
          const mouseXInContent = centerScreenX - canvasRect.left

          const oldZoom = zoom
          const newZoom = Math.max(0.5, Math.min(10.0, oldZoom + delta))
          if (newZoom === oldZoom) return

          flushSync(() => {
            setZoom(newZoom)
          })

          const oldChartX = mouseXInContent - paddingLeft
          const newChartX = oldChartX * (newZoom / oldZoom)
          const newContentX = newChartX + paddingLeft

          const scrollDiff = newContentX - mouseXInContent
          el.scrollLeft += scrollDiff
          return
        }
      }
      setZoom(z => Math.max(0.5, Math.min(10.0, z + delta)))
    }
  }

  const formatLabel = (l: string) => {
    const monthsFull = language === 'th' ? MONTHS_FULL_TH : MONTHS_FULL_EN
    const monthsShort = language === 'th' ? MONTHS_SHORT_TH : MONTHS_SHORT_EN

    if (groupingMode === 'daily') {
      const parts = l.split(' ')
      const mIdx = monthsFull.indexOf(parts[1])
      const mShort = mIdx !== -1 ? monthsShort[mIdx] : parts[1]
      return parts[0] + ' ' + mShort + (parts[2] ? ' ' + parts[2].substring(2) : '')
    } else if (groupingMode === 'weekly' || groupingMode === 'weekly_epi') {
      return l.split(' ')[0]
    } else if (groupingMode === 'monthly') {
      const parts = l.split(' ')
      const mIdx = monthsFull.indexOf(parts[0])
      const mShort = mIdx !== -1 ? monthsShort[mIdx] : parts[0]
      return mShort + ' ' + (parts[1] ? parts[1].substring(2) : '')
    } else if (groupingMode === 'quarterly') {
      if (language === 'th') {
        const match = l.match(/ไตรมาสที่ (\d) (พ\.ศ\.|ค\.ศ\.) (\d{4})/)
        if (match) return `ต.${match[1]}/${match[3].substring(2)}`
      } else {
        const match = l.match(/Q(\d) (B\.E\.|C\.E\.) (\d{4})/)
        if (match) return `Q${match[1]} '${match[3].substring(2)}`
      }
      return l
    } else if (groupingMode === 'quarterly_fiscal') {
      if (language === 'th') {
        const match = l.match(/ไตรมาสที่ (\d) \(ปีงบฯ (\d{4})\)/)
        if (match) return `ต.${match[1]} (งบ ${match[2].substring(2)})`
      } else {
        const match = l.match(/Fiscal Q(\d) \((\d{4})\)/)
        if (match) return `Q${match[1]} (FY${match[2].substring(2)})`
      }
      return l
    } else if (groupingMode === 'yearly') {
      return l.replace('ปี พ.ศ. ', '').replace('Year ', '')
    } else if (groupingMode === 'yearly_fiscal') {
      if (language === 'th') {
        return l.replace('ปีงบประมาณ ', 'งบฯ ')
      } else {
        return l.replace('Fiscal Year ', 'FY')
      }
    }
    return l
  }

  const hasSelection = selectedPeriods.size > 0

  // ── Drag selection handlers ──
  const getMouseX = (e: React.MouseEvent<SVGSVGElement> | MouseEvent) => {
    const svg = svgRef.current
    if (!svg) return 0
    const rect = svg.getBoundingClientRect()
    return Math.max(0, Math.min(rect.width, e.clientX - rect.left))
  }

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return // Left click only
    const x = getMouseX(e)
    setDragStart(x)
    setDragCurrent(x)
  }

  // Handle click on the SVG background (deselect)
  const handleSvgClick = () => {
    // If we just finished a drag selection, don't trigger the click deselect
    if (justDragged.current) {
      justDragged.current = false
      return
    }
    // Only deselect if there is an active selection
    if (hasSelection) {
      clearPeriodSelection()
    }
  }

  return (
    <div className="flex flex-col h-full relative font-sans">
      {/* Chart Controls */}
      {!isExportPreview && (
        <div className="flex items-center justify-between px-1 mb-2">
          <div className="text-xs font-semibold text-spatio-muted select-none">
            {language === 'th' ? 'กราฟระบาดวิทยา' : 'Epidemic Curve'}{' '}
            {hasSelection && (
              <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                {language === 'th' ? `(${selectedPeriods.size} ช่วงเวลาที่เลือก)` : `(${selectedPeriods.size} periods selected)`}
              </span>
            )}
            <span className="text-[10px] text-spatio-muted/60 font-normal ml-2">
              {language === 'th'
                ? '(ลากเพื่อเลือกช่วงเวลา | คลิกพื้นที่ว่างเพื่อล้าง | Pinch หรือ Ctrl + Scroll เพื่อซูม)'
                : '(Drag to select range | Click empty space to clear | Pinch or Ctrl + Scroll to zoom)'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 bg-spatio-surface p-1 rounded-lg border border-spatio-border z-10 font-sans">
            {activeAreas.length > 1 && (
              <div className="flex items-center bg-spatio-surface-alt rounded p-0.5 border border-spatio-border mr-1">
                <button
                  type="button"
                  onClick={() => {
                    setExplorerChartOverride(null)
                    setEpiCompareMode('combined')
                  }}
                  className={clsx(
                    "px-1.5 py-0.5 rounded text-[9.5px] font-bold transition-all cursor-pointer",
                    epiCompareMode === 'combined'
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-spatio-muted hover:text-spatio-text"
                  )}
                >
                  {language === 'th' ? 'รวม' : 'Combined'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExplorerChartOverride(null)
                    setEpiCompareMode('compare')
                  }}
                  className={clsx(
                    "px-1.5 py-0.5 rounded text-[9.5px] font-bold transition-all cursor-pointer",
                    epiCompareMode === 'compare'
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-spatio-muted hover:text-spatio-text"
                  )}
                >
                  {language === 'th' ? 'เทียบพื้นที่' : 'Compare'}
                </button>
              </div>
            )}
            <div className="flex items-center bg-spatio-surface-alt rounded p-0.5 border border-spatio-border mr-1">
              <button
                type="button"
                onClick={() => setExplorerChartOverride('line')}
                className={clsx(
                  "px-1.5 py-0.5 rounded text-[9.5px] font-bold transition-all cursor-pointer",
                  chartType === 'line'
                    ? "bg-spatio-primary text-white shadow-sm"
                    : "text-spatio-muted hover:text-spatio-text"
                )}
                title={language === 'th' ? 'แสดงแบบกราฟเส้น' : 'Line chart view'}
              >
                {language === 'th' ? 'เส้น' : 'Line'}
              </button>
              <button
                type="button"
                onClick={() => setExplorerChartOverride('bar')}
                className={clsx(
                  "px-1.5 py-0.5 rounded text-[9.5px] font-bold transition-all cursor-pointer",
                  chartType === 'bar'
                    ? "bg-spatio-primary text-white shadow-sm"
                    : "text-spatio-muted hover:text-spatio-text"
                )}
                title={language === 'th' ? 'แสดงแบบกราฟแท่ง' : 'Bar chart view'}
              >
                {language === 'th' ? 'แท่ง' : 'Bar'}
              </button>
            </div>
            {isCumulative && (
              <div className="flex items-center rounded-md bg-spatio-surface-alt p-0.5 border border-spatio-border mr-1 text-[9.5px] font-bold">
                <button
                  onClick={() => setEpiCurveMode('cumulative')}
                  className={clsx(
                    "px-2 py-0.5 rounded transition-all cursor-pointer flex items-center gap-1",
                    effectiveEpiCurveMode === 'cumulative'
                      ? "bg-spatio-primary text-white shadow-sm font-bold"
                      : "text-spatio-muted hover:text-spatio-text"
                  )}
                  title={language === 'th' ? 'กราฟสะสม (ค่อยๆ สูงขึ้นเรื่อยๆ)' : 'Cumulative curve (gradually increasing)'}
                >
                  <span>∑ {language === 'th' ? 'กราฟสะสม' : 'Cum.'}</span>
                </button>
                <button
                  onClick={() => setEpiCurveMode('interval')}
                  className={clsx(
                    "px-2 py-0.5 rounded transition-all cursor-pointer flex items-center gap-1",
                    effectiveEpiCurveMode === 'interval'
                      ? "bg-spatio-primary text-white shadow-sm font-bold"
                      : "text-spatio-muted hover:text-spatio-text"
                  )}
                  title={language === 'th' ? 'กราฟรายช่วงเวลา (ค่าเฉพาะของแต่ละช่วงเวลา)' : 'Per-period curve (interval values)'}
                >
                  <span>{language === 'th' ? 'รายช่วงเวลา' : 'Interval'}</span>
                </button>
              </div>
            )}
            {(timelineStartKey || timelineEndKey) && (
              <button
                onClick={() => setCropChartToRange(!cropChartToRange)}
                className={clsx(
                  "px-2 py-0.5 rounded text-[9.5px] font-bold transition-all cursor-pointer border mr-1",
                  cropChartToRange
                    ? "bg-emerald-600/20 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 shadow-sm"
                    : "text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface-alt border-transparent"
                )}
                title={language === 'th' ? 'ตัดช่วงเวลาที่ไม่เลือกออก' : 'Crop unselected range'}
              >
                {language === 'th' ? 'แสดงเฉพาะช่วงที่เลือก' : 'Show Only Selected'}
              </button>
            )}
            <button onClick={() => handleZoom(0.25)} title={language === 'th' ? 'ขยายกราฟ' : 'Zoom In'} className="p-1 rounded text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface-alt transition-colors cursor-pointer">
              <ZoomIn size={14} />
            </button>
            <button onClick={() => handleZoom(-0.25)} title={language === 'th' ? 'ย่อกราฟ' : 'Zoom Out'} className="p-1 rounded text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface-alt transition-colors cursor-pointer">
              <ZoomOut size={14} />
            </button>
            <button onClick={() => handleZoom(0)} title={language === 'th' ? 'พอดีความกว้าง' : 'Fit Width'} className="p-1 rounded text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface-alt transition-colors cursor-pointer">
              <Maximize2 size={13} />
            </button>
            <span className="text-[10px] text-spatio-muted font-mono px-1 select-none">{Math.round(zoom * 100)}%</span>
            {hasSelection && (
              <button onClick={clearPeriodSelection} title={language === 'th' ? 'ล้างตัวเลือก' : 'Clear selection'} className="p-1 rounded text-red-500 hover:text-red-400 hover:bg-red-500/10 border-l border-spatio-border pl-1.5 transition-colors cursor-pointer">
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Body with Configurable Multi-Area Legend Position */}
      {(() => {
        const showLegend = isMultiCompare && compareSeriesData.length > 0 && legendPosition !== 'hidden'
        const isSideLegend = legendPosition === 'left' || legendPosition === 'right'
        const isInsideLegend = legendPosition === 'inside-top-left' || legendPosition === 'inside-top-right'
        const alignClass = legendAlign === 'center' ? 'justify-center' : legendAlign === 'right' ? 'justify-end' : 'justify-start'

        const renderLegend = () => {
          if (!showLegend) return null
          return (
            <div
              className={clsx(
                isInsideLegend
                  ? clsx(
                      'absolute top-2 z-20 pointer-events-none flex flex-wrap items-center gap-x-2.5 gap-y-1 px-2 py-1 rounded-lg border backdrop-blur-sm max-w-[65%]',
                      legendPosition === 'inside-top-left' ? 'left-2' : 'right-2',
                      isDark ? 'bg-slate-900/75 border-slate-700/70' : 'bg-white/80 border-slate-200/80'
                    )
                  : isSideLegend
                    ? 'shrink-0 flex flex-col justify-center gap-1.5 px-1.5 max-w-[135px]'
                    : clsx('shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-1', legendPosition === 'top' ? 'mb-1' : 'mt-1', alignClass)
              )}
            >
              {compareSeriesData.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center gap-1.5 text-[10px] font-semibold"
                  style={config?.textColor ? { color: config.textColor } : undefined}
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className={clsx('truncate', isSideLegend ? 'max-w-[110px]' : 'max-w-[140px]', !config?.textColor && 'text-spatio-text')}>{s.label}</span>
                </div>
              ))}
            </div>
          )
        }

        return (
          <div className={clsx('flex-1 min-h-0 flex', isSideLegend ? 'flex-row gap-1.5 items-stretch' : 'flex-col')}>
            {(legendPosition === 'top' || legendPosition === 'left') && renderLegend()}
            <div className="flex-1 min-w-0 min-h-0 relative flex flex-col">
              {/* SVG Chart Scroll Wrapper */}
              <div ref={scrollWrapperRef}
        style={config ? {
          backgroundColor: (config.bgColor || config.bgOpacity !== undefined)
            ? hexToRgba(config.bgColor || (isDark ? '#0f172a' : '#f1f5f9'), config.bgOpacity ?? 1)
            : undefined,
          borderColor: config.borderColor || undefined,
          borderWidth: config.borderWidth !== undefined ? `${config.borderWidth}px` : undefined,
          borderStyle: config.borderWidth ? 'solid' : undefined,
        } : undefined}
        className={clsx(
          "flex-1 min-h-0 overflow-y-hidden rounded-xl p-2",
          (!config?.bgColor && config?.bgOpacity === undefined) && "bg-spatio-surface-alt/40",
          config?.borderWidth === undefined && "border border-spatio-border",
          isExportPreview ? "overflow-x-hidden" : "overflow-x-auto"
        )}>
        <div style={{ width: width + 'px', height: height + 'px' }} className="relative">
          <svg
            ref={svgRef}
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            onMouseDown={handleMouseDown}
            onClick={handleSvgClick}
            onMouseLeave={() => {
              setTooltip(null)
              setHoveredIdx(null)
            }}
            className="select-none cursor-crosshair font-sans"
            style={{ fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif" }}
          >
            <defs>
              <linearGradient id={`barGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4f46e5" />
                <stop offset="100%" stopColor="#312e81" />
              </linearGradient>
              <linearGradient id={`peakGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbbf24" />
                <stop offset="100%" stopColor="#d97706" />
              </linearGradient>
              <linearGradient id={`currentGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#7e22ce" />
              </linearGradient>
              <linearGradient id={`blueGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" />
                <stop offset="100%" stopColor="#1d4ed8" />
              </linearGradient>
              <linearGradient id={`greenGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" />
                <stop offset="100%" stopColor="#047857" />
              </linearGradient>
              <linearGradient id={`redGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ef4444" />
                <stop offset="100%" stopColor="#b91c1c" />
              </linearGradient>
              <linearGradient id={`yellowGradient-${gradUid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fbbf24" />
                <stop offset="100%" stopColor="#d97706" />
              </linearGradient>
            </defs>

            {/* Chart Title */}
            {config?.chartTitle && (
              <text
                x={width / 2}
                y={(config.paddingTop ?? paddingTop) / 2 + 5}
                fill={config.chartTitleColor ?? textColor}
                fontSize={config.chartTitleFontSize ?? (axisFontSize + 2)}
                textAnchor="middle"
                fontWeight="bold"
              >
                {config.chartTitle}
              </text>
            )}

            {/* Y Axis label & values */}
            {yAxisLabel && (
              <text
                x={12}
                y={paddingTop + chartH / 2}
                fill={textColor}
                fontSize={axisFontSize + 1}
                textAnchor="middle"
                fontWeight="bold"
                transform={`rotate(-90, 12, ${paddingTop + chartH / 2})`}
              >
                {yAxisLabel}
              </text>
            )}
            {[0, 0.25, 0.5, 0.75, 1].map(mult => {
              const val = Math.round(effectiveMaxVal * mult)
              const y = height - paddingBottom - (chartH * mult)
              return (
                <text key={mult} x={paddingLeft - 8} y={y + 3} fill={mutedColor} fontSize={axisFontSize - 1} textAnchor="end">
                  {val.toLocaleString()}
                </text>
              )
            })}

            {/* Optional Grid Lines */}
            {showGrid && (
              <g stroke={gridColor} strokeOpacity={0.6} strokeWidth={1} strokeDasharray="3 3">
                <line x1={paddingLeft} y1={height - paddingBottom} x2={width - paddingRight} y2={height - paddingBottom} strokeDasharray="none" />
                <line x1={paddingLeft} y1={paddingTop} x2={paddingLeft} y2={height - paddingBottom} strokeDasharray="none" />
                {[0.25, 0.5, 0.75, 1].map(mult => (
                  <line key={mult} x1={paddingLeft} y1={height - paddingBottom - chartH * mult} x2={width - paddingRight} y2={height - paddingBottom - chartH * mult} />
                ))}
              </g>
            )}

            {/* Range Highlight Background Frame */}
            {!cropChartToRange && (timelineStartKey || timelineEndKey) && (
              <rect
                x={paddingLeft + rangeStart * barSpace}
                y={paddingTop}
                width={Math.max(2, (rangeEnd - rangeStart + 1) * barSpace - barGap)}
                height={chartH}
                fill={isDark ? "rgba(16, 185, 129, 0.06)" : "rgba(16, 185, 129, 0.04)"}
                stroke={isDark ? "rgba(16, 185, 129, 0.35)" : "rgba(16, 185, 129, 0.25)"}
                strokeWidth={1.5}
                strokeDasharray="4 4"
                rx={4}
                pointerEvents="none"
              />
            )}

            {/* Render Multi-Area Comparison OR Single/Combined Series */}
            {multiCompareLayout ? (() => {
              const { comparePeaks, groupGap, subBarW, maxCallouts } = multiCompareLayout

              return (
              <>
                {chartType === 'bar' ? (
                  <>
                    {compareSeriesData.map((series, sIdx) => (
                      <g key={series.id}>
                        {series.values.map((v, i) => {
                          if (v <= 0) return null
                          const h = (v / effectiveMaxVal) * chartH
                          const bx = paddingLeft + i * barSpace + sIdx * (subBarW + groupGap)
                          const by = height - paddingBottom - h
                          const key = chartData.keys[i]
                          const isCurrent = key === periods[currentStep]?.key
                          const isSelected = selectedPeriods.has(key)
                          const isActive = (isCurrent && showNowMarker) || isSelected
                          return (
                            <rect
                              key={`${series.id}-bar-${key}`}
                              x={bx}
                              y={by}
                              width={subBarW}
                              height={h}
                              rx={Math.min(2, subBarW / 2)}
                              fill={series.color}
                              opacity={hasSelection && !isSelected && !isCurrent ? 0.35 : 0.92}
                              stroke={isActive ? barActiveColor : 'none'}
                              strokeWidth={isActive ? 1.8 : 0}
                              className="transition-all duration-300"
                              pointerEvents="none"
                            />
                          )
                        })}
                      </g>
                    ))}
                  </>
                ) : (
                  compareSeriesData.map((series, sIdx) => {
                    const pIdx = comparePeaks[sIdx]
                    const lineD = series.values.map((v, i) => {
                      const x = paddingLeft + i * barSpace + barWidth / 2
                      const y = height - paddingBottom - (v / effectiveMaxVal) * chartH
                      return `${i === 0 ? 'M' : 'L'} ${x} ${y}`
                    }).join(' ')
                    const lastX = paddingLeft + Math.max(0, series.values.length - 1) * barSpace + barWidth / 2
                    const firstX = paddingLeft + barWidth / 2
                    const baseY = height - paddingBottom
                    return (
                      <g key={series.id}>
                        {chartType === 'area' && series.values.length > 0 && (
                          <path
                            d={`${lineD} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`}
                            fill={series.color}
                            opacity={0.18}
                            stroke="none"
                            pointerEvents="none"
                            className="transition-all duration-300"
                          />
                        )}
                        <path
                          d={lineD}
                          fill="none"
                          stroke={series.color}
                          strokeWidth={2.2}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          className="transition-all duration-300"
                        />
                        {series.values.map((v, i) => {
                          const cx = paddingLeft + i * barSpace + barWidth / 2
                          const cy = height - paddingBottom - (v / effectiveMaxVal) * chartH
                          const key = chartData.keys[i]
                          const isCurrent = key === periods[currentStep]?.key
                          const isSelected = selectedPeriods.has(key)
                          const isPeak = showMaxMarker && i === pIdx
                          const isHovered = hoveredIdx === i
                          const isActive = (isCurrent && showNowMarker) || isSelected
                          if (barSpace < 14 && !isActive && !isPeak && !isHovered) return null
                          const ringStroke = isActive ? barActiveColor : 'var(--color-surface)'
                          const ringWidth = isActive ? 2 : isPeak ? 1.5 : 1
                          return (
                            <g key={`${series.id}-${key}`}>
                              {isPeak && (
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={6.5}
                                  fill="none"
                                  stroke={series.color}
                                  strokeWidth={1.6}
                                  opacity={0.9}
                                  pointerEvents="none"
                                />
                              )}
                              <circle
                                cx={cx}
                                cy={cy}
                                r={isActive || isPeak || isHovered ? 4.5 : 2.5}
                                fill={series.color}
                                opacity={hasSelection && !isSelected && !isCurrent ? 0.45 : 1}
                                stroke={ringStroke}
                                strokeWidth={ringWidth}
                                pointerEvents="none"
                              />
                            </g>
                          )
                        })}
                      </g>
                    )
                  })
                )}
                {maxCallouts.map(c => (
                  <g key={c.key} pointerEvents="none">
                    <line
                      x1={c.lx}
                      y1={c.ly}
                      x2={c.tx}
                      y2={c.ty}
                      stroke={c.color}
                      strokeWidth={1.25}
                      opacity={0.9}
                    />
                    {chartType === 'bar' && (
                      <circle cx={c.ax} cy={c.ay} r={2.2} fill={c.color} />
                    )}
                    <rect
                      x={c.lx - c.pillW / 2}
                      y={c.ly - c.pillH / 2}
                      width={c.pillW}
                      height={c.pillH}
                      rx={4}
                      fill={isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.94)'}
                      stroke={c.color}
                      strokeWidth={1.1}
                    />
                    <text
                      x={c.lx}
                      y={c.ly}
                      fill={c.color}
                      fontSize={8.5}
                      fontWeight="bold"
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {c.text}
                    </text>
                  </g>
                ))}
                {chartData.keys.map((key, i) => {
                  const x = paddingLeft + i * barSpace
                  const cx = x + barWidth / 2
                  const nowX = Math.max(paddingLeft + 16, Math.min(width - paddingRight - 16, cx))
                  const nowY = Math.max(12, paddingTop - 6)
                  const isCurrent = key === periods[currentStep]?.key
                  const isSelected = selectedPeriods.has(key)
                  const isHovered = hoveredIdx === i
                  const topY = compareSeriesData.reduce((minY, s) => {
                    const v = s.values[i] || 0
                    const sy = height - paddingBottom - (v / effectiveMaxVal) * chartH
                    return Math.min(minY, sy)
                  }, height - paddingBottom)
                  return (
                    <g key={`hit-${key}`}>
                      {isHovered && !isCurrent && (
                        <line
                          x1={cx}
                          y1={paddingTop}
                          x2={cx}
                          y2={height - paddingBottom}
                          stroke={mutedColor}
                          strokeWidth={1}
                          strokeDasharray="2 3"
                          opacity={0.6}
                          pointerEvents="none"
                        />
                      )}
                      {isCurrent && showNowMarker && (
                        <>
                          <line
                            x1={cx}
                            y1={paddingTop}
                            x2={cx}
                            y2={height - paddingBottom}
                            stroke={barActiveColor}
                            strokeWidth={1.5}
                            strokeDasharray="3 3"
                            opacity={0.85}
                            pointerEvents="none"
                          />
                          <text x={nowX} y={nowY} fill={barActiveColor} fontSize={10} fontWeight="bold" textAnchor="middle" className="animate-pulse">
                            NOW
                          </text>
                        </>
                      )}
                      {isSelected && (
                        <rect
                          x={x}
                          y={paddingTop}
                          width={barWidth}
                          height={chartH}
                          fill={hexToRgba(barActiveColor, 0.16)}
                          pointerEvents="none"
                        />
                      )}
                      <rect
                        x={x}
                        y={paddingTop}
                        width={Math.max(barSpace, 6)}
                        height={chartH}
                        fill="transparent"
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (justDragged.current) {
                            justDragged.current = false
                            return
                          }
                          togglePeriodSelection(key, e.shiftKey)
                        }}
                        onMouseEnter={() => {
                          setHoveredIdx(i)
                          const items = compareSeriesData
                            .map((s) => ({ label: s.label, color: s.color, val: s.values[i] || 0 }))
                            .sort((a, b) => b.val - a.val)
                          const total = items.reduce((acc, it) => acc + it.val, 0)
                          setTooltip({
                            label: chartData.labels[i],
                            val: total,
                            x: cx,
                            y: Math.max(paddingTop + 24, topY - 10),
                            items,
                          })
                        }}
                        onMouseLeave={() => {
                          setTooltip(null)
                          setHoveredIdx(null)
                        }}
                      />
                    </g>
                  )
                })}
              </>
              )
            })() : (
              <>
            {/* Render Line / Area if selected */}
            {chartData.values.length > 0 && (chartType === 'line' || chartType === 'area') && (
              <path
                d={chartData.values.map((v, i) => {
                  const x = paddingLeft + i * barSpace + barWidth / 2
                  const y = height - paddingBottom - (v / chartData.maxVal) * chartH
                  return `${i === 0 ? 'M' : 'L'} ${x} ${y}`
                }).join(' ')}
                fill="none"
                stroke={barColor}
                strokeWidth={2}
                className="transition-all duration-300"
              />
            )}

            {chartData.values.length > 0 && chartType === 'area' && (
              <path
                d={chartData.values.map((v, i) => {
                  const x = paddingLeft + i * barSpace + barWidth / 2
                  const y = height - paddingBottom - (v / chartData.maxVal) * chartH
                  return `${i === 0 ? 'M' : 'L'} ${x} ${y}`
                }).join(' ') + ` L ${paddingLeft + (chartData.values.length - 1) * barSpace + barWidth / 2} ${height - paddingBottom} L ${paddingLeft + barWidth / 2} ${height - paddingBottom} Z`}
                fill={barColor}
                opacity={0.2}
                stroke="none"
                className="transition-all duration-300"
              />
            )}

            {/* Bars or Markers */}
            {(() => {
              const firstMaxIdx = chartData.values.findIndex(val => val === chartData.maxVal && val > 0)
              return chartData.values.map((v, i) => {
              const h = (v / chartData.maxVal) * chartH
              const x = paddingLeft + i * barSpace
              const y = height - paddingBottom - h
              const cx = x + barWidth / 2
              const key = chartData.keys[i]
              const isSelected = selectedPeriods.has(key)
              const isCurrent = key === periods[currentStep]?.key
              const isMax = i === firstMaxIdx

              const origIdx = periodIndexMap.get(key) ?? -1
              const isInRange = !isExportPreview && (timelineStartKey || timelineEndKey)
                ? (origIdx >= rangeStart && origIdx <= rangeEnd)
                : false
              const isHovered = hoveredIdx === i
              const nowX = Math.max(paddingLeft + 16, Math.min(width - paddingRight - 16, cx))
              const nowY = Math.max(12, paddingTop - 6)

              let fill = config?.barColor ?? `url(#blueGradient-${gradUid})`
              if (isCurrent && showNowMarker) {
                fill = config?.barActiveColor ?? `url(#yellowGradient-${gradUid})`
              } else if (isMax && showMaxMarker) {
                fill = config?.peakColor ?? `url(#redGradient-${gradUid})`
              } else if (isInRange) {
                fill = `url(#greenGradient-${gradUid})`
              }

              let opacity = isCurrent || isMax ? 1.0 : 0.8
              let stroke = 'none'
              let strokeWidth = 0

              if (isCurrent && showNowMarker) {
                stroke = barActiveColor
                strokeWidth = 2
              } else if (hasSelection) {
                if (isSelected) {
                  opacity = 1.0
                  stroke = 'var(--color-text)'
                  strokeWidth = 1.5
                } else {
                  opacity = 0.25
                }
              }

              return (
                <g key={key}>
                  {isCurrent && showNowMarker && (
                    <line
                      x1={cx}
                      y1={paddingTop}
                      x2={cx}
                      y2={height - paddingBottom}
                      stroke={barActiveColor}
                      strokeWidth={1.5}
                      strokeDasharray="3 3"
                      opacity={0.85}
                      pointerEvents="none"
                    />
                  )}

                  {isHovered && !isCurrent && (
                    <line
                      x1={cx}
                      y1={paddingTop}
                      x2={cx}
                      y2={height - paddingBottom}
                      stroke={mutedColor}
                      strokeWidth={1}
                      strokeDasharray="2 3"
                      opacity={0.6}
                      pointerEvents="none"
                    />
                  )}

                  {chartType === 'bar' ? (
                    <>
                      <rect
                        x={x}
                        y={y}
                        width={barWidth}
                        height={h}
                        rx={2.5}
                        fill={fill}
                        opacity={opacity}
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        pointerEvents="none"
                        className="transition-all duration-200"
                      />
                      <rect
                        x={x}
                        y={paddingTop}
                        width={Math.max(barSpace, 6)}
                        height={chartH}
                        fill="transparent"
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (justDragged.current) {
                            justDragged.current = false
                            return
                          }
                          togglePeriodSelection(key, e.shiftKey)
                        }}
                        onMouseEnter={() => {
                          setHoveredIdx(i)
                          setTooltip({ label: chartData.labels[i], val: v, x: cx, y: Math.max(paddingTop + 20, y - 10) })
                        }}
                        onMouseLeave={() => {
                          setTooltip(null)
                          setHoveredIdx(null)
                        }}
                      />
                    </>
                  ) : (
                    <>
                      {(barSpace >= 14 || isCurrent || isSelected || (isMax && showMaxMarker) || isHovered) && (
                        <circle
                          cx={cx}
                          cy={y}
                          r={isCurrent || isSelected || (isMax && showMaxMarker) || isHovered ? 4 : 2.5}
                          fill={fill}
                          opacity={opacity}
                          stroke={stroke !== 'none' ? stroke : 'var(--color-surface)'}
                          strokeWidth={strokeWidth > 0 ? strokeWidth : 1}
                          pointerEvents="none"
                        />
                      )}
                      <rect
                        x={x}
                        y={paddingTop}
                        width={Math.max(barSpace, 6)}
                        height={chartH}
                        fill="transparent"
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (justDragged.current) {
                            justDragged.current = false
                            return
                          }
                          togglePeriodSelection(key, e.shiftKey)
                        }}
                        onMouseEnter={() => {
                          setHoveredIdx(i)
                          setTooltip({ label: chartData.labels[i], val: v, x: cx, y: Math.max(paddingTop + 20, y - 10) })
                        }}
                        onMouseLeave={() => {
                          setTooltip(null)
                          setHoveredIdx(null)
                        }}
                      />
                    </>
                  )}

                  {isMax && !isCurrent && showMaxMarker && (
                    <text x={cx} y={Math.max(paddingTop + 10, y - 8)} fill={peakColor} fontSize={10} fontWeight="bold" textAnchor="middle">
                      {maxLabelFormat === 'label-value' ? `MAX ${v.toLocaleString()}` : 'MAX'}
                    </text>
                  )}
                  {isCurrent && showNowMarker && (
                    <text x={nowX} y={nowY} fill={barActiveColor} fontSize={10} fontWeight="bold" textAnchor="middle" className="animate-pulse">
                      NOW
                    </text>
                  )}
                </g>
              )
            })
            })()}
              </>
            )}

            {/* Drag Selection Highlight Overlay */}
            {dragStart !== null && dragCurrent !== null && (
              <rect
                x={Math.min(dragStart, dragCurrent)}
                y={paddingTop}
                width={Math.abs(dragStart - dragCurrent)}
                height={chartH}
                fill="rgba(79, 70, 229, 0.15)"
                stroke="var(--color-primary)"
                strokeWidth={1.5}
                strokeDasharray="4 3"
                pointerEvents="none"
              />
            )}

            {/* X Axis label (bottom center) */}
            {xAxisLabel && (
              <text
                x={paddingLeft + chartW / 2}
                y={height - 10}
                fill={textColor}
                fontSize={axisFontSize + 1}
                textAnchor="middle"
                fontWeight="bold"
              >
                {xAxisLabel}
              </text>
            )}

            {/* Labels */}
            {chartData.labels.map((l, i) => {
              if (i % labelStep !== 0) return null
              const x = paddingLeft + i * barSpace + barWidth / 2
              const y = height - paddingBottom + (isExportPreview ? 12 : 18)
              return (
                <text
                  key={i}
                  x={x}
                  y={y}
                  fill={mutedColor}
                  fontSize={axisFontSize}
                  textAnchor="end"
                  transform={`rotate(-45, ${x}, ${y})`}
                >
                  {formatLabel(l)}
                </text>
              )
            })}
          </svg>

          {/* Floating Tooltip inside container (Absolute coordinates matched with SVG space) */}
          {tooltip && (() => {
            const flipBelow = tooltip.y < 120
            const clampedLeft = Math.max(80, Math.min(tooltip.x, Math.max(80, width - 80)))
            return (
              <div
                className="absolute pointer-events-none bg-spatio-surface border border-spatio-border shadow-lg px-2.5 py-1.5 rounded-lg text-[10px] text-spatio-text z-50 transition-all duration-100 backdrop-blur-sm"
                style={{
                  left: `${clampedLeft}px`,
                  top: flipBelow ? `${tooltip.y + 12}px` : `${tooltip.y}px`,
                  transform: flipBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)'
                }}
              >
                <div className="text-spatio-muted mb-0.5">{language === 'th' ? `ช่วงเวลา: ${tooltip.label}` : `Period: ${tooltip.label}`}</div>
                {tooltip.items && tooltip.items.length > 0 ? (
                  <div className="space-y-0.5 min-w-[140px]">
                    {tooltip.items.map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1 truncate max-w-[110px]">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: it.color }} />
                          <span className="truncate">{it.label}</span>
                        </span>
                        <span className="font-bold font-mono">{it.val.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="font-bold text-indigo-600 dark:text-indigo-400">{language === 'th' ? `จำนวน: ${tooltip.val.toLocaleString()} ราย` : `Cases: ${tooltip.val.toLocaleString()}`}</div>
                )}
              </div>
            )
          })()}
                </div>
              </div>
              {isInsideLegend && renderLegend()}
            </div>
            {(legendPosition === 'bottom' || legendPosition === 'right') && renderLegend()}
          </div>
        )
      })()}
    </div>
  )
})
