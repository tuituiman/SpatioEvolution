import React, { useEffect, useState, useMemo, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, type MapWidgetConfig } from '../store/useAppStore'
import { useTranslation } from '../hooks/useTranslation'
import { ensureGeoLevelLoaded, getMap } from '../map/mapController'
import { getCentroid, getLocKeys, getScopeFilters, isInScope } from '../map/layerUtils'
import { HEALTH_ZONES } from '../data/healthZones'
import { cleanName, PROVINCE_CODE_MAP } from '../data/thaiNormalizer'
import { getEffectiveLabelLevels, type LabelLevel } from '../utils/labelHelpers'
import { registry, type GeoFeature } from '../data/registry'
import { clsx } from 'clsx'
import { locationResolver } from '../data/locationResolver'
import { buildSelectionSlice, buildCumulativeSlice } from '../data/aggregator'
import { parseToKey } from '../data/dateParser'
import { getActiveCoordinatesSlice } from '../map/pointLayer'

interface MapCalloutsProps {
  isExportMode?: boolean
}

export const MapCallouts: React.FC<MapCalloutsProps> = ({ isExportMode = false }) => {
  const map = getMap()
  const { language } = useTranslation()
  const {
    mapLabelSource,
    mapLabelColumn,
    mapLabelLimit,
    mapLabelThreshold,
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
    canvasWidgets,
    widgetConfigs,
    showLocationPrefix,
    geoMode,
    groupingMode,
    ingestionMode,
    timelineStartKey,
  } = useAppStore(useShallow(s => ({
    mapLabelSource: s.mapLabelSource,
    mapLabelColumn: s.mapLabelColumn,
    mapLabelLimit: s.mapLabelLimit,
    mapLabelThreshold: s.mapLabelThreshold,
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
    canvasWidgets: s.canvasWidgets,
    widgetConfigs: s.widgetConfigs,
    showLocationPrefix: s.showLocationPrefix,
    geoMode: s.geoMode,
    groupingMode: s.groupingMode,
    ingestionMode: s.ingestionMode,
    timelineStartKey: s.timelineStartKey,
  })))

  const mapWidget = canvasWidgets?.find(w => w.type === 'map')
  const mapConfig = mapWidget ? (widgetConfigs[mapWidget.id] as MapWidgetConfig | undefined) : undefined
  const showCallouts = mapConfig?.showLabelCallouts ?? true


  const dragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
    }
  }, [])

  // Track map moves and zooms to re-project centroid coordinates to screen coordinates
  const [, setMapVersion] = useState(0)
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

  // Ensure GeoJSON needed by active multi-level labels is loaded
  useEffect(() => {
    if (!labelCallouts || mapLabelSource === 'none' || geoMode === 'coordinate') return
    let cancelled = false
    const tasks: Promise<void>[] = []
    if (effectiveLevels.includes('province') || effectiveLevels.includes('region')) {
      tasks.push(ensureGeoLevelLoaded('province'))
    }
    if (effectiveLevels.includes('district')) {
      tasks.push(ensureGeoLevelLoaded('district'))
    }
    if (effectiveLevels.includes('subdistrict')) {
      tasks.push(ensureGeoLevelLoaded('subdistrict'))
    }
    if (tasks.length === 0) return
    Promise.all(tasks).then(() => {
      if (!cancelled) setGeoTick(v => v + 1)
    })
    return () => { cancelled = true }
  }, [effectiveLevels, labelCallouts, mapLabelSource, geoMode])

  useEffect(() => {
    if (!map) return
    const onMove = () => setMapVersion(v => v + 1)
    map.on('move zoom viewreset resize', onMove)
    return () => {
      map.off('move zoom viewreset resize', onMove)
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
  const hasLabelCallouts = Boolean(labelCallouts)
  const stableLayout = useMemo(() => {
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
      const sliceData = getActiveCoordinatesSlice()
      sliceData.forEach(pt => {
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
          if (matchedRow) {
            customVal = String(matchedRow[mapLabelColumn] || '')
          }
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
      const filters = getScopeFilters(scope)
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
      let deepestItems: LayoutItem[] = []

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

      // Apply Density Limit Filters ONLY on deepest level (Upper levels show complete hierarchy names per 1.A)
      if (mapLabelLimit === 'top-5') {
        deepestItems.sort((a, b) => b.resolvedValue - a.resolvedValue)
        deepestItems = deepestItems.slice(0, 5)
      } else if (mapLabelLimit === 'top-10') {
        deepestItems.sort((a, b) => b.resolvedValue - a.resolvedValue)
        deepestItems = deepestItems.slice(0, 10)
      } else if (mapLabelLimit === 'top-20') {
        deepestItems.sort((a, b) => b.resolvedValue - a.resolvedValue)
        deepestItems = deepestItems.slice(0, 20)
      } else if (mapLabelLimit === 'threshold') {
        deepestItems = deepestItems.filter(item => item.resolvedValue >= mapLabelThreshold)
      }

      list = [...upperItems, ...deepestItems]
    }

    // Apply limit filter cleanly for coordinate mode as well
    if (geoMode === 'coordinate') {
      if (mapLabelLimit === 'top-5') {
        list.sort((a, b) => b.resolvedValue - a.resolvedValue)
        list = list.slice(0, 5)
      } else if (mapLabelLimit === 'top-10') {
        list.sort((a, b) => b.resolvedValue - a.resolvedValue)
        list = list.slice(0, 10)
      } else if (mapLabelLimit === 'top-20') {
        list.sort((a, b) => b.resolvedValue - a.resolvedValue)
        list = list.slice(0, 20)
      } else if (mapLabelLimit === 'threshold') {
        list = list.filter(item => item.resolvedValue >= mapLabelThreshold)
      }
    }

    return list
  }, [mapLabelSource, mapLabelColumn, mapLabelLimit, mapLabelThreshold, effectiveLevels, scope, map, rawRows, dataKeys, dictionary, periods, language, hasLabelCallouts, showLocationPrefix, periodSlice, geoMode, geoTick, groupingMode, selectedPeriods, isCumulative, currentStep, timelineStartKey])

  // ─── 3) ข้อมูล label สุดท้าย ───
  const labelData = useMemo(() => {
    if (!stableLayout.length) return []

    return stableLayout.map(item => ({
      ...item,
      value: item.resolvedValue,
    }))
  }, [stableLayout])

  // Drag interaction handler
  const handleDragStart = (e: React.MouseEvent, id: string, initialDx: number, initialDy: number) => {
    e.preventDefault()
    e.stopPropagation()

    dragCleanupRef.current?.()
    setSelectedLabelId(id)

    const startX = e.clientX
    const startY = e.clientY

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const dx = initialDx + (moveEvent.clientX - startX)
      const dy = initialDy + (moveEvent.clientY - startY)
      updateLabelOffset(id, dx, dy)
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

  return (
    <div className="absolute inset-0 pointer-events-none z-[1200] w-full h-full select-none">
      {/* SVG Callout lines overlay */}
      {showCallouts && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none">
          <defs>
            <marker
              id="callout-arrow"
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
            const callout = labelCallouts[item.id]
            const dx = callout?.dx ?? 0
            const dy = callout?.dy ?? 0
            if (dx === 0 && dy === 0) return null

            const screenCentroid = map.latLngToContainerPoint(item.latLng)
            
            // Get specific callout style or global fallback
            const style = { ...globalLabelStyle, ...(callout?.style ?? {}) }
            const strokeColor = style.lineColor || '#f1f5f9'
            const strokeWidth = style.lineWidth || 1.5
            const dashArray = style.lineStyle === 'dashed' ? '4 3' : style.lineStyle === 'dotted' ? '1.5 2' : 'none'

            // Line from target (centroid) to label card center (point + dx, dy)
            return (
              <g key={`line-${item.id}`}>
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
                    markerEnd="url(#callout-arrow)"
                  />
                )}
              </g>
            )
          })}
        </svg>
      )}

      {/* HTML Label badges */}
      {labelData.map(item => {
        const callout = labelCallouts[item.id]
        const dx = callout?.dx ?? 0
        const dy = callout?.dy ?? 0
        
        const screenCentroid = map.latLngToContainerPoint(item.latLng)
        const style = { ...globalLabelStyle, ...(callout?.style ?? {}) }

        // Compile display text (upper levels show name only when multi-level is active)
        let displayHtml = ''
        if (item.nameOnly || mapLabelSource === 'name') {
          displayHtml = item.name
        } else if (mapLabelSource === 'value') {
          displayHtml = item.value.toLocaleString()
        } else if (mapLabelSource === 'name-value') {
          displayHtml = `${item.name} (${item.value.toLocaleString()})`
        } else if (mapLabelSource === 'custom-column') {
          displayHtml = item.customVal || item.name
        }

        const baseFontSize = style.fontSize || 10
        const effectiveFontSize = isMultiLevel
          ? item.isUpper
            ? Math.round(baseFontSize * 1.25)
            : Math.max(8, Math.round(baseFontSize * 0.95))
          : baseFontSize

        const isSelected = selectedLabelId === item.id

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
            onMouseDown={(e) => handleDragStart(e, item.id, dx, dy)}
            onClick={(e) => {
              e.stopPropagation()
              setSelectedLabelId(item.id)
            }}
          >
            <span className={clsx("inline-block font-bold select-none whitespace-nowrap leading-tight pr-0.5", !isExportMode && "tracking-wide")}>
              {displayHtml}
            </span>

            {/* Reset position button if dragged */}
            {(dx !== 0 || dy !== 0) && (
              <button
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  useAppStore.getState().resetLabelOffset(item.id)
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
}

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
