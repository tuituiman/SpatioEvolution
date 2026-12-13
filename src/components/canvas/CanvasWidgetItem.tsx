import React from 'react'
import { clsx } from 'clsx'
import { Settings, Move } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import type { CanvasWidget, MapWidgetConfig, ChartWidgetConfig, TitleWidgetConfig, LegendWidgetConfig, LogoWidgetConfig } from '../../store/useAppStore'
import { EpiChart } from '../EpiChart'
import { getMap } from '../../map/mapController'
import type { PointShape } from '../../map/pointShapes'
import { PointShapeIcon } from '../PointShapeIcon'
import { useTranslation } from '../../hooks/useTranslation'

interface Props {
  widget: CanvasWidget
  isSelected: boolean
  onSelect: () => void
  bands: Array<{ color: string; label: string; shape?: PointShape }>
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

export const CanvasWidgetItem: React.FC<Props> = ({ widget, isSelected, onSelect, bands }) => {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const {
    widgetConfigs,
    canvasSettings,
    exportTitle,
    exportSubtitle,
    logoUrl,
    logoPlacement,
    isCumulative,
    periods,
    currentStep,
    colorMode,
    setIsWidgetInspectorOpen
  } = useAppStore()

  const period = periods[currentStep]
  const isLocked = widget.type === 'map' ? ((widgetConfigs[widget.id] as MapWidgetConfig | undefined)?.isLocked ?? true) : true

  // 1. Dragging via Pointer Capture
  const handlePointerDownDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    // Prevent dragging if click was on a resize handle or other interactive sub-elements
    const isHandle = (e.target as HTMLElement).closest('.resize-handle')
    if (isHandle) return

    const isSettingsBtn = (e.target as HTMLElement).closest('.settings-btn')
    if (isSettingsBtn) return

    if (e.button !== 0) return // Left click only
    e.preventDefault()
    e.stopPropagation()
    onSelect()

    const captureArea = document.getElementById('spatio-capture-area')
    if (!captureArea) return

    const rect = captureArea.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const target = e.currentTarget
    try {
      target.setPointerCapture(e.pointerId)
    } catch { /* ignore */ }

    const startX = e.clientX
    const startY = e.clientY
    const originalX = widget.x
    const originalY = widget.y

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - startX) / rect.width) * 100
      const dy = ((moveEvent.clientY - startY) / rect.height) * 100

      // Clamp widget within 0% to (100% - width/height)
      const newX = Math.max(0, Math.min(100 - widget.w, originalX + dx))
      const newY = Math.max(0, Math.min(100 - widget.h, originalY + dy))

      useAppStore.getState().updateWidgetGeometry(widget.id, newX, newY, widget.w, widget.h)
    }

    const cleanup = (upEvent: PointerEvent) => {
      try {
        if (target.hasPointerCapture(upEvent.pointerId)) {
          target.releasePointerCapture(upEvent.pointerId)
        }
      } finally {
        target.removeEventListener('pointermove', handlePointerMove)
        target.removeEventListener('pointerup', cleanup)
        target.removeEventListener('pointercancel', cleanup)
      }
      if (widget.type === 'map') {
        setTimeout(() => getMap()?.invalidateSize(), 50)
      }
    }

    target.addEventListener('pointermove', handlePointerMove)
    target.addEventListener('pointerup', cleanup)
    target.addEventListener('pointercancel', cleanup)
  }

  // 2. Resizing via Pointer Capture
  const handlePointerDownResize = (e: React.PointerEvent<HTMLDivElement>, direction: string) => {
    if (e.button !== 0) return // Left click only
    e.preventDefault()
    e.stopPropagation()

    const captureArea = document.getElementById('spatio-capture-area')
    if (!captureArea) return

    const rect = captureArea.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const target = e.currentTarget
    try {
      target.setPointerCapture(e.pointerId)
    } catch { /* ignore */ }

    const startX = e.clientX
    const startY = e.clientY
    const originalX = widget.x
    const originalY = widget.y
    const originalW = widget.w
    const originalH = widget.h

    const minSize = 5 // Minimum 5% boundary size

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - startX) / rect.width) * 100
      const dy = ((moveEvent.clientY - startY) / rect.height) * 100

      let newX = originalX
      let newY = originalY
      let newW = originalW
      let newH = originalH

      // Resize Horizontally (clamp directly instead of snapping back)
      if (direction.includes('e')) {
        newW = Math.max(minSize, Math.min(100 - originalX, originalW + dx))
      } else if (direction.includes('w')) {
        const rightEdge = originalX + originalW
        newX = Math.max(0, Math.min(rightEdge - minSize, originalX + dx))
        newW = rightEdge - newX
      }

      // Resize Vertically (clamp directly instead of snapping back)
      if (direction.includes('s')) {
        newH = Math.max(minSize, Math.min(100 - originalY, originalH + dy))
      } else if (direction.includes('n')) {
        const bottomEdge = originalY + originalH
        newY = Math.max(0, Math.min(bottomEdge - minSize, originalY + dy))
        newH = bottomEdge - newY
      }

      // Helper to keep aspect-locked geometry within [0, 100] canvas bounds
      const applyAspectLock = (aspectRatioWOverH: number) => {
        if (direction === 'n' || direction === 's') {
          const maxW = 100 - newX
          const candidateW = newH * aspectRatioWOverH
          if (candidateW > maxW) {
            newW = maxW
            newH = Math.max(minSize, newW / aspectRatioWOverH)
            if (direction === 'n') newY = originalY + originalH - newH
          } else if (candidateW < minSize) {
            newW = minSize
            newH = Math.max(minSize, newW / aspectRatioWOverH)
            if (direction === 'n') newY = originalY + originalH - newH
          } else {
            newW = candidateW
          }
        } else {
          let candidateH = newW / aspectRatioWOverH
          if (direction.includes('n')) {
            const bottomEdge = originalY + originalH
            if (bottomEdge - candidateH < 0) {
              candidateH = bottomEdge
              newW = Math.max(minSize, candidateH * aspectRatioWOverH)
              if (direction.includes('w')) newX = originalX + originalW - newW
            } else if (candidateH < minSize) {
              candidateH = minSize
              const maxAllowedW = direction.includes('w') ? originalX + originalW : 100 - newX
              newW = Math.min(maxAllowedW, Math.max(minSize, candidateH * aspectRatioWOverH))
              if (direction.includes('w')) newX = originalX + originalW - newW
            }
            newH = Math.max(minSize, candidateH)
            newY = bottomEdge - newH
          } else {
            const maxH = 100 - newY
            if (candidateH > maxH) {
              candidateH = maxH
              newW = Math.max(minSize, candidateH * aspectRatioWOverH)
              if (direction.includes('w')) newX = originalX + originalW - newW
            } else if (candidateH < minSize) {
              candidateH = minSize
              const maxAllowedW = direction.includes('w') ? originalX + originalW : 100 - newX
              newW = Math.min(maxAllowedW, Math.max(minSize, candidateH * aspectRatioWOverH))
              if (direction.includes('w')) newX = originalX + originalW - newW
            }
            newH = Math.max(minSize, candidateH)
          }
        }
        newX = Math.max(0, Math.min(100 - minSize, newX))
        newY = Math.max(0, Math.min(100 - minSize, newY))
        newW = Math.max(minSize, Math.min(100 - newX, newW))
        newH = Math.max(minSize, Math.min(100 - newY, newH))
      }

      // Logo Aspect Ratio Lock
      if (widget.type === 'logo') {
        const img = document.getElementById(`logo-img-${widget.id}`) as HTMLImageElement
        if (img && img.naturalWidth && img.naturalHeight) {
          const imgAspect = img.naturalWidth / img.naturalHeight
          const canvasAspect = useAppStore.getState().canvasSettings.aspectRatio === '16:9' ? 16 / 9 :
            useAppStore.getState().canvasSettings.aspectRatio === '4:3' ? 4 / 3 : 1.414
          applyAspectLock(imgAspect / canvasAspect)
        }
      }

      // Map Aspect Ratio Lock
      if (widget.type === 'map' && (widgetConfigs[widget.id] as MapWidgetConfig | undefined)?.lockAspectRatio) {
        applyAspectLock(originalW / originalH)
      }

      useAppStore.getState().updateWidgetGeometry(widget.id, newX, newY, newW, newH)
    }

    const cleanup = (upEvent: PointerEvent) => {
      try {
        if (target.hasPointerCapture(upEvent.pointerId)) {
          target.releasePointerCapture(upEvent.pointerId)
        }
      } finally {
        target.removeEventListener('pointermove', handlePointerMove)
        target.removeEventListener('pointerup', cleanup)
        target.removeEventListener('pointercancel', cleanup)
      }
      if (widget.type === 'map') {
        setTimeout(() => getMap()?.invalidateSize(), 50)
      }
    }

    target.addEventListener('pointermove', handlePointerMove)
    target.addEventListener('pointerup', cleanup)
    target.addEventListener('pointercancel', cleanup)
  }

  // 3. Swatch helper for Legend widget
  const renderSwatch = (color: string, swatchType: LegendWidgetConfig['swatch']) => {
    const baseClass = 'shrink-0 border border-slate-950/20'
    if (swatchType === 'circle') {
      return <div className={clsx(baseClass, 'w-3 h-3 rounded-full')} style={{ background: color }} />
    }
    if (swatchType === 'line') {
      return <div className={clsx(baseClass, 'w-[18px] h-1 rounded-sm')} style={{ background: color }} />
    }
    return <div className={clsx(baseClass, 'w-3.5 h-2.5 rounded-sm')} style={{ background: color }} /> // default square
  }

  // Render content based on type
  const renderWidgetContent = () => {
    switch (widget.type) {
      case 'map':
        return (
          <div className="absolute inset-0 flex items-start justify-start select-none pointer-events-none p-2 gap-1.5">
            {/* Drag Handle Button */}
            <div
              className="pointer-events-auto bg-blue-600/90 hover:bg-blue-500 text-white font-bold px-2 py-1 rounded shadow-md cursor-move z-[600] no-export text-[9px] flex items-center gap-1 transition-colors active:scale-95"
              onPointerDown={handlePointerDownDrag}
              onClick={(e) => { e.stopPropagation(); onSelect(); }}
              title={isTh ? 'คลิกค้างเพื่อลากย้ายวัตถุแผนที่' : 'Click and drag to move map'}
            >
              <Move size={10} />
              <span>{isTh ? 'ย้าย' : 'Move'}</span>
            </div>

            {/* Settings Button Next to Drag Handle */}
            <button
              onClick={(e) => {
                e.stopPropagation()
                onSelect()
                setIsWidgetInspectorOpen(true)
              }}
              onPointerDown={(e) => e.stopPropagation()} // Prevent drag on pointer down
              className="settings-btn pointer-events-auto bg-slate-900 hover:bg-slate-800 text-white p-1 rounded shadow-md z-[600] no-export flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
              title={isTh ? 'ตั้งค่าวัตถุแผนที่ (Settings)' : 'Map Settings'}
            >
              <Settings size={10} />
            </button>
          </div>
        )



      case 'chart':
        return (
          <div className="flex-1 min-h-0 pointer-events-none relative flex flex-col justify-stretch">
            <EpiChart isExportPreview={true} config={widgetConfigs[widget.id] as ChartWidgetConfig | undefined} />
          </div>
        )

      case 'title': {
        const config = (widgetConfigs[widget.id] || {}) as TitleWidgetConfig
        return (
          <div
            className="flex-1 min-h-0 pointer-events-none flex gap-2.5 p-2.5"
            style={{
              backgroundColor: hexToRgba(config.bgColor || '#0f172a', config.bgOpacity ?? 0),
              borderWidth: `${config.borderWidth ?? 0}px`,
              borderColor: config.borderColor || '#334155',
              borderStyle: (config.borderWidth ?? 0) > 0 ? 'solid' : 'none',
              borderRadius: `${config.borderRadius ?? 8}px`,
            }}
          >
            {logoUrl && config.showLogo && (
              <div className="w-10 h-10 rounded bg-slate-950/45 p-1 flex items-center justify-center shrink-0 border border-slate-700/30">
                <img src={logoUrl} alt="Logo" className="w-full h-full object-contain" />
              </div>
            )}
            <div className="flex-1 min-w-0 flex flex-col justify-center">
              <h2
                style={{
                  fontSize: `${config.titleFontSize ?? 13}px`,
                  color: config.titleColor || (canvasSettings.theme === 'dark' ? '#f1f5f9' : '#0f172a'),
                  fontWeight: config.titleFontWeight || 'bold',
                  textAlign: config.align || 'left',
                  fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
                }}
                className="leading-snug font-sans"
              >
                {exportTitle}
              </h2>
              {exportSubtitle && (
                <p
                  style={{
                    fontSize: `${config.subtitleFontSize ?? 9}px`,
                    color: config.subtitleColor || (canvasSettings.theme === 'dark' ? '#94a3b8' : '#475569'),
                    textAlign: config.subtitleAlign || config.align || 'left',
                    fontWeight: config.subtitleFontWeight || 'normal',
                    fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
                  }}
                  className="leading-normal mt-0.5 font-sans"
                >
                  {exportSubtitle}
                </p>
              )}
            </div>
          </div>
        )
      }

      case 'legend': {
        const config = (widgetConfigs[widget.id] || {}) as LegendWidgetConfig
        const isHorizontal = config.orientation === 'horizontal'
        const isDarkCanvas = canvasSettings.theme === 'dark'
        const resolvedLegendTitle = config.customTitle ?? (isTh ? 'คำอธิบายสัญลักษณ์' : 'Legend')
        return (
          <div
            className="flex-1 min-h-0 pointer-events-none p-3 shadow-md flex flex-col justify-start"
            style={{
              backgroundColor: hexToRgba(config.bgColor || (isDarkCanvas ? '#0f172a' : '#ffffff'), config.bgOpacity ?? 0.85),
              borderRadius: `${config.borderRadius ?? 12}px`,
              borderWidth: `${config.borderWidth ?? 1}px`,
              borderColor: config.borderColor || (isDarkCanvas ? '#334155' : '#e2e8f0'),
              borderStyle: (config.borderWidth ?? 1) > 0 ? 'solid' : 'none',
            }}
          >
            {resolvedLegendTitle && (
              <span
                style={{
                  fontSize: `${config.titleFontSize ?? 11}px`,
                  color: config.titleColor || (isDarkCanvas ? '#f1f5f9' : '#0f172a'),
                  fontWeight: config.titleFontWeight || 'bold',
                  fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
                }}
                className={clsx(
                  'block uppercase mb-2.5 border-b pb-1 font-sans',
                  isDarkCanvas ? 'border-slate-800/50' : 'border-slate-200'
                )}
              >
                {resolvedLegendTitle}
              </span>
            )}

            {config.customBands ? (
              <div className={clsx('overflow-hidden', isHorizontal ? 'flex flex-row flex-wrap gap-x-3.5 gap-y-1.5' : 'flex flex-col gap-1')}>
                {config.customBands.map((b, i) => (
                  <div key={i} className="flex items-center gap-1.5 py-0.5 font-sans">
                    {renderSwatch(b.color, config.swatch)}
                    <span
                      style={{
                        fontSize: `${config.labelFontSize ?? 10}px`,
                        color: config.labelColor || (canvasSettings.theme === 'dark' ? '#cbd5e1' : '#1e293b'),
                        fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
                      }}
                      className="font-medium whitespace-nowrap"
                    >
                      {b.label}
                    </span>
                  </div>
                ))}
              </div>
            ) : (bands.length === 0 && colorMode === 'custom') ? (
              <div className="flex items-center gap-1.5 py-0.5">
                <div className="w-3.5 h-2.5 rounded bg-gradient-to-r from-red-500 via-emerald-400 to-blue-500 shrink-0 border border-slate-700/40" />
                <span
                  style={{
                    fontSize: `${config.labelFontSize ?? 10}px`,
                    color: config.labelColor || (canvasSettings.theme === 'dark' ? '#cbd5e1' : '#1e293b'),
                    fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
                  }}
                  className="font-medium font-sans"
                >
                  {isTh ? 'สีกำหนดเองตามคอลัมน์สี' : 'Custom column colors'}
                </span>
              </div>
            ) : (
              <div className={clsx('overflow-hidden', isHorizontal ? 'flex flex-row flex-wrap gap-x-3.5 gap-y-1.5' : 'flex flex-col gap-1')}>
                {bands.map((b, i) => {
                  const labelText = config.customLabels?.[i] || b.label
                  return (
                    <div key={i} className="flex items-center gap-1.5 py-0.5 font-sans">
                      {b.shape ? (
                        <PointShapeIcon shape={b.shape} color={b.color} size={13} className="shrink-0" />
                      ) : (
                        renderSwatch(b.color, config.swatch)
                      )}
                      <span
                        style={{
                          fontSize: `${config.labelFontSize ?? 10}px`,
                          color: config.labelColor || (canvasSettings.theme === 'dark' ? '#cbd5e1' : '#1e293b'),
                          fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
                        }}
                        className="font-medium whitespace-nowrap"
                      >
                        {labelText}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      }

      case 'logo': {
        const config = (widgetConfigs[widget.id] || {}) as LogoWidgetConfig
        const activeLogoUrl = config.imageUrl !== undefined ? (config.imageUrl || null) : logoUrl
        return (
          <div
            className="flex-1 w-full h-full flex items-center justify-center overflow-hidden"
            style={{
              opacity: config.opacity ?? 1,
            }}
          >
            {activeLogoUrl ? (
              <img
                id={`logo-img-${widget.id}`}
                src={activeLogoUrl}
                alt="Logo Widget"
                style={{
                  borderRadius: `${config.borderRadius ?? 0}px`,
                  borderWidth: `${config.borderWidth ?? 0}px`,
                  borderColor: config.borderColor || '#334155',
                  borderStyle: (config.borderWidth ?? 0) > 0 ? 'solid' : 'none'
                }}
                className="w-full h-full pointer-events-none object-contain"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget
                  if (img.naturalWidth && img.naturalHeight) {
                    const imgAspect = img.naturalWidth / img.naturalHeight
                    const canvasAspect = useAppStore.getState().canvasSettings.aspectRatio === '16:9' ? 16 / 9 :
                      useAppStore.getState().canvasSettings.aspectRatio === '4:3' ? 4 / 3 : 1.414
                    const ratioHOverW = canvasAspect / imgAspect
                    const maxH = Math.max(5, 100 - widget.y)
                    const rawH = widget.w * ratioHOverW
                    let nextW = widget.w
                    let nextH = Math.max(5, rawH)
                    if (rawH > maxH) {
                      nextH = maxH
                      nextW = Math.max(5, Math.min(100 - widget.x, nextH * (imgAspect / canvasAspect)))
                    }
                    if (Math.abs(widget.h - nextH) > 0.2 || Math.abs(widget.w - nextW) > 0.2) {
                      useAppStore.getState().updateWidgetGeometry(widget.id, widget.x, widget.y, nextW, nextH)
                    }
                  }
                }}
              />
            ) : (
              <span className="text-[8px] text-slate-500 uppercase font-bold">{isTh ? '🚫 ไม่มีโลโก้' : '🚫 No Logo'}</span>
            )}
          </div>
        )
      }

      default:
        return null
    }
  }

  // 8 handles direction classes and cursor mapping
  const handles = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']
  const getPositionClass = (h: string) => {
    switch (h) {
      case 'n': return 'top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize'
      case 's': return 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 cursor-ns-resize'
      case 'e': return 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize'
      case 'w': return 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize'
      case 'nw': return 'top-0 left-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize'
      case 'ne': return 'top-0 right-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize'
      case 'sw': return 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize'
      case 'se': return 'bottom-0 right-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize'
      default: return ''
    }
  }

  return (
    <div
      style={{
        position: 'absolute',
        left: `${widget.x}%`,
        top: `${widget.y}%`,
        width: `${widget.w}%`,
        height: `${widget.h}%`,
        zIndex: widget.zIndex,
        borderRadius: widget.type === 'map'
          ? `${(widgetConfigs[widget.id] as MapWidgetConfig | undefined)?.borderRadius ?? 12}px`
          : undefined,
      }}
      className={clsx(
        'absolute flex flex-col justify-stretch transition-shadow duration-200 select-none touch-none',
        widget.type === 'map'
          ? (isLocked ? 'pointer-events-none' : 'pointer-events-auto cursor-move')
          : 'pointer-events-auto rounded-xl',
        isSelected
          ? widget.type === 'map'
            ? 'border-2 border-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.35)] ring-1 ring-blue-500/20'
            : 'border-2 border-blue-500 bg-blue-500/5 shadow-[0_0_12px_rgba(59,130,246,0.35)] ring-1 ring-blue-500/20'
          : widget.type === 'map'
            ? 'border-transparent hover:border-slate-700/60 cursor-pointer'
            : 'border-transparent hover:border-slate-700/60 cursor-pointer',
        'bg-transparent'
      )}
      onPointerDown={widget.type !== 'map' || !isLocked ? handlePointerDownDrag : undefined}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setIsWidgetInspectorOpen(true)
      }}
    >
      {renderWidgetContent()}

      {/* Premium Resize Handles */}
      {isSelected && (
        <>
          <div className="absolute inset-0 pointer-events-none z-[100] no-export">
            {handles.map(h => (
              <div
                key={h}
                className={clsx(
                  'resize-handle absolute w-3 h-3 bg-white border-2 border-blue-500 rounded-full pointer-events-auto shadow-md shadow-blue-500/10 active:scale-125 hover:scale-110 hover:bg-blue-50 transition-all',
                  getPositionClass(h)
                )}
                onPointerDown={(e) => handlePointerDownResize(e, h)}
              />
            ))}
          </div>

          {/* Settings Button */}
          {widget.type !== 'map' && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                setIsWidgetInspectorOpen(true)
              }}
              onPointerDown={(e) => e.stopPropagation()} // Prevent drag on pointer down
              className="settings-btn absolute top-1.5 right-1.5 p-1.5 bg-slate-900 text-white rounded shadow-lg pointer-events-auto z-[200] hover:bg-slate-700 cursor-pointer no-export"
              title={isTh ? 'ตั้งค่า (Settings)' : 'Settings'}
            >
              <Settings size={14} />
            </button>
          )}
        </>
      )}
    </div>
  )
}
