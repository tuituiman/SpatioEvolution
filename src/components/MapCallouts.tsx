import React, { memo, useEffect, useState, useMemo, useRef } from 'react'
import type L from 'leaflet'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, type MapWidgetConfig } from '../store/useAppStore'
import type { Scope } from '../types'
import { useTranslation } from '../hooks/useTranslation'
import { ensureGeoLevelLoaded, getMap } from '../map/mapController'
import { getCentroid, getLocKeys, getScopeFilters, isInScope } from '../map/layerUtils'
import { HEALTH_ZONES } from '../data/healthZones'
import { cleanName, PROVINCE_CODE_MAP } from '../data/thaiNormalizer'
import { getEffectiveLabelLevels, type LabelLevel } from '../utils/labelHelpers'
import { applyLabelLimitFilter } from '../utils/labelFilter'
import { estimateLabelBox, resolveLabelCollisions } from '../utils/labelCollision'
import { registry, type GeoFeature } from '../data/registry'
import { clsx } from 'clsx'
import { locationResolver } from '../data/locationResolver'
import { buildSelectionSlice, buildCumulativeSlice } from '../data/aggregator'
import { parseToKey } from '../data/dateParser'
import { getActiveCoordinatesSlice } from '../map/pointLayer'

interface MapCalloutsProps {
  isExportMode?: boolean
  mapInstance?: L.Map | null
  widgetId?: string
  scopeOverride?: Scope
}

export const MapCallouts: React.FC<MapCalloutsProps> = memo(({
  isExportMode = false,
  mapInstance,
  widgetId,
  scopeOverride,
}) => {
  const { language } = useTranslation()
  const {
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
    selectedLabelId,
    setSelectedLabelId,
    updateLabelOffset,
    currentStep,
    periods,
    dictionary,
    adminLevel,
    scope,
    rawRows,
    dataKeys,
    isCumulative,
    selectedPeriods,
    isPrimaryMap,
    showCallouts,
    mapCustomScope,
    showLocationPrefix,
    geoMode,
    groupingMode,
    timelineStartKey,
    mapReady,
    storeMapVersion,
  } = useAppStore(useShallow(s => {
    const primaryMapId = s.canvasWidgets?.find(w => w.type === 'map')?.id
    const targetWidget = widgetId
      ? s.canvasWidgets?.find(w => w.id === widgetId)
      : s.canvasWidgets?.find(w => w.type === 'map')
    const targetCfg = targetWidget ? (s.widgetConfigs[targetWidget.id] as MapWidgetConfig | undefined) : undefined
    return {
      mapLabelSource: s.mapLabelSource,
      mapLabelColumn: s.mapLabelColumn,
      mapLabelLimit: s.mapLabelLimit,
      mapLabelThreshold: s.mapLabelThreshold,
      mapLabelTopPerArea: s.mapLabelTopPerArea,
      mapLabelAvoidOverlap: s.mapLabelAvoidOverlap,
      mapLabelNameLevel: s.mapLabelNameLevel,
      mapLabelLevels: s.mapLabelLevels,
      labelCallouts: s.labelCallouts,
      globalLabelStyle: s.globalLabelStyle,
      selectedLabelId: s.selectedLabelId,
      setSelectedLabelId: s.setSelectedLabelId,
      updateLabelOffset: s.updateLabelOffset,
      currentStep: s.currentStep,
      periods: s.periods,
      dictionary: s.dictionary,
      adminLevel: s.adminLevel,
      scope: s.scope,
      rawRows: s.rawRows,
      dataKeys: s.dataKeys,
      isCumulative: s.isCumulative,
      selectedPeriods: s.selectedPeriods,
      isPrimaryMap: !widgetId || widgetId === primaryMapId,
      showCallouts: targetCfg?.showLabelCallouts ?? true,
      mapCustomScope: targetCfg?.customScope ?? null,
      showLocationPrefix: s.showLocationPrefix,
      geoMode: s.geoMode,
      groupingMode: s.groupingMode,
      timelineStartKey: s.timelineStartKey,
      mapReady: s.mapReady,
      storeMapVersion: s.mapVersion,
    }
  }))

  const map = useMemo(() => {
    void mapReady
    void storeMapVersion
    return mapInstance !== undefined ? mapInstance : getMap()
  }, [mapInstance, mapReady, storeMapVersion])

  const effectiveScope = scopeOverride ?? mapCustomScope ?? scope
  const markerId = `callout-arrow-${(widgetId || 'main').replace(/[^a-zA-Z0-9_-]/g, '_')}`


  const dragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
    }
  }, [])

  // Track map moves and zooms to re-project centroid coordinates to screen coordinates
  const [mapVersion, setMapVersion] = useState(0)
  const [geoTick, setGeoTick] = useState(0)

  useEffect(() => {
    const onGeoLoad = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(onGeoLoad)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(onGeoLoad)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])

  const effectiveLevels = useMemo(
    () => getEffectiveLabelLevels(mapLabelLevels, mapLabelNameLevel, adminLevel),
    [mapLabelLevels, mapLabelNameLevel, adminLevel]
  )
  const isMultiLevel = geoMode !== 'coordinate' && effectiveLevels.length > 1

  const hasLabelCallouts = Boolean(labelCallouts)

  // Ensure GeoJSON needed by active multi-level labels is loaded
  useEffect(() => {
    if (!hasLabelCallouts || mapLabelSource === 'none' || geoMode === 'coordinate') return
    let cancelled = false
    const tasks: Promise<void>[] = []
    if (
      (effectiveLevels.includes('province') || effectiveLevels.includes('region')) &&
      registry.getFeatures('province').length === 0
    ) {
      tasks.push(ensureGeoLevelLoaded('province'))
    }
    if (effectiveLevels.includes('district') && registry.getFeatures('district').length === 0) {
      tasks.push(ensureGeoLevelLoaded('district'))
    }
    if (effectiveLevels.includes('subdistrict') && registry.getFeatures('subdistrict').length === 0) {
      tasks.push(ensureGeoLevelLoaded('subdistrict'))
    }
    if (tasks.length === 0) return
    Promise.all(tasks).then(() => {
      if (!cancelled) setGeoTick(v => v + 1)
    }).catch(err => console.warn('[MapCallouts] GeoJSON lazy-load error:', err))
    return () => { cancelled = true }
  }, [effectiveLevels, hasLabelCallouts, mapLabelSource, geoMode])

  useEffect(() => {
    if (!map) return
    let rafId: number | null = null
    const onMove = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        setMapVersion(v => v + 1)
      })
    }
    map.on('move zoom viewreset resize', onMove)
    return () => {
      map.off('move zoom viewreset resize', onMove)
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [map])

  const periodSlice = useMemo(() => {
    if (periods.length === 0 || !dictionary) return {}
    const period = periods[currentStep]
    if (!period) return {}

    if (selectedPeriods.size > 1) {
      return buildSelectionSlice(dictionary, periods, selectedPeriods).__selection__ || {}
    } else if (isCumulative) {
      const rawStartIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
      const startIdx = rawStartIdx >= 0 && rawStartIdx <= currentStep ? rawStartIdx : 0
      return buildCumulativeSlice(dictionary, periods, currentStep, startIdx).__cumulative__ || {}
    }
    return dictionary[period.key] || {}
  }, [dictionary, periods, currentStep, isCumulative, selectedPeriods, timelineStartKey])

  // ─── Helper: ดึงค่าจาก slice ตาม adminLevel ───
  const lookupValue = (
    slice: Record<string, any>,
    level: string,
    pCode: string,
    aCode: string,
    tCode: string,
  ): number => {
    if (level === 'province') return slice[pCode]?._total ?? 0
    if (level === 'district') return slice[pCode]?.districts?.[aCode]?._total ?? 0
    return slice[pCode]?.districts?.[aCode]?.subdistricts?.[tCode] ?? 0
  }

  // ─── 1) คำนวณค่าสูงสุดของแต่ละพื้นที่ข้ามทุก period (สำหรับ top-N / threshold ที่คงที่) ───
  // ─── 2) Layout คงที่: ตำแหน่ง + ชื่อ + พื้นที่ที่จะแสดง (ไม่ขึ้นกับเฟรมปัจจุบัน) ───
  const stableLayout = useMemo(() => {
    void geoTick
    if (!hasLabelCallouts || !map || mapLabelSource === 'none') return []

    type LayoutItem = {
      id: string
      name: string
      resolvedValue: number
      featureValue: number
      latLng: [number, number]
      customVal?: string
      nameLevelCode: string
      nameLevelResolved: LabelLevel | 'coordinate'
      isUpper: boolean
      nameOnly: boolean
      pCode: string
      aCode: string
      tCode: string
    }

    let list: LayoutItem[] = []

    if (geoMode === 'coordinate') {
      const sliceData = getActiveCoordinatesSlice(undefined, effectiveScope)
      const coordCustomMap = new Map<string, string>()
      if (mapLabelSource === 'custom-column' && mapLabelColumn && rawRows.length > 0 && dataKeys.lat && dataKeys.lng) {
        const activePeriodKeys = new Set<string>()
        if (selectedPeriods.size > 0) {
          selectedPeriods.forEach(k => activePeriodKeys.add(k))
        } else if (isCumulative && periods.length > 0) {
          const rawStartIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
          const safeStart = rawStartIdx >= 0 && rawStartIdx <= currentStep ? rawStartIdx : 0
          periods.slice(safeStart, currentStep + 1).forEach(p => activePeriodKeys.add(p.key))
        } else if (periods[currentStep]) {
          activePeriodKeys.add(periods[currentStep].key)
        }
        for (let i = 0; i < rawRows.length; i++) {
          const row = rawRows[i]
          if (dataKeys.date) {
            const k = parseToKey(row[dataKeys.date], groupingMode)
            if (!activePeriodKeys.has(k)) continue
          }
          const rowLat = parseFloat(String(row[dataKeys.lat] ?? '').trim())
          const rowLng = parseFloat(String(row[dataKeys.lng] ?? '').trim())
          if (!Number.isFinite(rowLat) || !Number.isFinite(rowLng)) continue
          const valStr = String(row[mapLabelColumn] ?? '')
          if (!valStr) continue
          const rColor = dataKeys.color ? String(row[dataKeys.color] ?? '').trim() : ''
          const baseKey = `${rowLat.toFixed(5)}_${rowLng.toFixed(5)}`
          if (rColor) coordCustomMap.set(`${baseKey}|${rColor}`, valStr)
          if (!coordCustomMap.has(baseKey)) coordCustomMap.set(baseKey, valStr)
        }
      }

      sliceData.forEach(pt => {
        if (pt.value <= 0 && !pt.color) return

        const id = pt.color
          ? `point_${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}_${pt.color}`
          : `point_${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}`

        let customVal = ''
        if (mapLabelSource === 'custom-column' && mapLabelColumn) {
          const baseKey = `${pt.lat.toFixed(5)}_${pt.lng.toFixed(5)}`
          customVal = (pt.color ? coordCustomMap.get(`${baseKey}|${pt.color}`) : undefined) ?? coordCustomMap.get(baseKey) ?? ''
        }

        list.push({
          id,
          name: pt.label || (language === 'th' ? 'จุดพิกัด' : 'Point'),
          resolvedValue: pt.value,
          featureValue: pt.value,
          latLng: [pt.lat, pt.lng],
          customVal,
          nameLevelCode: id,
          nameLevelResolved: 'coordinate',
          isUpper: false,
          nameOnly: false,
          pCode: '',
          aCode: '',
          tCode: ''
        })
      })
    } else {
      const filters = getScopeFilters(effectiveScope)
      const deepestLevel = effectiveLevels[effectiveLevels.length - 1]
      const multi = effectiveLevels.length > 1

      // Pre-index custom column by resolved area code (filtered by active period slice if date column exists)
      const customByCode = new Map<string, string>()
      if (mapLabelSource === 'custom-column' && mapLabelColumn && rawRows.length > 0 && locationResolver.isReady()) {
        let activeKeys: Set<string> | null = null
        if (dataKeys.date && periods.length > 0) {
          if (selectedPeriods.size > 1) {
            activeKeys = selectedPeriods
          } else if (isCumulative) {
            const rawStartIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
            const startIdx = rawStartIdx >= 0 && rawStartIdx <= currentStep ? rawStartIdx : 0
            activeKeys = new Set(periods.slice(startIdx, currentStep + 1).map(p => p.key))
          } else if (periods[currentStep]) {
            activeKeys = new Set([periods[currentStep].key])
          }
        }
        rawRows.forEach(row => {
          if (activeKeys && dataKeys.date) {
            const k = parseToKey(row[dataKeys.date], groupingMode)
            if (!activeKeys.has(k)) return
          }
          const resolvedRow = locationResolver.resolve(
            dataKeys.province ? String(row[dataKeys.province] || '') : '',
            dataKeys.district ? String(row[dataKeys.district] || '') : '',
            dataKeys.subdistrict ? String(row[dataKeys.subdistrict] || '') : ''
          )
          if (!resolvedRow) return
          const codeKey = deepestLevel === 'province'
            ? resolvedRow.pCode
            : deepestLevel === 'district'
              ? resolvedRow.aCode
              : deepestLevel === 'subdistrict'
                ? resolvedRow.tCode
                : ''
          if (codeKey) {
            const valStr = String(row[mapLabelColumn] ?? '').trim()
            if (valStr) customByCode.set(codeKey, valStr)
          }
        })
      }

      const upperItems: LayoutItem[] = []
      const deepestItems: LayoutItem[] = []

      const isAdminFeatureInLevelScope = (lvl: 'province' | 'district' | 'subdistrict', pCode: string, aCode: string, tCode: string): boolean => {
        if (!filters.rules) return true
        if (lvl === 'province') return !filters.scopePCodes || filters.scopePCodes.has(pCode)
        if (lvl === 'district') {
          return filters.rules.some(r => (r.pCodes === null || r.pCodes.has(pCode)) && (!r.aCode || r.aCode === aCode))
        }
        return isInScope(pCode, aCode, filters, tCode)
      }

      effectiveLevels.forEach(lvl => {
        const isUpper = multi && lvl !== deepestLevel

        if (lvl === 'region') {
          const provFeatures = registry.getFeatures('province')
          HEALTH_ZONES.forEach(zone => {
            const matchedProvs = provFeatures.filter(f => {
              const keys = getLocKeys(f.properties, 'province')
              if (filters.scopePCodes && !filters.scopePCodes.has(keys.pCode)) return false
              const canonicalProv = PROVINCE_CODE_MAP[keys.pCode] || String(f.properties.P_Name_T ?? '')
              return zone.provinces.includes(cleanName(canonicalProv))
            })
            if (matchedProvs.length === 0) return

            let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity
            let zoneVal = 0
            matchedProvs.forEach(f => {
              const c = getCentroid(f)
              if (c) {
                if (c[0] < minLat) minLat = c[0]
                if (c[0] > maxLat) maxLat = c[0]
                if (c[1] < minLng) minLng = c[1]
                if (c[1] > maxLng) maxLng = c[1]
              }
              const keys = getLocKeys(f.properties, 'province')
              if (periodSlice) zoneVal += lookupValue(periodSlice, 'province', keys.pCode, '', '')
            })

            const latLng: [number, number] = isFinite(minLat)
              ? [(minLat + maxLat) / 2, (minLng + maxLng) / 2]
              : [(zone.bounds[0][0] + zone.bounds[1][0]) / 2, (zone.bounds[0][1] + zone.bounds[1][1]) / 2]

            const baseName = language === 'en'
              ? `Region ${zone.id}`
              : showLocationPrefix
                ? zone.label
                : `เขต ${zone.id}`

            const item: LayoutItem = {
              id: `region:${zone.id}`,
              name: baseName,
              resolvedValue: zoneVal,
              featureValue: zoneVal,
              latLng,
              nameLevelCode: `region:${zone.id}`,
              nameLevelResolved: 'region',
              isUpper,
              nameOnly: isUpper,
              pCode: '',
              aCode: '',
              tCode: '',
            }
            if (isUpper) upperItems.push(item)
            else deepestItems.push(item)
          })
          return
        }

        const features = registry.getFeatures(lvl)
        features.forEach((f: GeoFeature) => {
          const { p: pName, a: aName, t: tName, pCode, aCode, tCode } = getLocKeys(f.properties, lvl)

          if (!isAdminFeatureInLevelScope(lvl, pCode, aCode, tCode)) return

          const labelCode = lvl === 'province' ? pCode : lvl === 'district' ? aCode : tCode
          let dispName = lvl === 'province' ? pName : lvl === 'district' ? aName : tName
          const resolved = locationResolver.getByCode(labelCode)
          if (resolved) {
            if (language === 'en') {
              dispName = (lvl === 'province' ? resolved.pNameEn : lvl === 'district' ? resolved.aNameEn : resolved.tNameEn) || dispName
            } else {
              dispName = (lvl === 'province' ? resolved.pName : lvl === 'district' ? resolved.aName : resolved.tName) || dispName
            }
          }
          if (language !== 'en' && !showLocationPrefix) {
            dispName = stripThaiPrefix(dispName, lvl)
          }

          const latLng = getCentroid(f)
          if (!latLng || isNaN(latLng[0]) || isNaN(latLng[1])) return

          const resolvedValue = periodSlice ? lookupValue(periodSlice, lvl, pCode, aCode, tCode) : 0
          const customVal = (!isUpper && mapLabelSource === 'custom-column' && mapLabelColumn)
            ? (customByCode.get(labelCode) || '')
            : ''

          const item: LayoutItem = {
            id: labelCode,
            name: dispName,
            resolvedValue,
            featureValue: resolvedValue,
            latLng,
            customVal,
            nameLevelCode: labelCode,
            nameLevelResolved: lvl,
            isUpper,
            nameOnly: isUpper,
            pCode,
            aCode,
            tCode,
          }
          if (isUpper) upperItems.push(item)
          else deepestItems.push(item)
        })
      })

      // Apply Density Limit Filters ONLY on deepest level (Upper levels show complete hierarchy names)
      const filteredDeepest = applyLabelLimitFilter(
        deepestItems.map(item => ({ ...item, val: item.resolvedValue })),
        {
          limit: mapLabelLimit,
          threshold: mapLabelThreshold,
          scope: effectiveScope,
          geoMode: 'admin',
          perArea: mapLabelTopPerArea,
        }
      )

      list = [...upperItems, ...filteredDeepest]
    }

    // Apply limit filter cleanly for coordinate mode as well
    if (geoMode === 'coordinate') {
      list = applyLabelLimitFilter(
        list.map(item => ({ ...item, val: item.resolvedValue })),
        {
          limit: mapLabelLimit,
          threshold: mapLabelThreshold,
          scope: effectiveScope,
          geoMode: 'coordinate',
          perArea: mapLabelTopPerArea,
        }
      )
    }

    return list
  }, [mapLabelSource, mapLabelColumn, mapLabelLimit, mapLabelThreshold, mapLabelTopPerArea, effectiveLevels, effectiveScope, map, rawRows, dataKeys, periods, language, hasLabelCallouts, showLocationPrefix, periodSlice, geoMode, geoTick, groupingMode, selectedPeriods, isCumulative, currentStep, timelineStartKey])

  // ─── 3) ข้อมูล label สุดท้าย + แก้การซ้อนทับอัตโนมัติ ───
  const labelData = useMemo(() => {
    if (!stableLayout.length || !map) return []
    void mapVersion

    const size = map.getSize()
    const baseEntries = stableLayout.map(item => {
      const calloutKey = widgetId ? `${widgetId}::${item.id}` : item.id
      const callout = labelCallouts[calloutKey] ?? (isPrimaryMap ? labelCallouts[item.id] : undefined)
      const style = { ...globalLabelStyle, ...(callout?.style ?? {}) }
      let displayHtml = ''
      if (item.nameOnly || mapLabelSource === 'name') {
        displayHtml = item.name
      } else if (mapLabelSource === 'value') {
        displayHtml = item.resolvedValue.toLocaleString()
      } else if (mapLabelSource === 'name-value') {
        displayHtml = `${item.name} (${item.resolvedValue.toLocaleString()})`
      } else if (mapLabelSource === 'custom-column') {
        displayHtml = item.customVal || item.name
      }
      const baseFontSize = style.fontSize || 10
      const effectiveFontSize = isMultiLevel
        ? item.isUpper
          ? Math.round(baseFontSize * 1.25)
          : Math.max(8, Math.round(baseFontSize * 0.95))
        : baseFontSize
      const pt = map.latLngToContainerPoint(item.latLng)
      const box = estimateLabelBox(displayHtml, effectiveFontSize)
      return {
        item,
        calloutKey,
        callout,
        style,
        displayHtml,
        effectiveFontSize,
        screenCentroid: pt,
        manualDx: callout?.dx ?? 0,
        manualDy: callout?.dy ?? 0,
        box,
      }
    })

    const resolvedMap = resolveLabelCollisions(
      baseEntries.map(e => ({
        id: e.item.id,
        cx: e.screenCentroid.x,
        cy: e.screenCentroid.y,
        width: e.box.width,
        height: e.box.height,
        manualDx: e.manualDx,
        manualDy: e.manualDy,
        isUpper: e.item.isUpper,
        val: e.item.resolvedValue,
      })),
      {
        enabled: mapLabelAvoidOverlap,
        containerWidth: size.x,
        containerHeight: size.y,
        scale: 1,
      }
    )

    return baseEntries.map(e => {
      const col = resolvedMap.get(e.item.id) ?? {
        dx: e.manualDx,
        dy: e.manualDy,
        autoShifted: false,
        showAutoLeader: false,
      }
      return {
        ...e.item,
        calloutKey: e.calloutKey,
        value: e.item.resolvedValue,
        callout: e.callout,
        style: e.style,
        displayHtml: e.displayHtml,
        effectiveFontSize: e.effectiveFontSize,
        screenCentroid: e.screenCentroid,
        manualDx: e.manualDx,
        manualDy: e.manualDy,
        dx: col.dx,
        dy: col.dy,
        autoShifted: col.autoShifted,
        showAutoLeader: col.showAutoLeader,
      }
    })
  }, [stableLayout, map, mapVersion, widgetId, isPrimaryMap, labelCallouts, globalLabelStyle, mapLabelSource, isMultiLevel, mapLabelAvoidOverlap])

  // Drag interaction handler
  const handleDragStart = (e: React.MouseEvent, calloutKey: string, initialDx: number, initialDy: number) => {
    e.preventDefault()
    e.stopPropagation()

    dragCleanupRef.current?.()
    setSelectedLabelId(calloutKey)

    const startX = e.clientX
    const startY = e.clientY

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const dx = initialDx + (moveEvent.clientX - startX)
      const dy = initialDy + (moveEvent.clientY - startY)
      updateLabelOffset(calloutKey, dx, dy)
    }

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', cleanup)
      dragCleanupRef.current = null
    }

    dragCleanupRef.current = cleanup
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', cleanup)
  }

  if (!labelCallouts || mapLabelSource === 'none' || !map || labelData.length === 0) return null

  const mapSize = map.getSize()

  return (
    <div className="absolute inset-0 pointer-events-none z-[1200] w-full h-full select-none">
      {/* SVG Callout lines overlay */}
      {showCallouts && (
        <svg
          width={mapSize.x > 0 ? mapSize.x : undefined}
          height={mapSize.y > 0 ? mapSize.y : undefined}
          viewBox={mapSize.x > 0 && mapSize.y > 0 ? `0 0 ${mapSize.x} ${mapSize.y}` : undefined}
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          <defs>
            <marker
              id={markerId}
              markerWidth="6"
              markerHeight="5"
              refX="5"
              refY="2.5"
              orient="auto"
            >
              <polygon points="0 0, 6 2.5, 0 5" fill="#f43f5e" />
            </marker>
          </defs>

          {labelData.map(item => {
            const { dx, dy, manualDx, manualDy, showAutoLeader, screenCentroid, style } = item
            const hasManualMove = manualDx !== 0 || manualDy !== 0
            if (dx === 0 && dy === 0) return null
            if (!hasManualMove && !showAutoLeader) return null

            const strokeColor = style.lineColor || '#f1f5f9'
            const strokeWidth = hasManualMove ? (style.lineWidth || 1.5) : Math.max(0.9, (style.lineWidth || 1.5) * 0.75)
            const dashArray = style.lineStyle === 'dashed' ? '4 3' : style.lineStyle === 'dotted' ? '1.5 2' : 'none'

            // Line from target (centroid) to label card center (point + dx, dy)
            return (
              <g key={`line-${item.id}`} opacity={hasManualMove ? 1 : 0.75}>
                {/* Leader Line */}
                <line
                  x1={screenCentroid.x}
                  y1={screenCentroid.y}
                  x2={screenCentroid.x + dx}
                  y2={screenCentroid.y + dy}
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dashArray}
                  className="drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]"
                />
                
                {/* Target pointer marker */}
                {style.markerType === 'dot' && (
                  <circle
                    cx={screenCentroid.x}
                    cy={screenCentroid.y}
                    r="3.5"
                    fill={strokeColor}
                    stroke="#000000"
                    strokeWidth="1"
                    className="drop-shadow-md"
                  />
                )}
                {style.markerType === 'arrow' && (
                  <line
                    x1={screenCentroid.x + dx * 0.1}
                    y1={screenCentroid.y + dy * 0.1}
                    x2={screenCentroid.x}
                    y2={screenCentroid.y}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    markerEnd={`url(#${markerId})`}
                  />
                )}
              </g>
            )
          })}
        </svg>
      )}

      {/* HTML Label badges */}
      {labelData.map(item => {
        const { dx, dy, calloutKey, screenCentroid, style, displayHtml, effectiveFontSize } = item
        const isSelected = selectedLabelId === calloutKey || (isPrimaryMap && selectedLabelId === item.id)

        return (
          <div
            key={`label-${item.id}`}
            style={{
              position: 'absolute',
              left: `${screenCentroid.x + dx}px`,
              top: `${screenCentroid.y + dy}px`,
              transform: 'translate(-50%, -50%)',
              fontSize: `${effectiveFontSize}px`,
              zIndex: item.isUpper ? 25 : 20,
              color: style.color || '#ffffff',
              backgroundColor: isExportMode ? 'transparent' : (style.bgOpacity !== undefined ? `rgba(${hexToRgb(style.bgColor || '#0f172a')}, ${style.bgOpacity})` : style.bgColor || '#0f172a'),
              borderColor: isExportMode ? 'transparent' : (style.borderColor || '#475569'),
              borderWidth: isExportMode ? 0 : `${style.borderWidth ?? 1}px`,
              borderStyle: isExportMode ? 'none' : (style.borderStyle || 'solid'),
              borderRadius: `${style.borderRadius ?? 4}px`,
              textShadow: isExportMode
                ? createTextOutline(style.textStrokeWidth ?? 1.5, style.textStrokeColor || '#000000')
                : '0 0 2px #000',
              boxShadow: isExportMode ? 'none' : (isSelected ? '0 0 0 2px #4f46e5, 0 10px 15px -3px rgba(0,0,0,0.5)' : '0 4px 6px -1px rgba(0,0,0,0.3)'),
              fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
            }}
            className={clsx(
              "px-2 py-0.5 pointer-events-auto cursor-move transition-shadow z-[20] flex items-center gap-1",
              isSelected && "ring-2 ring-indigo-500/80"
            )}
            onMouseDown={(e) => handleDragStart(e, calloutKey, dx, dy)}
            onClick={(e) => {
              e.stopPropagation()
              setSelectedLabelId(calloutKey)
            }}
          >
            <span className={clsx("inline-block font-bold select-none whitespace-nowrap leading-tight pr-0.5", !isExportMode && "tracking-wide")}>
              {displayHtml}
            </span>

            {/* Reset position button if manually dragged */}
            {(item.manualDx !== 0 || item.manualDy !== 0) && (
              <button
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  const st = useAppStore.getState()
                  st.resetLabelOffset(calloutKey)
                  if (isPrimaryMap && calloutKey !== item.id) {
                    st.resetLabelOffset(item.id)
                  }
                  if (isSelected) setSelectedLabelId(null)
                }}
                className="no-export w-3.5 h-3.5 rounded bg-spatio-bg hover:bg-spatio-border text-[8px] flex items-center justify-center shrink-0 border border-spatio-border font-mono transition-colors text-spatio-muted cursor-pointer"
                title={language === 'th' ? 'กลับตำแหน่งเดิม' : 'Reset Position'}
              >
                ↺
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
})

function hexToRgb(hex: string): string {
  let c = hex.replace('#', '').trim()
  if (c.length === 3) {
    c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2]
  }
  const r = parseInt(c.substring(0, 2), 16)
  const g = parseInt(c.substring(2, 4), 16)
  const b = parseInt(c.substring(4, 6), 16)
  if (isNaN(r) || isNaN(g) || isNaN(b)) return '15, 23, 42'
  return `${r}, ${g}, ${b}`
}

function createTextOutline(width: number, color: string): string {
  if (width <= 0) return 'none'
  const shadows = []
  const step = width <= 1 ? 0.5 : 1
  for (let x = -width; x <= width; x += step) {
    for (let y = -width; y <= width; y += step) {
      if (x === 0 && y === 0) continue
      if (x * x + y * y <= width * width) {
        shadows.push(`${x}px ${y}px 0 ${color}`)
      }
    }
  }
  shadows.push(`0px 0px 2px rgba(0,0,0,0.8)`)
  return shadows.join(', ')
}

function stripThaiPrefix(name: string, level: LabelLevel): string {
  if (!name) return ''
  if (level === 'region') {
    return name.replace(/^เขตสุขภาพที่\s*/, 'เขต ')
  } else if (level === 'province') {
    return name.replace(/^จังหวัด/, '')
  } else if (level === 'district') {
    return name.replace(/^(อำเภอ|เขต)/, '')
  } else if (level === 'subdistrict') {
    return name.replace(/^(ตำบล|แขวง)/, '')
  }
  return name
}
