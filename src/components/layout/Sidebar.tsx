import React, { useState, useEffect, useRef, useMemo, memo } from 'react'
import { type PageId } from '../../App'
import {
  Map,
  Database, Download, Settings,
  Palette, ChevronDown, ChevronLeft, ChevronRight
} from 'lucide-react'
import { clsx } from 'clsx'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../store/useAppStore'
import type { ColorPalette } from '../../store/useAppStore'
import { useTranslation } from '../../hooks/useTranslation'
import { COLOR_PALETTES, getNextStartValue } from '../../map/mapController'
import { getActiveCoordinatesSlice, getCoordinateKdeSurface, getPointCategoryEntries, hasNumericPointValues } from '../../map/pointLayer'
import { registry } from '../../data/registry'
import { POINT_SHAPES, POINT_SHAPE_LABELS, type PointShape } from '../../map/pointShapes'
import { PointShapeIcon } from '../PointShapeIcon'

interface DraftBreakInputProps {
  value: number
  onCommit: (next: number) => number
  className: string
}

function DraftBreakInput({ value, onCommit, className }: DraftBreakInputProps) {
  const [draft, setDraft] = useState(() => String(value))
  useEffect(() => {
    setDraft(String(value))
  }, [value])

  const commit = () => {
    const trimmed = draft.trim()
    if (!trimmed) {
      setDraft(String(value))
      return
    }
    const n = Number(trimmed)
    if (!Number.isFinite(n) || n < 0) {
      setDraft(String(value))
      return
    }
    const committed = onCommit(n)
    setDraft(String(committed))
  }

  return (
    <input
      type="number"
      step="any"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
      }}
      className={className}
    />
  )
}

interface SidebarProps {
  activePage: PageId
  onNavigate: (id: PageId) => void
  collapsed: boolean
  onToggle: () => void
}

export const Sidebar = memo(function Sidebar({ activePage, onNavigate, collapsed, onToggle }: SidebarProps) {
  const {
    datasets, activeDatasetId, rawRows, dataKeys, periods,
    currentStep, isCumulative, selectedPeriods, timelineStartKey, timelineEndKey, groupingMode, adminLevel,
    ingestionMode, isZenMode,
    palette, setPalette, globalBreaks, setGlobalBreaks, numClasses, setNumClasses,
    customColors, setCustomColors, isBreaksCustomized, resetBreaks, breaksStart, setBreaksStart,
    showLegendZeroRow, setShowLegendZeroRow, colorMode, displayMode, scope,
    bubbleScale, setBubbleScale,
    geoMode, pointStyle,
    pointColor, setPointColor,
    pointColorStrategy, setPointColorStrategy,
    kdeKernel, setKdeKernel,
    kdeBandwidthMode, setKdeBandwidthMode,
    kdeBandwidthKm, setKdeBandwidthKm,
    kdeScaleMode, setKdeScaleMode,
    kdeWeighted, setKdeWeighted,
    kdeClipToScope, setKdeClipToScope,
    kdeOpacity, setKdeOpacity,
    kdeShowPoints, setKdeShowPoints,
    kdePointColor, setKdePointColor,
    pointCategoryVisual, setPointCategoryVisual, pointCategoryStyles, setPointCategoryStyle, resetPointCategoryStyles,
    pointSize, setPointSize, pointRadiusBuffer, setPointRadiusBuffer,
  } = useAppStore(useShallow(s => ({
    datasets: s.datasets,
    activeDatasetId: s.activeDatasetId,
    rawRows: s.rawRows,
    dataKeys: s.dataKeys,
    periods: s.periods,
    currentStep: s.currentStep,
    isCumulative: s.isCumulative,
    selectedPeriods: s.selectedPeriods,
    timelineStartKey: s.timelineStartKey,
    timelineEndKey: s.timelineEndKey,
    groupingMode: s.groupingMode,
    adminLevel: s.adminLevel,
    ingestionMode: s.ingestionMode,
    isZenMode: s.isZenMode,
    palette: s.palette,
    setPalette: s.setPalette,
    globalBreaks: s.globalBreaks,
    setGlobalBreaks: s.setGlobalBreaks,
    numClasses: s.numClasses,
    setNumClasses: s.setNumClasses,
    customColors: s.customColors,
    setCustomColors: s.setCustomColors,
    isBreaksCustomized: s.isBreaksCustomized,
    resetBreaks: s.resetBreaks,
    breaksStart: s.breaksStart,
    setBreaksStart: s.setBreaksStart,
    showLegendZeroRow: s.showLegendZeroRow,
    setShowLegendZeroRow: s.setShowLegendZeroRow,
    colorMode: s.colorMode,
    displayMode: s.displayMode,
    scope: s.scope,
    bubbleScale: s.bubbleScale,
    setBubbleScale: s.setBubbleScale,
    geoMode: s.geoMode,
    pointStyle: s.pointStyle,
    pointColor: s.pointColor,
    setPointColor: s.setPointColor,
    pointColorStrategy: s.pointColorStrategy,
    setPointColorStrategy: s.setPointColorStrategy,
    kdeKernel: s.kdeKernel,
    setKdeKernel: s.setKdeKernel,
    kdeBandwidthMode: s.kdeBandwidthMode,
    setKdeBandwidthMode: s.setKdeBandwidthMode,
    kdeBandwidthKm: s.kdeBandwidthKm,
    setKdeBandwidthKm: s.setKdeBandwidthKm,
    kdeScaleMode: s.kdeScaleMode,
    setKdeScaleMode: s.setKdeScaleMode,
    kdeWeighted: s.kdeWeighted,
    setKdeWeighted: s.setKdeWeighted,
    kdeClipToScope: s.kdeClipToScope,
    setKdeClipToScope: s.setKdeClipToScope,
    kdeOpacity: s.kdeOpacity,
    setKdeOpacity: s.setKdeOpacity,
    kdeShowPoints: s.kdeShowPoints,
    setKdeShowPoints: s.setKdeShowPoints,
    kdePointColor: s.kdePointColor,
    setKdePointColor: s.setKdePointColor,
    pointCategoryVisual: s.pointCategoryVisual,
    setPointCategoryVisual: s.setPointCategoryVisual,
    pointCategoryStyles: s.pointCategoryStyles,
    setPointCategoryStyle: s.setPointCategoryStyle,
    resetPointCategoryStyles: s.resetPointCategoryStyles,
    pointSize: s.pointSize,
    setPointSize: s.setPointSize,
    pointRadiusBuffer: s.pointRadiusBuffer,
    setPointRadiusBuffer: s.setPointRadiusBuffer,
  })))
  const { t, language } = useTranslation()
  const isTh = language === 'th'
  const activeDataset = datasets.find(d => d.id === activeDatasetId) || datasets[datasets.length - 1]
  const hasNumericPointVal = useMemo(
    () => hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode }),
    [rawRows, dataKeys, periods, ingestionMode]
  )
  const categoryEntries = useMemo(
    () => (geoMode === 'coordinate' && dataKeys.color ? getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles) : []),
    [geoMode, rawRows, dataKeys, pointCategoryStyles]
  )
  const isHeatmapMode = geoMode === 'coordinate' && pointStyle === 'heatmap'
  const hasColorDrivenByColumn = categoryEntries.length > 0
    ? pointCategoryVisual !== 'shape'
    : (Boolean(dataKeys.color) && colorMode === 'custom')
  const [geoTick, setGeoTick] = useState(0)
  useEffect(() => {
    const cb = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(cb)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(cb)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])
  const usesPointValueColor = geoMode === 'coordinate'
    && hasNumericPointVal
    && pointStyle !== 'heatmap'
    && pointColorStrategy === 'value'
    && !hasColorDrivenByColumn
  const autoKdeBandwidthKm = useMemo(() => {
    void currentStep
    void isCumulative
    void selectedPeriods
    void timelineStartKey
    void timelineEndKey
    void groupingMode
    void dataKeys
    void periods
    void ingestionMode
    void geoTick
    if (!isHeatmapMode || rawRows.length === 0) return kdeBandwidthKm
    const slice = getActiveCoordinatesSlice(undefined, scope)
    const out = getCoordinateKdeSurface(slice, {
      scope,
      adminLevel,
      hasNumericVal: hasNumericPointVal,
      palette,
      customColors,
      kdeKernel,
      kdeBandwidthMode: 'auto',
      kdeBandwidthKm,
      kdeScaleMode,
      kdeWeighted,
      kdeClipToScope: false,
      kdeOpacity,
      skipRender: true,
    })
    return out.bandwidthKm || kdeBandwidthKm
  }, [
    isHeatmapMode,
    rawRows,
    dataKeys,
    periods,
    currentStep,
    isCumulative,
    selectedPeriods,
    timelineStartKey,
    timelineEndKey,
    groupingMode,
    adminLevel,
    ingestionMode,
    scope,
    hasNumericPointVal,
    palette,
    customColors,
    kdeKernel,
    kdeWeighted,
    kdeBandwidthKm,
    kdeScaleMode,
    kdeOpacity,
    geoTick,
  ])
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(true)
  const paletteContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!paletteOpen) return
    const handleOutsideClick = (e: MouseEvent) => {
      if (paletteContainerRef.current && !paletteContainerRef.current.contains(e.target as Node)) {
        setPaletteOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [paletteOpen])

  return (
    <aside
      className={clsx(
        'flex flex-col h-full bg-spatio-surface border-r border-spatio-border',
        'transition-all duration-300 ease-in-out shrink-0',
        isZenMode ? 'w-0 border-r-0 border-transparent opacity-0 pointer-events-none overflow-hidden' : (collapsed ? 'w-[60px]' : 'w-[220px]')
      )}
    >
      {/* Logo */}
      <div className={clsx(
        'flex items-center gap-3 px-4 py-5 border-b border-spatio-border',
        collapsed && 'justify-center px-0'
      )}>
        {collapsed ? (
          <img 
            src={`${import.meta.env.BASE_URL}SpatioEvolution_icon.png`} 
            alt="Icon" 
            className="w-8 h-8 rounded-lg object-contain" 
          />
        ) : (
          <div className="flex items-center justify-between w-full select-none">
            <img 
              src={`${import.meta.env.BASE_URL}SpatioEvolution_logo.png`} 
              alt="Logo" 
              className="w-[115px] object-contain object-left shrink-0" 
            />
            <span className="text-[9px] font-black text-spatio-muted bg-slate-500/10 border border-slate-500/20 px-1.5 py-0.5 rounded-md whitespace-nowrap leading-none shrink-0">
              v2.1
            </span>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* Nav Items */}
        <nav className="py-3 px-2 space-y-1">
          {/* 1. Live Explorer (Primary) */}
          <button
            onClick={() => onNavigate('explorer')}
            title={collapsed ? t('nav_explorer') : undefined}
            className={clsx(
              'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all duration-150 cursor-pointer',
              collapsed ? 'justify-center' : '',
              activePage === 'explorer'
                ? 'bg-spatio-primary/15 text-spatio-primary font-bold'
                : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/5'
            )}
          >
            <span className="shrink-0"><Map size={18} /></span>
            {!collapsed && (
              <span className="flex-1 text-left truncate font-semibold text-spatio-text">{t('nav_explorer')}</span>
            )}
            {!collapsed && (
              <span className="spatio-badge bg-spatio-primary/20 text-spatio-primary text-[10px]">
                LIVE
              </span>
            )}
          </button>

          {/* 2. Collapsible Tools Dropdown */}
          {collapsed ? (
            // In collapsed mode, render the rest of the icons as simple buttons
            <div className="pt-2 border-t border-slate-300/10 dark:border-slate-800/20 flex flex-col gap-1 mt-2">
              <button
                onClick={() => onNavigate('export')}
                title={t('nav_export')}
                className={clsx(
                  "w-full flex items-center justify-center p-2.5 rounded-lg transition-all cursor-pointer",
                  activePage === 'export' ? 'bg-spatio-primary/10 text-spatio-primary' : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/5'
                )}
              >
                <Download size={18} />
              </button>
              <button
                onClick={() => onNavigate('settings')}
                title={t('nav_settings')}
                className={clsx(
                  "w-full flex items-center justify-center p-2.5 rounded-lg transition-all cursor-pointer",
                  activePage === 'settings' ? 'bg-spatio-primary/10 text-spatio-primary' : 'text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/5'
                )}
              >
                <Settings size={18} />
              </button>
            </div>
          ) : (
            // In expanded mode, render as a collapsible accordion
            <div className="space-y-1 mt-3">
              {/* Header Toggle Button */}
              <button
                onClick={() => setToolsOpen(!toolsOpen)}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider hover:text-slate-700 dark:hover:text-slate-200 transition-colors select-none cursor-pointer"
              >
                <span>{isTh ? 'เครื่องมือ & ตั้งค่า' : 'Tools & Settings'}</span>
                <span className={clsx(
                  "transition-transform duration-200 text-slate-500 shrink-0",
                  toolsOpen ? "rotate-180" : "rotate-0"
                )}>
                  <ChevronDown size={14} />
                </span>
              </button>

              {/* Collapsible Panel with max-height transition */}
              <div className={clsx(
                "transition-all duration-300 overflow-hidden",
                toolsOpen ? "max-h-[220px] opacity-100 mt-1.5" : "max-h-0 opacity-0 pointer-events-none"
              )}>
                <div className="mx-1 p-1.5 rounded-xl border border-slate-300/10 dark:border-slate-800/30 bg-slate-100/10 dark:bg-slate-900/40 backdrop-blur-md flex flex-col gap-1 shadow-inner">

                  {/* Export */}
                  <button
                    onClick={() => onNavigate('export')}
                    className={clsx(
                      "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs transition-all duration-150 cursor-pointer font-medium hover:translate-x-0.5 text-left",
                      activePage === 'export'
                        ? "bg-spatio-primary/15 text-spatio-primary font-semibold"
                        : "text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface-hover/60 dark:hover:bg-white/5"
                    )}
                  >
                    <span className="shrink-0"><Download size={15} /></span>
                    <span className="flex-1 text-left truncate">{t('nav_export')}</span>
                  </button>

                  {/* Settings */}
                  <button
                    onClick={() => onNavigate('settings')}
                    className={clsx(
                      "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs transition-all duration-150 cursor-pointer font-medium hover:translate-x-0.5 text-left",
                      activePage === 'settings'
                        ? "bg-spatio-primary/15 text-spatio-primary font-semibold"
                        : "text-spatio-muted hover:text-spatio-text hover:bg-spatio-surface-hover/60 dark:hover:bg-white/5"
                    )}
                  >
                    <span className="shrink-0"><Settings size={15} /></span>
                    <span className="flex-1 text-left truncate">{t('nav_settings')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </nav>

      {/* Class Interval & Palette Settings */}
      {!collapsed && rawRows.length > 0 && ((geoMode === 'admin' && colorMode !== 'custom' && (displayMode === 'choropleth' || displayMode === 'bubble')) || usesPointValueColor || isHeatmapMode) && (
        <div className="mx-2.5 my-1 p-3 rounded-xl border border-slate-300/40 bg-slate-100/35 dark:bg-slate-950/60 dark:border-slate-800/35 backdrop-blur-md flex flex-col gap-3 select-none animate-fade-in shrink-0">
          <div className="flex items-center gap-1.5 pb-2 border-b border-slate-300/50 dark:border-slate-700/50">
            <Palette size={14} className="text-indigo-400" />
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
              {isHeatmapMode
                ? (isTh ? 'ชุดสีความหนาแน่น KDE' : 'KDE Color Ramp')
                : `${t('settings_palette')} / ${isTh ? 'อันตภาคชั้น' : 'Class Intervals'}`}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {!isHeatmapMode && (
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-slate-600 dark:text-slate-300 w-12 font-medium shrink-0">{isTh ? 'จำนวนชั้น:' : 'Classes:'}</span>
              <div className="flex-1 flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded overflow-hidden h-7 select-none">
                <button
                  type="button"
                  onClick={() => numClasses > 3 && setNumClasses(numClasses - 1)}
                  disabled={numClasses <= 3}
                  className={clsx(
                    "w-8 h-full flex items-center justify-center border-r border-slate-300 dark:border-slate-700 text-xs font-bold transition-all active:bg-black/5 dark:active:bg-white/5 cursor-pointer",
                    numClasses <= 3 ? "text-slate-300 dark:text-slate-600 cursor-not-allowed" : "text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                  )}
                >
                  -
                </button>
                <div className="flex-1 text-center text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {numClasses} {isTh ? 'ชั้น' : 'classes'}
                </div>
                <button
                  type="button"
                  onClick={() => numClasses < 8 && setNumClasses(numClasses + 1)}
                  disabled={numClasses >= 8}
                  className={clsx(
                    "w-8 h-full flex items-center justify-center border-l border-slate-300 dark:border-slate-700 text-xs font-bold transition-all active:bg-black/5 dark:active:bg-white/5 cursor-pointer",
                    numClasses >= 8 ? "text-slate-300 dark:text-slate-600 cursor-not-allowed" : "text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                  )}
                >
                  +
                </button>
              </div>
            </div>
            )}

            <div className="flex items-center gap-2 relative">
              <span className="text-[10px] text-slate-600 dark:text-slate-300 w-12 font-medium shrink-0">{isTh ? 'ชุดสี:' : 'Palette:'}</span>
              <div ref={paletteContainerRef} className="flex-1 relative">
                <button
                  type="button"
                  onClick={() => setPaletteOpen(!paletteOpen)}
                  className="w-full flex items-center justify-between gap-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded text-xs px-2 py-1 text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer hover:border-slate-400 dark:hover:border-slate-600 transition-colors"
                  title={palette === 'Custom' ? 'Custom' : palette}
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    {palette === 'Custom' ? (
                      <div className="w-full h-3 rounded bg-gradient-to-r from-red-500 via-emerald-400 to-blue-500 shrink-0 shadow-sm animate-fade-in" />
                    ) : (
                      <div className="flex w-full h-3 rounded overflow-hidden shrink-0 shadow-sm animate-fade-in">
                        {(COLOR_PALETTES[palette] || []).map((color, idx) => (
                          <div key={idx} className="flex-1 h-full" style={{ backgroundColor: color }} />
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="text-[8px] text-slate-400 dark:text-slate-500 shrink-0">▼</span>
                </button>

                {paletteOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl py-1 z-[2000] max-h-48 overflow-y-auto flex flex-col gap-0.5 animate-fade-in">
                      {Object.keys(COLOR_PALETTES).map((p) => {
                        const colors = COLOR_PALETTES[p] || []
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={() => {
                              setPalette(p as ColorPalette)
                              setPaletteOpen(false)
                            }}
                            className={clsx(
                              "w-full flex items-center px-2 py-1.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer",
                              palette === p && "bg-slate-100 dark:bg-slate-800"
                            )}
                            title={p}
                          >
                            <div className="flex w-full h-3 rounded overflow-hidden shrink-0 shadow-sm">
                              {colors.map((color, idx) => (
                                <div key={idx} className="flex-1 h-full" style={{ backgroundColor: color }} />
                              ))}
                            </div>
                          </button>
                        )
                      })}

                      <button
                        type="button"
                        onClick={() => {
                          setPalette('Custom')
                          setPaletteOpen(false)
                        }}
                        className={clsx(
                          "w-full flex items-center px-2 py-1.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer",
                          palette === 'Custom' && "bg-slate-100 dark:bg-slate-800"
                        )}
                        title={isTh ? 'Custom (กำหนดสีเอง)' : 'Custom Palette'}
                      >
                        <div className="w-full h-3 rounded bg-gradient-to-r from-red-500 via-emerald-400 to-blue-500 shrink-0 shadow-sm" />
                      </button>
                    </div>
                )}
              </div>
            </div>

            {geoMode === 'admin' && displayMode === 'bubble' && (
              <div className="w-full flex items-center gap-2 mt-1 select-none animate-fade-in border-t border-slate-300/30 dark:border-slate-700/30 pt-2 pb-1">
                <span className="text-[10px] text-slate-600 dark:text-slate-300 w-12 font-medium shrink-0">
                  {t('exp_bubble_size')}:
                </span>
                <div className="flex-1 flex items-center pr-1.5 min-w-0">
                  <input
                    type="range"
                    min="0.2"
                    max="1.8"
                    step="0.1"
                    value={bubbleScale}
                    onChange={(e) => setBubbleScale(parseFloat(e.target.value))}
                    className="w-full flex-1 min-w-0 h-1 accent-indigo-500 cursor-pointer appearance-none bg-slate-300 dark:bg-slate-700 rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:shadow"
                  />
                </div>
              </div>
            )}

            {isHeatmapMode && palette === 'Custom' && (
              <div className="flex flex-col gap-1 mt-1 p-1.5 rounded bg-slate-500/5 border border-spatio-border/20">
                <span className="text-[9px] font-bold text-slate-700 dark:text-slate-200">
                  {isTh ? 'เฉดสี Heatmap (กำหนดเอง)' : 'Custom Heatmap Stops'}
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(customColors.length > 0 ? customColors : COLOR_PALETTES.YlOrRd).map((c, idx, arr) => (
                    <input
                      key={idx}
                      type="color"
                      value={c}
                      onChange={(e) => {
                        const base = [...arr]
                        base[idx] = e.target.value
                        setCustomColors(base)
                      }}
                      title={`Stop ${idx + 1}`}
                      className="w-5 h-5 p-0 border-0 rounded cursor-pointer shrink-0 bg-transparent"
                    />
                  ))}
                </div>
              </div>
            )}

            {!isHeatmapMode && (
            <div className="flex flex-col gap-1.5 mt-1">
              <div className="flex justify-between items-center pr-1">
                <span className="text-[9px] font-bold text-slate-700 dark:text-slate-200">{isTh ? 'กำหนดค่าช่วง (Breaks)' : 'Break Ranges'}</span>
                {isBreaksCustomized && (
                  <button
                    type="button"
                    onClick={resetBreaks}
                    className="text-[9px] font-semibold text-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer select-none transition-colors border-0 bg-transparent p-0"
                  >
                    {isTh ? 'รีเซ็ต' : 'Reset'}
                  </button>
                )}
              </div>

              {/* Show Null in Legend toggle */}
              <div className="flex items-center justify-between p-1.5 rounded bg-slate-500/5 border border-spatio-border/20 mb-2">
                <span className="text-[9.5px] text-slate-600 dark:text-slate-400 font-medium">
                  {isTh ? 'แสดงพื้นที่ 0 / null ในคำอธิบาย:' : 'Show 0 / null in legend:'}
                </span>
                <input
                  type="checkbox"
                  checked={showLegendZeroRow}
                  onChange={(e) => setShowLegendZeroRow(e.target.checked)}
                  className="w-3.5 h-3.5 accent-indigo-500 rounded cursor-pointer shrink-0"
                />
              </div>

              {/* Grid of breaks */}
              <div className="grid grid-cols-[16px_1fr_10px_1fr] gap-x-2 gap-y-1.5 items-center mt-1">
                {globalBreaks.map((b, i) => {
                  const rangeStart = i === 0 
                    ? breaksStart 
                    : getNextStartValue(globalBreaks[i - 1])
                  
                  return (
                    <React.Fragment key={i}>
                      {/* Column 1: Swatch / Color Picker */}
                      <div>
                        {palette === 'Custom' ? (
                          <input 
                            type="color" 
                            value={customColors[i] ?? '#cccccc'}
                            onChange={(e) => {
                              const newColors = [...customColors]
                              newColors[i] = e.target.value
                              setCustomColors(newColors)
                            }}
                            className="w-4 h-4 p-0 border-0 rounded cursor-pointer shrink-0 block"
                          />
                        ) : (
                          <div className="w-3.5 h-3.5 rounded border border-slate-400/30 dark:border-slate-500/30 shrink-0" 
                               style={{ backgroundColor: COLOR_PALETTES[palette]?.[i] ?? COLOR_PALETTES[palette]?.[COLOR_PALETTES[palette]?.length - 1] ?? '#ccc' }} 
                          />
                        )}
                      </div>

                      {/* Column 2: Range Start (Editable for first row, read-only for others) */}
                      {i === 0 ? (
                        <DraftBreakInput
                          value={breaksStart}
                          onCommit={(n) => {
                            const clamped = globalBreaks.length > 0 ? Math.min(n, globalBreaks[0]) : n
                            setBreaksStart(clamped)
                            return clamped
                          }}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-md text-[10.5px] px-1 py-0.5 text-slate-700 dark:text-slate-300 text-center font-semibold focus:outline-none focus:border-indigo-500 transition-colors"
                        />
                      ) : (
                        <div className="w-full bg-slate-100/50 dark:bg-slate-900/35 border border-slate-200/50 dark:border-slate-800/50 rounded-md text-[10.5px] px-1 py-0.5 text-slate-500 dark:text-slate-400 text-center font-semibold select-none truncate" title={rangeStart.toString()}>
                          {rangeStart.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 10 })}
                        </div>
                      )}

                      {/* Column 3: Separator */}
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 text-center font-medium">
                        –
                      </span>

                      {/* Column 4: Input for End Value */}
                      <DraftBreakInput
                        value={b}
                        onCommit={(n) => {
                          const clamped = Math.max(breaksStart, n)
                          const newBreaks = [...globalBreaks]
                          newBreaks[i] = clamped
                          newBreaks.sort((a, c) => a - c)
                          setGlobalBreaks(newBreaks)
                          return clamped
                        }}
                        className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-md text-[10.5px] px-1.5 py-0.5 text-slate-700 dark:text-slate-300 text-center font-semibold focus:outline-none focus:border-indigo-500 transition-colors"
                      />
                    </React.Fragment>
                  )
                })}

                {/* Overflow row (> maxBreak) */}
                {globalBreaks.length > 0 && (
                  <React.Fragment>
                    {/* Column 1: Swatch */}
                    <div>
                      {palette === 'Custom' ? (
                        <input
                          type="color"
                          value={customColors[globalBreaks.length] ?? '#cccccc'}
                          onChange={(e) => {
                            const newColors = [...customColors]
                            newColors[globalBreaks.length] = e.target.value
                            setCustomColors(newColors)
                          }}
                          className="w-4 h-4 p-0 border-0 rounded cursor-pointer shrink-0 block"
                        />
                      ) : (
                        <div className="w-3.5 h-3.5 rounded border border-slate-400/30 dark:border-slate-500/30 shrink-0"
                          style={{ backgroundColor: COLOR_PALETTES[palette]?.[globalBreaks.length] ?? COLOR_PALETTES[palette]?.[COLOR_PALETTES[palette]?.length - 1] ?? '#ccc' }}
                        />
                      )}
                    </div>

                    {/* Column 2: Label for overflow */}
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 text-center font-bold font-mono block">
                      &gt;
                    </span>

                    {/* Column 3: Empty separator space */}
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 text-center font-medium"></span>

                    {/* Column 4: Label of value */}
                    <div className="w-full bg-slate-100/50 dark:bg-slate-900/35 border border-slate-200/50 dark:border-slate-800/50 rounded-md text-[10.5px] px-1.5 py-0.5 text-slate-500 dark:text-slate-400 text-center font-semibold select-none truncate" title={globalBreaks[globalBreaks.length - 1].toString()}>
                      {globalBreaks[globalBreaks.length - 1].toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 10 })}
                    </div>
                  </React.Fragment>
                )}
              </div>
            </div>
            )}
          </div>
        </div>
      )}

      {/* Point Styling & Community Radius Settings for Coordinate Mode */}
      {!collapsed && rawRows.length > 0 && geoMode === 'coordinate' && (
        <div className="mx-2.5 my-1 p-3 rounded-xl border border-slate-300/40 bg-slate-100/35 dark:bg-slate-950/60 dark:border-slate-800/35 backdrop-blur-md flex flex-col gap-3 select-none animate-fade-in shrink-0">
          <div className="flex items-center gap-1.5 pb-2 border-b border-slate-300/50 dark:border-slate-700/50">
            <Palette size={14} className="text-blue-400" />
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
              {isHeatmapMode
                ? (isTh ? 'ตั้งค่า 2D KDE Heatmap' : '2D KDE Heatmap Settings')
                : (isTh ? 'รูปแบบจุดพิกัด' : 'Point Styling')}
            </span>
          </div>

          <div className="flex flex-col gap-2.5">
            {isHeatmapMode ? (
              <>
                {/* Method explanation badge */}
                <div className="p-2 rounded-lg bg-indigo-500/10 border border-indigo-500/25 text-[9.5px] leading-snug text-slate-700 dark:text-slate-200">
                  <div className="font-bold text-indigo-600 dark:text-indigo-400">
                    2D Kernel Density Estimation (KDE)
                  </div>
                  <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                    {isTh
                      ? 'คำนวณความหนาแน่นเชิงพื้นที่ต่อ ตร.กม. ตามระยะทางจริง'
                      : 'Metric spatial density per km² across true surface distance.'}
                  </div>
                </div>

                {/* Kernel function selector */}
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    {isTh ? 'ฟังก์ชันเคอร์เนล (Kernel):' : 'Kernel Function:'}
                  </span>
                  <div className="grid grid-cols-2 gap-1 bg-white/60 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-300/50 dark:border-slate-800">
                    {([
                      { id: 'quartic', label: 'Quartic' },
                      { id: 'gaussian', label: 'Gaussian' },
                    ] as const).map(k => (
                      <button
                        key={k.id}
                        type="button"
                        onClick={() => setKdeKernel(k.id)}
                        className={clsx(
                          'py-1 rounded text-[9.5px] font-bold transition-all cursor-pointer text-center',
                          kdeKernel === k.id
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {k.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[9px] text-slate-500 dark:text-slate-400 leading-tight">
                    {kdeKernel === 'quartic'
                      ? (isTh ? 'Quartic (Biweight): มาตรฐาน GIS ขอบชัดเจนที่รัศมี h' : 'Quartic (Biweight): GIS standard with compact cutoff at h')
                      : (isTh ? 'Gaussian: กระจายเรียบต่อเนื่อง ครอบคลุมระยะ 3h' : 'Gaussian: smooth continuous decay over 3h support')}
                  </span>
                </div>

                {/* Bandwidth mode & slider */}
                <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                  <div className="flex justify-between items-center text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    <span>{isTh ? 'รัศมีค้นหา (h):' : 'Bandwidth (h):'}</span>
                    <span className="font-mono font-bold text-indigo-500">
                      {(kdeBandwidthMode === 'auto' ? autoKdeBandwidthKm : kdeBandwidthKm).toFixed(1)} km
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 bg-white/60 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-300/50 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setKdeBandwidthMode('auto')}
                      className={clsx(
                        'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                        kdeBandwidthMode === 'auto'
                          ? 'bg-indigo-500 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      )}
                    >
                      {isTh ? 'อัตโนมัติ (Silverman)' : 'Auto (Silverman)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setKdeBandwidthMode('manual')}
                      className={clsx(
                        'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                        kdeBandwidthMode === 'manual'
                          ? 'bg-indigo-500 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      )}
                    >
                      {isTh ? 'กำหนดเอง' : 'Manual'}
                    </button>
                  </div>
                  {kdeBandwidthMode === 'manual' && (
                    <div className="flex items-center pr-1.5 min-w-0">
                      <input
                        type="range"
                        min="0.5"
                        max="50"
                        step="0.5"
                        value={kdeBandwidthKm}
                        onChange={(e) => setKdeBandwidthKm(Number(e.target.value))}
                        className="w-full flex-1 min-w-0 h-1.5 accent-indigo-500 cursor-pointer appearance-none bg-slate-300 dark:bg-slate-700 rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:shadow"
                      />
                    </div>
                  )}
                </div>

                {/* Timeline scale mode (Global Max vs Per-frame) */}
                {periods.length > 1 && (
                  <div className="flex flex-col gap-1 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                    <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      {isTh ? 'สเกลสี Timeline:' : 'Timeline Color Scale:'}
                    </span>
                    <div className="grid grid-cols-2 gap-1 bg-white/60 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-300/50 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setKdeScaleMode('global')}
                        className={clsx(
                          'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                          kdeScaleMode === 'global'
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {isTh ? 'Global Max (คงที่)' : 'Global Max'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setKdeScaleMode('per-frame')}
                        className={clsx(
                          'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                          kdeScaleMode === 'per-frame'
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {isTh ? 'Per-frame (รายช่วง)' : 'Per-frame'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Weighting toggle (when dataset has numeric value column) */}
                {hasNumericPointVal && (
                  <div className="flex flex-col gap-1 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                    <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      {isTh ? 'การถ่วงน้ำหนัก:' : 'Weighting:'}
                    </span>
                    <div className="grid grid-cols-2 gap-1 bg-white/60 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-300/50 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setKdeWeighted(true)}
                        className={clsx(
                          'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                          kdeWeighted
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {isTh ? 'ตามค่า (ราย/ตร.กม.)' : 'Weighted (cases)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setKdeWeighted(false)}
                        className={clsx(
                          'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                          !kdeWeighted
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {isTh ? 'นับจุด (จุด/ตร.กม.)' : 'Count Only (pts)'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Heatmap Opacity */}
                <div className="flex flex-col gap-1 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                  <div className="flex justify-between items-center text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    <span>{isTh ? 'ความทึบความร้อน:' : 'Heat Opacity:'}</span>
                    <span className="font-mono font-bold text-indigo-500">{Math.round(kdeOpacity * 100)}%</span>
                  </div>
                  <div className="flex items-center pr-1.5 min-w-0">
                    <input
                      type="range"
                      min="0.2"
                      max="1"
                      step="0.05"
                      value={kdeOpacity}
                      onChange={(e) => setKdeOpacity(Number(e.target.value))}
                      className="w-full flex-1 min-w-0 h-1.5 accent-indigo-500 cursor-pointer appearance-none bg-slate-300 dark:bg-slate-700 rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:shadow"
                    />
                  </div>
                </div>

                {/* Optional Scope Clip */}
                <div className="flex flex-col gap-1 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                  <label className="flex items-center justify-between gap-2 text-[10px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                    <span>{isTh ? 'ตัดขอบตามขอบเขตพื้นที่:' : 'Clip to Boundary:'}</span>
                    <input
                      type="checkbox"
                      checked={kdeClipToScope}
                      onChange={(e) => setKdeClipToScope(e.target.checked)}
                      className="w-3.5 h-3.5 accent-indigo-500 rounded cursor-pointer shrink-0"
                    />
                  </label>
                  <span className="text-[9px] text-slate-500 dark:text-slate-400 leading-tight">
                    {isTh
                      ? 'ค่าเริ่มต้นปิด เพื่อให้สีกระจายข้ามเส้นแบ่งเขตได้ตามจริง'
                      : 'Off by default so density spreads naturally across borders'}
                  </span>
                </div>

                {/* Overlay Point Markers & Custom Color */}
                <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                  <label className="flex items-center justify-between gap-2 text-[10px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                    <span>{isTh ? 'แสดงจุดพิกัดบน Heatmap:' : 'Show Overlay Points:'}</span>
                    <input
                      type="checkbox"
                      checked={kdeShowPoints}
                      onChange={(e) => setKdeShowPoints(e.target.checked)}
                      className="w-3.5 h-3.5 accent-indigo-500 rounded cursor-pointer shrink-0"
                    />
                  </label>
                  {kdeShowPoints && (
                    <div className="flex flex-col gap-1.5 pl-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[9.5px] text-slate-600 dark:text-slate-300">
                          {isTh ? 'สีจุด:' : 'Dot Color:'}
                        </span>
                        <div className="flex items-center gap-1">
                          {['#ffffff', '#0f172a', '#ef4444', '#3b82f6', '#22c55e', '#fbbf24'].map(c => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setKdePointColor(c)}
                              style={{ backgroundColor: c }}
                              className={clsx(
                                'w-4 h-4 rounded-full border cursor-pointer transition-transform',
                                kdePointColor.toLowerCase() === c ? 'border-indigo-500 scale-110 ring-1 ring-indigo-500/50' : 'border-slate-400/60 hover:scale-105'
                              )}
                              title={c}
                            />
                          ))}
                          <input
                            type="color"
                            value={kdePointColor}
                            onChange={(e) => setKdePointColor(e.target.value)}
                            className="w-4 h-4 p-0 border-0 rounded cursor-pointer bg-transparent shrink-0"
                            title={isTh ? 'เลือกสีจุด' : 'Pick dot color'}
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <div className="flex justify-between items-center text-[9.5px] text-slate-600 dark:text-slate-300">
                          <span>{isTh ? 'ขนาดจุด:' : 'Dot Size:'}</span>
                          <span className="font-mono font-bold text-indigo-500">{pointSize}px</span>
                        </div>
                        <input
                          type="range"
                          min="4"
                          max="14"
                          step="1"
                          value={pointSize}
                          onChange={(e) => setPointSize(Number(e.target.value))}
                          className="w-full h-1.5 accent-indigo-500 cursor-pointer appearance-none bg-slate-300 dark:bg-slate-700 rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:shadow"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Coloring Strategy (By Value vs Single Color) when numeric values exist and column-color isn't overriding */}
                {hasNumericPointVal && !hasColorDrivenByColumn && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      {isTh ? 'โหมดสีจุด:' : 'Point Coloring:'}
                    </span>
                    <div className="grid grid-cols-2 gap-1 bg-white/60 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-300/50 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setPointColorStrategy('value')}
                        className={clsx(
                          'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                          pointColorStrategy === 'value'
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {isTh ? 'ตามค่า (ชั้นสี)' : 'By Value'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPointColorStrategy('single')}
                        className={clsx(
                          'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                          pointColorStrategy === 'single'
                            ? 'bg-indigo-500 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        )}
                      >
                        {isTh ? 'สีเดียว (ตำแหน่ง)' : 'Single Color'}
                      </button>
                    </div>
                  </div>
                )}

                {/* User-customizable single Point Color picker (location-focused or Single Color mode) */}
                {!hasColorDrivenByColumn && (!hasNumericPointVal || pointColorStrategy === 'single') && (
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      {isTh ? 'สีจุดพิกัด:' : 'Point Color:'}
                    </span>
                    <div className="flex items-center gap-1">
                      {['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#0f172a'].map(c => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setPointColor(c)}
                          style={{ backgroundColor: c }}
                          className={clsx(
                            'w-4 h-4 rounded-full border cursor-pointer transition-transform',
                            pointColor.toLowerCase() === c ? 'border-indigo-500 scale-110 ring-1 ring-indigo-500/50' : 'border-slate-400/50 hover:scale-105'
                          )}
                          title={c}
                        />
                      ))}
                      <input
                        type="color"
                        value={pointColor}
                        onChange={(e) => setPointColor(e.target.value)}
                        className="w-4 h-4 p-0 border-0 rounded cursor-pointer bg-transparent shrink-0"
                        title={isTh ? 'เลือกสีจุดเอง' : 'Pick custom point color'}
                      />
                    </div>
                  </div>
                )}

                {/* Point Size Slider */}
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between items-center text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    <span>{isTh ? 'ขนาดจุด:' : 'Point Size:'}</span>
                    <span className="font-mono font-bold text-indigo-500">{pointSize}px</span>
                  </div>
                  <div className="flex items-center pr-1.5 min-w-0">
                    <input
                      type="range"
                      min="4"
                      max="16"
                      step="1"
                      value={pointSize}
                      onChange={(e) => setPointSize(Number(e.target.value))}
                      className="w-full flex-1 min-w-0 h-1.5 accent-indigo-500 cursor-pointer appearance-none bg-slate-300 dark:bg-slate-700 rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:shadow"
                    />
                  </div>
                </div>
              </>
            )}

            {/* Category Style Controls */}
            {!isHeatmapMode && categoryEntries.length > 0 && (
              <div className="flex flex-col gap-2 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
                <div className="flex items-center justify-between">
                  <span className="text-[9.5px] font-bold text-slate-700 dark:text-slate-200 truncate" title={dataKeys.color}>
                    {isTh ? `หมวดหมู่: ${dataKeys.color}` : `Category: ${dataKeys.color}`}
                  </span>
                  {Object.keys(pointCategoryStyles).length > 0 && (
                    <button
                      type="button"
                      onClick={resetPointCategoryStyles}
                      className="text-[9px] font-semibold text-indigo-500 hover:text-indigo-400 cursor-pointer border-0 bg-transparent p-0 shrink-0"
                    >
                      {isTh ? 'รีเซ็ต' : 'Reset'}
                    </button>
                  )}
                </div>

                {/* 3-Mode Toggle: Color / Shape / Both */}
                <div className="grid grid-cols-3 gap-1 bg-white/60 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-300/50 dark:border-slate-800">
                  {([
                    { id: 'color', th: 'สี', en: 'Color' },
                    { id: 'shape', th: 'รูปร่าง', en: 'Shape' },
                    { id: 'both', th: 'สี+รูปร่าง', en: 'Both' },
                  ] as const).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPointCategoryVisual(opt.id)}
                      className={clsx(
                        'py-1 rounded text-[9px] font-bold transition-all cursor-pointer text-center',
                        pointCategoryVisual === opt.id
                          ? 'bg-indigo-500 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      )}
                    >
                      {isTh ? opt.th : opt.en}
                    </button>
                  ))}
                </div>

                {usesPointValueColor && pointCategoryVisual === 'shape' && (
                  <p className="text-[9px] text-indigo-600 dark:text-indigo-400 leading-snug">
                    {isTh ? 'รูปร่างตามหมวดหมู่ + สีไล่ระดับตามค่าตัวเลข' : 'Shape by category + color by numeric value'}
                  </p>
                )}

                {/* Per-category User Overrides */}
                <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {categoryEntries.map(entry => (
                    <div key={entry.label} className="flex items-center gap-1.5 bg-white/60 dark:bg-slate-900/60 border border-slate-300/40 dark:border-slate-800 rounded px-1.5 py-1">
                      <PointShapeIcon
                        shape={pointCategoryVisual === 'color' ? 'circle' : entry.shape}
                        color={pointCategoryVisual === 'shape' ? (usesPointValueColor ? '#94a3b8' : pointColor) : entry.color}
                        size={14}
                        className="shrink-0"
                      />
                      <span className="text-[10px] text-slate-700 dark:text-slate-200 truncate flex-1 min-w-0" title={entry.label}>
                        {entry.label}
                      </span>
                      {pointCategoryVisual !== 'shape' && (
                        <input
                          type="color"
                          value={entry.color}
                          onChange={(e) => setPointCategoryStyle(entry.label, { color: e.target.value })}
                          title={isTh ? 'เปลี่ยนสี' : 'Change color'}
                          className="w-4 h-4 p-0 border-0 rounded cursor-pointer shrink-0 bg-transparent"
                        />
                      )}
                      {pointCategoryVisual !== 'color' && (
                        <select
                          value={entry.shape}
                          onChange={(e) => setPointCategoryStyle(entry.label, { shape: e.target.value as PointShape })}
                          title={isTh ? 'เปลี่ยนรูปร่าง' : 'Change shape'}
                          className="text-[9.5px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0 focus:outline-none"
                        >
                          {POINT_SHAPES.map(sh => (
                            <option key={sh} value={sh}>
                              {POINT_SHAPE_LABELS[sh].symbol} {isTh ? POINT_SHAPE_LABELS[sh].th : POINT_SHAPE_LABELS[sh].en}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Buffer Radius (Points / Scaled modes, max 10,000 m) */}
            {!isHeatmapMode && (
            <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-300/30 dark:border-slate-700/30">
              <div className="flex justify-between items-center text-[10px] font-medium text-slate-600 dark:text-slate-300">
                <span>{isTh ? 'รัศมีขอบเขต:' : 'Buffer Radius:'}</span>
                <span className="font-mono font-bold text-indigo-500">
                  {pointRadiusBuffer > 0 ? `${pointRadiusBuffer.toLocaleString()} ${isTh ? 'เมตร' : 'm'}` : (isTh ? 'ปิด' : 'Off')}
                </span>
              </div>
              <div className="flex items-center pr-1.5 min-w-0">
                <input
                  type="range"
                  min="0"
                  max="10000"
                  step="100"
                  value={pointRadiusBuffer}
                  onChange={(e) => setPointRadiusBuffer(Number(e.target.value))}
                  className="w-full flex-1 min-w-0 h-1.5 accent-indigo-500 cursor-pointer appearance-none bg-slate-300 dark:bg-slate-700 rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:shadow"
                />
              </div>

              {/* Quick Presets up to 10 km */}
              <div className="grid grid-cols-3 gap-1 mt-1">
                {[
                  { label: isTh ? 'ปิด' : 'Off', value: 0 },
                  { label: '500m', value: 500 },
                  { label: '1km', value: 1000 },
                  { label: '2km', value: 2000 },
                  { label: '5km', value: 5000 },
                  { label: '10km', value: 10000 },
                ].map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setPointRadiusBuffer(p.value)}
                    className={clsx(
                      "text-[9px] font-semibold py-1 rounded transition-colors select-none cursor-pointer border text-center",
                      pointRadiusBuffer === p.value
                        ? "bg-indigo-500 text-white border-indigo-500 shadow-sm font-bold"
                        : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-800 hover:bg-black/5 dark:hover:bg-white/5"
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            )}
          </div>
        </div>
      )}

      {/* Spacer to push elements below down */}
      <div className="flex-1" />

      {/* Spatio Epidemiologist Assistant (SEA) */}
      {!collapsed ? (
        <div className="mx-2.5 my-3 p-3 rounded-xl border border-slate-300/40 bg-slate-100/35 dark:bg-slate-950/60 dark:border-slate-800/35 backdrop-blur-md flex flex-col gap-2.5 select-none animate-fade-in shrink-0">
          {/* Active Dataset Panel */}
          <div className="flex flex-col gap-1.5 pb-2.5 border-b border-slate-300/50 dark:border-slate-700/50">
            <div className="flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                {rawRows.length > 0 ? (
                  <>
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                  </>
                ) : (
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-slate-500"></span>
                )}
              </span>
              <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                {rawRows.length > 0 ? t('status_ready') : t('status_no_data')}
              </span>
            </div>
            {rawRows.length > 0 && datasets.length > 0 ? (
              <div className="flex gap-2 items-start mt-0.5">
                <Database size={14} className="text-blue-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate" title={activeDataset?.fileName}>
                    {activeDataset?.fileName}
                  </div>
                  <div className="text-[10px] text-slate-600 dark:text-slate-300 leading-normal mt-0.5">
                    {rawRows.length.toLocaleString()} {t('level_province') === 'จังหวัด' ? 'แถว' : 'rows'} ({periods.length} {t('level_province') === 'จังหวัด' ? 'ช่วงเวลา' : 'periods'})
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-[10px] text-slate-600 dark:text-slate-300 italic mt-0.5 leading-relaxed">
                {t('sidebar_import_prompt')}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Collapsed Mode Assistant Widget - Premium Floating Popover Tooltips */
        <div className="flex flex-col gap-2 py-3 border-t border-slate-300/80 dark:border-slate-800/80 items-center justify-center shrink-0">
          {/* Active Data Compact Indicator / Database Icon */}
          <div className="relative group cursor-pointer flex items-center justify-center w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition-all">
            <Database size={16} className={rawRows.length > 0 ? 'text-emerald-400' : 'text-slate-500'} />
            {rawRows.length > 0 && (
              <span className="absolute top-1 right-1 flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
              </span>
            )}

            {/* Popover Floating Card */}
            <div className="absolute left-[65px] bottom-0 w-60 p-3 rounded-xl border border-slate-300/60 bg-slate-50/95 dark:border-slate-700/60 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-[3000] flex flex-col gap-1.5 pointer-events-none select-none text-left">
              <div className="text-[10px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 bg-emerald-500 rounded-full animate-pulse"></span>
                {t('compact_active_data')}
              </div>
              {rawRows.length > 0 && datasets.length > 0 ? (
                <>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                    {activeDataset?.fileName}
                  </div>
                  <div className="text-[10px] text-slate-600 dark:text-slate-300 leading-tight">
                    {t('compact_rows', { count: rawRows.length.toLocaleString() })}
                  </div>
                  <div className="text-[10px] text-slate-600 dark:text-slate-300 leading-tight">
                    {t('compact_periods', { count: periods.length })}
                  </div>
                </>
              ) : (
                <div className="text-[10px] text-slate-600 dark:text-slate-400 italic">
                  {t('compact_no_data')}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>

      {/* Collapse Toggle */}
      <div className="p-2 border-t border-spatio-border">
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-center py-2 rounded-lg
                     text-spatio-muted hover:text-spatio-text hover:bg-black/5 dark:hover:bg-white/5
                     transition-all duration-150"
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>
    </aside>
  )
})
