import React, { useMemo, useEffect, useState, useRef } from 'react'
import { clsx } from 'clsx'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, type LegendWidgetConfig, type MapWidgetConfig } from '../../store/useAppStore'
import { getMap } from '../../map/mapController'
import { computeActiveLegendBands } from '../../utils/legendHelpers'
import { resolveLegendWidgetBands } from '../../utils/exportScaleEngine'
import { registry } from '../../data/registry'
import { MapCallouts } from '../MapCallouts'
import { CanvasWidgetItem } from './CanvasWidgetItem'
import { CanvasContextMenu } from './CanvasContextMenu'
import { ExtraMapWidget } from './ExtraMapWidget'
import { useTranslation } from '../../hooks/useTranslation'

interface Props {
  mapRef: React.RefObject<HTMLDivElement | null>
}

const hexToRgba = (hex: string, alpha: number) => {
  if (!hex || hex === 'transparent') return 'transparent'
  const clean = hex.replace('#', '').trim()
  if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(clean)) return hex
  const full = clean.length === 3 ? clean.split('').map(char => char + char).join('') : clean
  const r = parseInt(full.substring(0, 2), 16)
  const g = parseInt(full.substring(2, 4), 16)
  const b = parseInt(full.substring(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export const CanvasBoard: React.FC<Props> = React.memo(({ mapRef }) => {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const {
    canvasWidgets,
    canvasSettings,
    selectedWidgetId,
    setSelectedWidgetId,
    setIsWidgetInspectorOpen,
    logoUrl,
    logoPlacement,
    logoOpacity,
    annotations,
    arrows,
    setAnnotations,
    setArrows,
    palette,
    customColors,
    globalBreaks,
    breaksStart,
    widgetConfigs,
    mapVersion,
    geoMode,
    pointStyle,
    pointColor,
    pointColorStrategy,
    kdeKernel,
    kdeBandwidthMode,
    kdeBandwidthKm,
    kdeScaleMode,
    kdeWeighted,
    pointCategoryVisual,
    pointCategoryStyles,
    rawRows,
    dataKeys,
    periods,
    currentStep,
    ingestionMode,
    colorMode,
    scope,
    showBaseMap,
    dictionary,
    adminLevel,
    isCumulative,
    selectedPeriods,
    timelineStartKey,
    timelineEndKey,
    scaleStatsToRange,
    groupingMode,
    numClasses,
    isBreaksCustomized,
  } = useAppStore(useShallow(s => ({
    canvasWidgets: s.canvasWidgets,
    canvasSettings: s.canvasSettings,
    selectedWidgetId: s.selectedWidgetId,
    setSelectedWidgetId: s.setSelectedWidgetId,
    setIsWidgetInspectorOpen: s.setIsWidgetInspectorOpen,
    logoUrl: s.logoUrl,
    logoPlacement: s.logoPlacement,
    logoOpacity: s.logoOpacity,
    annotations: s.annotations,
    arrows: s.arrows,
    setAnnotations: s.setAnnotations,
    setArrows: s.setArrows,
    palette: s.palette,
    customColors: s.customColors,
    globalBreaks: s.globalBreaks,
    breaksStart: s.breaksStart,
    widgetConfigs: s.widgetConfigs,
    mapVersion: s.mapVersion,
    geoMode: s.geoMode,
    pointStyle: s.pointStyle,
    pointColor: s.pointColor,
    pointColorStrategy: s.pointColorStrategy,
    kdeKernel: s.kdeKernel,
    kdeBandwidthMode: s.kdeBandwidthMode,
    kdeBandwidthKm: s.kdeBandwidthKm,
    kdeScaleMode: s.kdeScaleMode,
    kdeWeighted: s.kdeWeighted,
    pointCategoryVisual: s.pointCategoryVisual,
    pointCategoryStyles: s.pointCategoryStyles,
    rawRows: s.rawRows,
    dataKeys: s.dataKeys,
    periods: s.periods,
    currentStep: s.currentStep,
    ingestionMode: s.ingestionMode,
    colorMode: s.colorMode,
    scope: s.scope,
    showBaseMap: s.showBaseMap,
    dictionary: s.dictionary,
    adminLevel: s.adminLevel,
    isCumulative: s.isCumulative,
    selectedPeriods: s.selectedPeriods,
    timelineStartKey: s.timelineStartKey,
    timelineEndKey: s.timelineEndKey,
    scaleStatsToRange: s.scaleStatsToRange,
    groupingMode: s.groupingMode,
    numClasses: s.numClasses,
    isBreaksCustomized: s.isBreaksCustomized,
  })))

  const [contextMenu, setContextMenu] = useState<{ x: number, y: number } | null>(null)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => { dragCleanupRef.current?.() }, [])
  const [geoTick, setGeoTick] = useState(0)
  useEffect(() => {
    const cb = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(cb)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(cb)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])

  const mapWidgets = useMemo(() => canvasWidgets.filter(w => w.type === 'map'), [canvasWidgets])
  const mapWidget = mapWidgets[0]
  const extraMapWidgets = useMemo(() => mapWidgets.slice(1), [mapWidgets])
  const widgetTypeMeta = useMemo(() => {
    const byType = new Map<string, string[]>()
    canvasWidgets.forEach(w => {
      const list = byType.get(w.type)
      if (list) list.push(w.id)
      else byType.set(w.type, [w.id])
    })
    const meta: Record<string, { typeIndex: number; totalOfType: number }> = {}
    byType.forEach(ids => {
      ids.forEach((id, idx) => {
        meta[id] = { typeIndex: idx + 1, totalOfType: ids.length }
      })
    })
    return meta
  }, [canvasWidgets])
  const selectCallbacks = useMemo(() => {
    const cbs: Record<string, () => void> = {}
    canvasWidgets.forEach(w => {
      cbs[w.id] = () => setSelectedWidgetId(w.id)
    })
    return cbs
  }, [canvasWidgets, setSelectedWidgetId])
  const primaryMapConfig = mapWidget ? (widgetConfigs[mapWidget.id] as MapWidgetConfig | undefined) : undefined
  const primaryEffectiveScope = primaryMapConfig?.customScope ?? scope
  const primaryShowBaseMap = !canvasSettings.transparentBg && (primaryMapConfig?.showBaseMap ?? showBaseMap)

  // Invalidate map size when widgets geometry or configs change, to make sure Leaflet resizes correctly
  const mapWidth = mapWidget?.w
  const mapHeight = mapWidget?.h
  const mapX = mapWidget?.x
  const mapY = mapWidget?.y

  useEffect(() => {
    const map = getMap()
    if (map) {
      // Small delay to let DOM styles apply
      const timer = setTimeout(() => {
        map.invalidateSize()
      }, 150)
      return () => clearTimeout(timer)
    }
  }, [mapWidth, mapHeight, mapX, mapY, canvasSettings.aspectRatio, canvasWidgets.length, mapVersion])

  // Sync transparent background CSS class on #spatio-map during live preview
  const isTransparentPreview = Boolean(canvasSettings.transparentBg)
  useEffect(() => {
    const el = document.getElementById('spatio-map')
    if (!el) return
    if (isTransparentPreview) {
      el.classList.add('export-transparent-bg')
    } else {
      el.classList.remove('export-transparent-bg')
    }
    return () => {
      el.classList.remove('export-transparent-bg')
    }
  }, [isTransparentPreview, mapVersion])

  // Calculate aspect ratio styling
  const getAspectStyle = () => {
    if (canvasSettings.aspectRatio === '16:9') {
      return { width: '100%', aspectRatio: '16/9' }
    } else if (canvasSettings.aspectRatio === '4:3') {
      return { width: '100%', aspectRatio: '4/3' }
    } else {
      return { width: '100%', aspectRatio: '1.414/1' } // A4 landscape
    }
  }

  // Pre-calculate colors and bands for Legend widget
  const bands = useMemo(
    () => {
      void currentStep
      void isCumulative
      void selectedPeriods
      void timelineStartKey
      void geoTick
      return computeActiveLegendBands({
        globalBreaks,
        breaksStart,
        palette,
        customColors,
        geoMode,
        colorMode,
        pointStyle,
        pointColor,
        pointColorStrategy,
        kdeKernel,
        kdeBandwidthMode,
        kdeBandwidthKm,
        kdeScaleMode,
        kdeWeighted,
        scope,
        adminLevel,
        language,
        pointCategoryVisual,
        pointCategoryStyles,
        rawRows,
        dataKeys,
        periods,
        ingestionMode,
      })
    },
    [
      globalBreaks, breaksStart, palette, customColors, geoMode, colorMode,
      pointStyle, pointColor, pointColorStrategy, kdeKernel, kdeBandwidthMode,
      kdeBandwidthKm, kdeScaleMode, kdeWeighted, scope, adminLevel, language,
      pointCategoryVisual, pointCategoryStyles, rawRows, dataKeys, periods,
      ingestionMode, currentStep, isCumulative, selectedPeriods, timelineStartKey,
      geoTick,
    ]
  )

  const colorScaleMode = canvasSettings.colorScaleMode ?? 'shared-canvas'
  const legendScaleSig = useMemo(() => {
    const mapSig = canvasWidgets
      .filter(w => w.type === 'map')
      .map(w => {
        const mc = widgetConfigs[w.id] as MapWidgetConfig | undefined
        return `${w.id}:${JSON.stringify(mc?.customScope ?? null)}`
      })
      .join(';')
    const legSig = canvasWidgets
      .filter(w => w.type === 'legend')
      .map(w => {
        const lc = widgetConfigs[w.id] as LegendWidgetConfig | undefined
        return `${w.id}:${lc?.linkedMapId ?? ''}:${JSON.stringify(lc?.customBands ?? null)}:${JSON.stringify(lc?.customLabels ?? null)}`
      })
      .join(';')
    return `${mapSig}|${legSig}`
  }, [canvasWidgets, widgetConfigs])
  const legendBandsById = useMemo(() => {
    void currentStep
    void geoTick
    const latest = useAppStore.getState()
    const stateSnap = {
      canvasSettings: { colorScaleMode },
      canvasWidgets: latest.canvasWidgets,
      widgetConfigs: latest.widgetConfigs,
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
      breaksStart,
      palette,
      customColors,
      colorMode,
      pointStyle,
      pointColor,
      pointColorStrategy,
      kdeKernel,
      kdeBandwidthMode,
      kdeBandwidthKm,
      kdeScaleMode,
      kdeWeighted,
      language,
      pointCategoryVisual,
      pointCategoryStyles,
      ingestionMode,
    }
    const map: Record<string, ReturnType<typeof resolveLegendWidgetBands>> = {}
    latest.canvasWidgets.forEach(w => {
      if (w.type === 'legend') {
        map[w.id] = resolveLegendWidgetBands(stateSnap, w.id)
      }
    })
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    legendScaleSig, colorScaleMode, scope, dictionary, rawRows,
    periods, currentStep, adminLevel, geoMode, isCumulative, selectedPeriods, timelineStartKey,
    timelineEndKey, numClasses, scaleStatsToRange, dataKeys, groupingMode,
    globalBreaks, breaksStart, palette, customColors, colorMode, pointStyle,
    pointColor, pointColorStrategy, kdeKernel, kdeBandwidthMode, kdeBandwidthKm, kdeScaleMode,
    kdeWeighted, language, geoTick,
    pointCategoryVisual, pointCategoryStyles, ingestionMode, isBreaksCustomized,
  ])

  // Dragging annotations (labels and arrows) with Pointer Capture
  const handleAnnotationPointerDown = (
    e: React.PointerEvent,
    type: 'text' | 'arrow-tail' | 'arrow-head',
    id: string
  ) => {
    if (e.button !== 0) return // Left click only
    e.preventDefault()
    e.stopPropagation()

    const captureArea = document.getElementById('spatio-capture-area')
    if (!captureArea) return

    const rect = captureArea.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture(e.pointerId)
    } catch { /* ignore */ }

    const startX = e.clientX
    const startY = e.clientY

    const currentState = useAppStore.getState()
    const originalAnn = currentState.annotations.find(a => a.id === id)
    const originalArrow = currentState.arrows.find(a => a.id === id)

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY

      const dxPercent = (dx / rect.width) * 100
      const dyPercent = (dy / rect.height) * 100
      const latest = useAppStore.getState()

      if (type === 'text' && originalAnn) {
        const newAnnotations = latest.annotations.map(a =>
          a.id === id
            ? {
                ...a,
                x: Math.max(0, Math.min(100, originalAnn.x + dxPercent)),
                y: Math.max(0, Math.min(100, originalAnn.y + dyPercent))
              }
            : a
        )
        latest.setAnnotations(newAnnotations)
      } else if (type === 'arrow-tail' && originalArrow) {
        const newArrows = latest.arrows.map(a =>
          a.id === id
            ? {
                ...a,
                x1: Math.max(0, Math.min(100, originalArrow.x1 + dxPercent)),
                y1: Math.max(0, Math.min(100, originalArrow.y1 + dyPercent))
              }
            : a
        )
        latest.setArrows(newArrows)
      } else if (type === 'arrow-head' && originalArrow) {
        const newArrows = latest.arrows.map(a =>
          a.id === id
            ? {
                ...a,
                x2: Math.max(0, Math.min(100, originalArrow.x2 + dxPercent)),
                y2: Math.max(0, Math.min(100, originalArrow.y2 + dyPercent))
              }
            : a
        )
        latest.setArrows(newArrows)
      }
    }

    const detachListeners = () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      target.removeEventListener('lostpointercapture', cleanup)
      if (dragCleanupRef.current === detachListeners) dragCleanupRef.current = null
    }

    const cleanup = (upEvent: Event) => {
      const ptrId = 'pointerId' in upEvent ? (upEvent as PointerEvent).pointerId : undefined
      try {
        if (ptrId !== undefined && target.hasPointerCapture(ptrId)) {
          target.releasePointerCapture(ptrId)
        }
      } catch { /* ignore */ } finally {
        detachListeners()
      }
    }

    dragCleanupRef.current = detachListeners
    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
    target.addEventListener('lostpointercapture', cleanup)
  }

  // Handle Delete Key for selected widget
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't delete if user is typing/selecting in a form control
      const activeTag = document.activeElement?.tagName
      if (
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        activeTag === 'SELECT' ||
        activeTag === 'BUTTON' ||
        (document.activeElement as HTMLElement)?.isContentEditable
      ) {
        return
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedWidgetId) {
        useAppStore.getState().deleteCanvasWidget(selectedWidgetId)
        setSelectedWidgetId(null)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedWidgetId, setSelectedWidgetId])
  // Handle Custom Event for opening context menu from external buttons
  useEffect(() => {
    const handleContextMenuEvent = (e: CustomEvent<{x: number, y: number}>) => {
      setContextMenu({ x: e.detail.x, y: e.detail.y })
    }
    window.addEventListener('open-canvas-context-menu', handleContextMenuEvent as EventListener)
    return () => window.removeEventListener('open-canvas-context-menu', handleContextMenuEvent as EventListener)
  }, [])

  return (
    <div
      id="spatio-capture-area"
      style={{
        maxWidth: canvasSettings.aspectRatio === 'A4-landscape' ? '1120px' : '1200px',
        ...getAspectStyle(),
        ...(isTransparentPreview
          ? {}
          : { backgroundColor: canvasSettings.theme === 'dark' ? '#0f172a' : '#ffffff' }),
        position: 'relative',
        fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
      }}
      className={clsx(
        'shadow-2xl overflow-hidden border transition-colors duration-300 relative select-none font-sans',
        isTransparentPreview && 'spatio-checkerboard',
        canvasSettings.theme === 'dark' ? 'border-slate-800' : 'border-slate-200'
      )}
      onClick={() => {
        setSelectedWidgetId(null)
        setIsWidgetInspectorOpen(false)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        setContextMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Render Leaflet Map dynamically overlaying the Map Widget geometry inside a wrapper */}
      {mapWidget && (
        <div
          id="spatio-map-export-wrapper"
          className={clsx(
            isTransparentPreview && 'export-transparent-bg',
            !primaryShowBaseMap && 'export-hide-base-pane'
          )}
          style={{
            position: 'absolute',
            left: `${mapWidget.x}%`,
            top: `${mapWidget.y}%`,
            width: `${mapWidget.w}%`,
            height: `${mapWidget.h}%`,
            zIndex: mapWidget.zIndex,
            pointerEvents: 'none',
          }}
        >
          {(() => {
            const mapConfig = widgetConfigs[mapWidget.id] as MapWidgetConfig | undefined
            const shadowValue = (() => {
              switch (mapConfig?.boxShadow) {
                case 'sm': return '0 1px 2px 0 rgba(0,0,0,0.15)'
                case 'md': return '0 4px 6px -1px rgba(0,0,0,0.2), 0 2px 4px -2px rgba(0,0,0,0.15)'
                case 'lg': return '0 10px 15px -3px rgba(0,0,0,0.25), 0 4px 6px -4px rgba(0,0,0,0.2)'
                case 'xl': return '0 20px 25px -5px rgba(0,0,0,0.3), 0 8px 10px -6px rgba(0,0,0,0.25)'
                default: return 'none'
              }
            })()

            const mapStyle = {
              position: 'absolute' as const,
              left: 0,
              top: 0,
              width: '100%',
              height: '100%',
              zIndex: 0,
              backgroundColor: mapConfig?.bgColor && mapConfig?.bgOpacity !== undefined ? hexToRgba(mapConfig.bgColor, mapConfig.bgOpacity) : 'transparent',
              borderWidth: `${mapConfig?.borderWidth ?? 0}px`,
              borderColor: mapConfig?.borderColor || '#334155',
              borderStyle: (mapConfig?.borderWidth ?? 0) > 0 ? 'solid' : 'none',
              borderRadius: `${mapConfig?.borderRadius ?? 12}px`,
              boxShadow: shadowValue,
              overflow: 'hidden',
              pointerEvents: (mapConfig?.isLocked ?? true) ? ('auto' as const) : ('none' as const),
            }

            return (
              <div
                ref={mapRef}
                id="spatio-map"
                style={mapStyle}
              />
            )
          })()}

          {/* Dynamic Map Callouts Overlay inside the wrapper */}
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
              widgetId={mapWidget.id}
              scopeOverride={primaryEffectiveScope}
            />
          </div>
        </div>
      )}

      {/* Render any additional Map Widgets (2..N) with independent Leaflet instances */}
      {extraMapWidgets.map((extraMap) => (
        <ExtraMapWidget
          key={extraMap.id}
          widget={extraMap}
          mapConfig={widgetConfigs[extraMap.id] as MapWidgetConfig | undefined}
          isTransparentPreview={isTransparentPreview}
          aspectRatio={canvasSettings.aspectRatio}
        />
      ))}

      {/* Render other widgets inside the artboard */}
      {canvasWidgets.map((w) => {
        const meta = widgetTypeMeta[w.id]
        return (
          <CanvasWidgetItem
            key={w.id}
            widget={w}
            isSelected={selectedWidgetId === w.id}
            onSelect={selectCallbacks[w.id]}
            bands={w.type === 'legend' ? (legendBandsById[w.id] ?? bands) : bands}
            typeIndex={meta?.typeIndex}
            totalOfType={meta?.totalOfType}
          />
        )
      })}

      {/* 1. Center Background Watermark Logo */}
      {logoUrl && logoPlacement === 'center-bg' && (
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none select-none z-[5]"
          style={{ opacity: logoOpacity }}
        >
          <img
            src={logoUrl}
            alt="Watermark Logo"
            className="max-w-[30vw] max-h-[30vh] object-contain"
            draggable={false}
          />
        </div>
      )}

      {/* 2. Text Annotations Layer */}
      {annotations.map((ann) => (
        <div
          key={ann.id}
          className="absolute group pointer-events-auto cursor-move select-none z-[200] flex items-center gap-1.5 px-2 py-1 rounded bg-slate-950/30 hover:bg-slate-950/60 hover:ring-1 hover:ring-blue-500/55 transition-all touch-none"
          style={{
            left: `${ann.x}%`,
            top: `${ann.y}%`,
            transform: 'translate(-50%, -50%)',
          }}
          onPointerDown={(e) => handleAnnotationPointerDown(e, 'text', ann.id)}
          onClick={(e) => e.stopPropagation()}
        >
          <span
            className="font-bold select-none drop-shadow-[0_2px_2px_rgba(0,0,0,0.95)] font-sans"
            style={{
              color: ann.color || '#ffffff',
              fontSize: `${ann.fontSize || 14}px`,
              textShadow: '0 1px 2px rgba(0, 0, 0, 0.85)',
              fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
            }}
          >
            {ann.text}
          </span>

          <button
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              setAnnotations(annotations.filter((a) => a.id !== ann.id))
            }}
            className="no-export opacity-0 group-hover:opacity-100 p-0.5 bg-red-600 hover:bg-red-500 text-white rounded text-[8px] leading-none transition-opacity cursor-pointer shadow border border-red-700/30 font-bold"
            title={isTh ? 'ลบข้อความ' : 'Delete text'}
          >
            ✕
          </button>
        </div>
      ))}

      {/* 3. Draggable Arrows Vector Overlay */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none z-[190]">
        <defs>
          {arrows.map((arr) => (
            <marker
              key={`marker-${arr.id}`}
              id={`arrow-head-${arr.id}`}
              markerWidth="8"
              markerHeight="6"
              refX="7.5"
              refY="3"
              orient="auto"
            >
              <polygon points="0 0, 8 3, 0 6" fill={arr.color} />
            </marker>
          ))}
        </defs>

        {arrows.map((arr) => {
          const x1 = `${arr.x1}%`
          const y1 = `${arr.y1}%`
          const x2 = `${arr.x2}%`
          const y2 = `${arr.y2}%`

          const midX = (arr.x1 + arr.x2) / 2
          const midY = (arr.y1 + arr.y2) / 2

          return (
            <g key={arr.id} className="pointer-events-auto">
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={arr.color}
                strokeWidth={arr.strokeWidth}
                markerEnd={`url(#arrow-head-${arr.id})`}
                className="drop-shadow-[0_2px_3px_rgba(0,0,0,0.85)]"
              />

              {/* Edit Handles (Tail / Head) */}
              <circle
                cx={x1}
                cy={y1}
                r="6"
                fill="#3b82f6"
                stroke="#ffffff"
                strokeWidth="1.5"
                className="cursor-move no-export pointer-events-auto drop-shadow-md active:scale-125 transition-transform touch-none"
                onPointerDown={(e) => handleAnnotationPointerDown(e, 'arrow-tail', arr.id)}
              >
                <title>{isTh ? 'ลากหางลูกศร' : 'Drag arrow tail'}</title>
              </circle>
              <circle
                cx={x2}
                cy={y2}
                r="6"
                fill="#ef4444"
                stroke="#ffffff"
                strokeWidth="1.5"
                className="cursor-move no-export pointer-events-auto drop-shadow-md active:scale-125 transition-transform touch-none"
                onPointerDown={(e) => handleAnnotationPointerDown(e, 'arrow-head', arr.id)}
              >
                <title>{isTh ? 'ลากหัวลูกศรชี้เป้า' : 'Drag arrow head'}</title>
              </circle>

              {/* Midpoint Delete Handle */}
              <foreignObject
                x={`${midX}%`}
                y={`${midY}%`}
                width="16"
                height="16"
                transform="translate(-8, -8)"
                className="no-export pointer-events-auto"
              >
                <button
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    setArrows(arrows.filter((a) => a.id !== arr.id))
                  }}
                  className="w-4 h-4 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center text-[8px] leading-none transition-all cursor-pointer font-bold shadow border border-red-700/30"
                  title={isTh ? 'ลบลูกศร' : 'Delete arrow'}
                >
                  ✕
                </button>
              </foreignObject>
            </g>
          )
        })}
      </svg>
    </div>
  )
})
