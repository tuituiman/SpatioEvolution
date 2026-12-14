import React, { useRef, useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../store/useAppStore'
import type { ChartWidgetConfig } from '../store/useAppStore'
import { computeActiveLegendBands } from '../utils/legendHelpers'
import { registry } from '../data/registry'
import { PointShapeIcon } from './PointShapeIcon'
import { clsx } from 'clsx'
import { EpiChart } from './EpiChart'
import { useTranslation } from '../hooks/useTranslation'

export function ExportOverlays() {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const {
    exportTitle,
    exportSubtitle,
    watermarkPosition,
    logoUrl,
    logoPlacement,
    logoOpacity,
    annotations,
    arrows,
    periods,
    currentStep,
    adminLevel,
    isCumulative,
    selectedPeriods,
    timelineStartKey,
    timelineEndKey,
    groupingMode,
    palette,
    customColors,
    colorMode,
    setAnnotations,
    setArrows,
    canvasWidgets,
    widgetConfigs,
    geoMode,
    pointStyle,
    pointColor,
    pointColorStrategy,
    kdeKernel,
    kdeBandwidthMode,
    kdeBandwidthKm,
    kdeScaleMode,
    kdeWeighted,
    scope,
    pointCategoryVisual,
    pointCategoryStyles,
    rawRows,
    dataKeys,
    ingestionMode,
    globalBreaks,
    breaksStart,
    includeEpiCurve,
    legendPosition,
  } = useAppStore(useShallow(s => ({
    exportTitle: s.exportTitle,
    exportSubtitle: s.exportSubtitle,
    watermarkPosition: s.watermarkPosition,
    logoUrl: s.logoUrl,
    logoPlacement: s.logoPlacement,
    logoOpacity: s.logoOpacity,
    annotations: s.annotations,
    arrows: s.arrows,
    periods: s.periods,
    currentStep: s.currentStep,
    adminLevel: s.adminLevel,
    isCumulative: s.isCumulative,
    selectedPeriods: s.selectedPeriods,
    timelineStartKey: s.timelineStartKey,
    timelineEndKey: s.timelineEndKey,
    groupingMode: s.groupingMode,
    palette: s.palette,
    customColors: s.customColors,
    colorMode: s.colorMode,
    setAnnotations: s.setAnnotations,
    setArrows: s.setArrows,
    canvasWidgets: s.canvasWidgets,
    widgetConfigs: s.widgetConfigs,
    geoMode: s.geoMode,
    pointStyle: s.pointStyle,
    pointColor: s.pointColor,
    pointColorStrategy: s.pointColorStrategy,
    kdeKernel: s.kdeKernel,
    kdeBandwidthMode: s.kdeBandwidthMode,
    kdeBandwidthKm: s.kdeBandwidthKm,
    kdeScaleMode: s.kdeScaleMode,
    kdeWeighted: s.kdeWeighted,
    scope: s.scope,
    pointCategoryVisual: s.pointCategoryVisual,
    pointCategoryStyles: s.pointCategoryStyles,
    rawRows: s.rawRows,
    dataKeys: s.dataKeys,
    ingestionMode: s.ingestionMode,
    globalBreaks: s.globalBreaks,
    breaksStart: s.breaksStart,
    includeEpiCurve: s.includeEpiCurve,
    legendPosition: s.legendPosition,
  })))

  const dragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    return () => {
      if (dragCleanupRef.current) dragCleanupRef.current()
    }
  }, [])
  const [geoTick, setGeoTick] = React.useState(0)
  useEffect(() => {
    const cb = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(cb)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(cb)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])

  // Get the chart widget's config (first chart widget found)
  const chartWidget = canvasWidgets.find(w => w.type === 'chart')
  const chartConfig = chartWidget ? (widgetConfigs[chartWidget.id] as ChartWidgetConfig | undefined) : undefined

  const breaks = globalBreaks
  const activePeriod = periods.length > 0 ? periods[currentStep] : null
  const isCustomColor = colorMode === 'custom'

  // Position classes helper for watermark and legend corners
  const getPositionClasses = (pos: typeof watermarkPosition, shiftUp: boolean = false) => {
    switch (pos) {
      case 'top-left':
        return 'left-4 top-4'
      case 'top-right':
        return 'right-4 top-4'
      case 'bottom-left':
        return shiftUp ? 'left-4 bottom-[205px]' : 'left-4 bottom-4'
      case 'bottom-right':
      default:
        return shiftUp ? 'right-4 bottom-[205px]' : 'right-4 bottom-4'
    }
  }

  // Draggable handle function for both text and arrows
  const handleMouseDown = (e: React.MouseEvent, type: 'text' | 'arrow-tail' | 'arrow-head', id: string) => {
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const captureArea = document.getElementById('spatio-capture-area')
    if (!captureArea) return

    const rect = captureArea.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    dragCleanupRef.current?.()
    const currentState = useAppStore.getState()
    const originalAnn = currentState.annotations.find(a => a.id === id)
    const originalArrow = currentState.arrows.find(a => a.id === id)

    const handleMouseMove = (moveEvent: MouseEvent) => {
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

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', cleanup)
      dragCleanupRef.current = null
    }

    dragCleanupRef.current = cleanup
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', cleanup)
  }

  // Delete handlers
  const deleteAnnotation = (id: string) => {
    setAnnotations(annotations.filter(a => a.id !== id))
  }

  const deleteArrow = (id: string) => {
    setArrows(arrows.filter(a => a.id !== id))
  }

  // Pre-calculate colors and bands for Legend
  const bands = useMemo(() => {
    void currentStep
    void isCumulative
    void selectedPeriods
    void timelineStartKey
    void timelineEndKey
    void groupingMode
    void geoTick
    return computeActiveLegendBands({
      globalBreaks: breaks,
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
  }, [
    breaks,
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
    currentStep,
    isCumulative,
    selectedPeriods,
    timelineStartKey,
    timelineEndKey,
    groupingMode,
    geoTick,
  ])

  return (
    <div className="absolute inset-0 z-[1100] pointer-events-none w-full h-full select-none">
      
      {/* 1. Center Background Watermark Logo */}
      {logoUrl && logoPlacement === 'center-bg' && (
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none select-none"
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

      {/* 2. Custom Title Watermark Box */}
      <div className={clsx('absolute spatio-glass p-3.5 flex gap-3.5 max-w-[360px] pointer-events-auto border border-blue-500/20 shadow-2xl z-[10] transition-all duration-300', getPositionClasses(watermarkPosition, includeEpiCurve))}>
        {logoUrl && logoPlacement === 'watermark' && (
          <div className="w-12 h-12 rounded-lg bg-slate-950/45 p-1 flex items-center justify-center shrink-0 border border-slate-700/30">
            <img src={logoUrl} alt="Logo" className="w-full h-full object-contain" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <h2 className="text-xs font-bold text-spatio-text leading-snug tracking-wide">{exportTitle}</h2>
          {exportSubtitle && (
            <p className="text-[10px] text-spatio-muted font-medium leading-normal mt-0.5">{exportSubtitle}</p>
          )}
          
          <div className="flex flex-col gap-0.5 mt-2 pt-1.5 border-t border-spatio-border text-[9px] text-spatio-muted font-medium">
            {activePeriod && (
              <div>{isTh ? 'ช่วงเวลา:' : 'Period:'} <span className="text-spatio-primary font-bold">{activePeriod.label}</span></div>
            )}
            <div>
              {isTh ? 'โหมด:' : 'Mode:'} <span className="text-spatio-text">{isCumulative ? (isTh ? 'การระบาดสะสม (Cumulative)' : 'Cumulative') : (isTh ? 'การระบาดรายช่วง' : 'Per-Period')}</span>
            </div>
            <div>
              {isTh ? 'ขอบเขตปกครอง:' : 'Admin Level:'} <span className="text-spatio-text">{isTh ? `ระดับ${adminLevel === 'province' ? 'จังหวัด' : adminLevel === 'district' ? 'อำเภอ' : 'ตำบล'}` : (adminLevel === 'province' ? 'Province' : adminLevel === 'district' ? 'District' : 'Subdistrict')}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Custom Color Legend Box */}
      {(() => {
        const isCoord = geoMode === 'coordinate'
        const showCustom = isCustomColor && bands.length === 0 && (!isCoord || (pointStyle !== 'heatmap' && Boolean(dataKeys.color)))
        if (bands.length === 0 && !showCustom) return null
        return (
          <div className={clsx('absolute spatio-glass p-3 min-w-[170px] pointer-events-auto border border-spatio-border shadow-xl z-[10] transition-all duration-300', getPositionClasses(legendPosition, includeEpiCurve))}>
            <span className="block text-[9px] font-bold text-spatio-muted uppercase tracking-wider mb-1.5 border-b border-spatio-border pb-1">
              {isTh ? 'คำอธิบายสีสัญลักษณ์' : 'Legend'}
            </span>
            {showCustom ? (
              <div className="flex items-center gap-2 py-0.5">
                <div className="w-4 h-3 rounded bg-gradient-to-r from-red-500 via-emerald-400 to-blue-500 shrink-0 border border-spatio-border" />
                <span className="text-[10px] text-spatio-text">{isTh ? 'สีกำหนดเองตามคอลัมน์สี' : 'Custom column colors'}</span>
              </div>
            ) : (
              <>
                {bands.map((b, i) => (
                  <div key={i} className="flex items-center gap-2 mb-0.5 last:mb-0">
                    {b.shape ? (
                      <PointShapeIcon shape={b.shape} color={b.color} size={13} className="shrink-0" />
                    ) : (
                      <div className="w-4 h-2.5 rounded-sm shrink-0 border border-slate-950/20" style={{ background: b.color }} />
                    )}
                    <span className="text-[10px] text-spatio-text font-medium">{b.label}</span>
                  </div>
                ))}
                {!isCoord && (
                  <div className="flex items-center gap-2 mt-1 pt-1.5 border-t border-slate-800/60">
                    <div className="w-4 h-2.5 rounded-sm shrink-0 bg-slate-200 dark:bg-slate-900 border border-spatio-border" />
                    <span className="text-[10px] text-spatio-muted">{isTh ? 'ไม่มีข้อมูล / 0' : 'No data / 0'}</span>
                  </div>
                )}
              </>
            )}
          </div>
        )
      })()}

      {/* 4. Text Annotations Layer */}
      {annotations.map(ann => (
        <div
          key={ann.id}
          className="absolute group pointer-events-auto cursor-move select-none z-[20] flex items-center gap-1.5 px-2 py-1 rounded bg-slate-950/30 hover:bg-slate-950/60 hover:ring-1 hover:ring-blue-500/55 transition-all"
          style={{
            left: `${ann.x}%`,
            top: `${ann.y}%`,
            transform: 'translate(-50%, -50%)',
          }}
          onMouseDown={(e) => handleMouseDown(e, 'text', ann.id)}
        >
          {/* Label Text with outlines for heavy contrast readability */}
          <span
            className="font-bold tracking-wide select-none drop-shadow-[0_2px_2px_rgba(0,0,0,0.95)]"
            style={{
              color: ann.color || '#ffffff',
              fontSize: `${ann.fontSize || 14}px`,
              textShadow: '0 0 4px #000, 0 0 4px #000, 0 0 4px #000',
            }}
          >
            {ann.text}
          </span>

          {/* Delete label button (Excluded from screenshot) */}
          <button
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              deleteAnnotation(ann.id)
            }}
            className="no-export opacity-0 group-hover:opacity-100 p-0.5 bg-red-600 hover:bg-red-500 text-white rounded text-[8px] leading-none transition-opacity cursor-pointer shadow border border-red-700/30 font-bold"
            title={isTh ? 'ลบข้อความ' : 'Delete text'}
          >
            ✕
          </button>
        </div>
      ))}

      {/* 5. Draggable Arrows Vector Overlay */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none z-[15]">
        <defs>
          {arrows.map(arr => (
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

        {arrows.map(arr => {
          // Calculate percentage coordinates
          const x1 = `${arr.x1}%`
          const y1 = `${arr.y1}%`
          const x2 = `${arr.x2}%`
          const y2 = `${arr.y2}%`

          // Midpoint calculation for the delete button
          const midX = (arr.x1 + arr.x2) / 2
          const midY = (arr.y1 + arr.y2) / 2

          return (
            <g key={arr.id} className="pointer-events-auto">
              {/* The Line Arrow */}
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

              {/* Edit Handles (Tail / Head) — Excluded from screenshots */}
              <circle
                cx={x1}
                cy={y1}
                r="7"
                fill="#3b82f6"
                stroke="#ffffff"
                strokeWidth="1.5"
                className="cursor-move no-export pointer-events-auto drop-shadow-md active:scale-125 transition-transform"
                onMouseDown={(e) => handleMouseDown(e, 'arrow-tail', arr.id)}
              >
                <title>{isTh ? 'ลากหางลูกศร' : 'Drag arrow tail'}</title>
              </circle>
              <circle
                cx={x2}
                cy={y2}
                r="7"
                fill="#ef4444"
                stroke="#ffffff"
                strokeWidth="1.5"
                className="cursor-move no-export pointer-events-auto drop-shadow-md active:scale-125 transition-transform"
                onMouseDown={(e) => handleMouseDown(e, 'arrow-head', arr.id)}
              >
                <title>{isTh ? 'ลากหัวลูกศรชี้เป้า' : 'Drag arrow head'}</title>
              </circle>

              {/* Midpoint Delete Handle (Excluded from screenshot) */}
              <foreignObject
                x={`${midX}%`}
                y={`${midY}%`}
                width="16"
                height="16"
                transform="translate(-8, -8)"
                className="no-export pointer-events-auto"
              >
                <button
                  onClick={() => deleteArrow(arr.id)}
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

      {/* 6. Epidemic Curve Chart Overlay inside Capture Area */}
      {includeEpiCurve && (
        <div className="absolute bottom-4 left-4 right-4 z-[10] bg-[#0f172a]/90 backdrop-blur-md border border-slate-800 rounded-xl p-3 shadow-2xl pointer-events-auto animate-fade-in">
          <EpiChart isExportPreview={true} config={chartConfig} />
        </div>
      )}

    </div>
  )
}
