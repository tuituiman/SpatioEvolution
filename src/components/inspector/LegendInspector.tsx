import React, { useState, useEffect, useMemo } from 'react'
import { ChevronRight, ChevronDown } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, MAX_EXPORT_LEGENDS } from '../../store/useAppStore'
import type { LegendWidgetConfig, MapWidgetConfig } from '../../store/useAppStore'
import { formatScopeItemLabel, getActiveScopeItems } from '../../utils/scopeHelpers'
import { resolveLegendWidgetBreaks } from '../../utils/exportScaleEngine'
import { computeActiveLegendBands } from '../../utils/legendHelpers'
import { registry } from '../../data/registry'
import { useTranslation } from '../../hooks/useTranslation'

interface Props { widgetId: string }

const COLOR_PRESETS = ['#f1f5f9', '#ffffff', '#ffeb3b', '#f97316', '#22c55e', '#06b6d4', '#94a3b8', '#0f172a']

const safeHex = (val: string, fallback = '#000000') => {
  const s = (val || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return fallback
}

const Swatch: React.FC<{ value: string; onChange: (v: string) => void; title?: string }> = ({ value, onChange, title = 'Custom color' }) => (
  <div className="flex gap-1.5 flex-wrap items-center">
    {COLOR_PRESETS.map(c => (
      <button key={c} onClick={() => onChange(c)}
        style={{ backgroundColor: c }}
        className={`w-5 h-5 rounded cursor-pointer border-2 transition-all ${value === c ? 'border-blue-400 scale-110' : 'border-slate-700 hover:scale-105'}`} />
    ))}
    <input type="color" value={safeHex(value)} onChange={e => onChange(e.target.value)}
      className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent" title={title} />
  </div>
)

const CollapsibleSection: React.FC<{ title: string; children: React.ReactNode; defaultOpen?: boolean }> = ({ title, children, defaultOpen = false }) => {
  const [isOpen, setIsOpen] = useState(defaultOpen)
  return (
    <div className="bg-slate-950/30 border border-slate-800 rounded-xl overflow-hidden">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between p-3 bg-slate-900/50 hover:bg-slate-800/50 transition-colors cursor-pointer"
      >
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{title}</span>
        {isOpen ? <ChevronDown size={14} className="text-slate-500" /> : <ChevronRight size={14} className="text-slate-500" />}
      </button>
      {isOpen && (
        <div className="p-3 pt-0 space-y-4 border-t border-slate-800/50 mt-3">
          {children}
        </div>
      )}
    </div>
  )
}

export const LegendInspector: React.FC<Props> = ({ widgetId }) => {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const {
    widgetConfigs,
    setWidgetConfig,
    globalBreaks,
    breaksStart,
    colorMode,
    palette,
    customColors,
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
    canvasWidgets,
    canvasSettings,
    setCanvasSettings,
    scope,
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
    recalculateBreaksFromExportMaps,
    generatePerMapLegends,
  } = useAppStore(useShallow(s => ({
    widgetConfigs: s.widgetConfigs,
    setWidgetConfig: s.setWidgetConfig,
    globalBreaks: s.globalBreaks,
    breaksStart: s.breaksStart,
    colorMode: s.colorMode,
    palette: s.palette,
    customColors: s.customColors,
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
    canvasWidgets: s.canvasWidgets,
    canvasSettings: s.canvasSettings,
    setCanvasSettings: s.setCanvasSettings,
    scope: s.scope,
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
    recalculateBreaksFromExportMaps: s.recalculateBreaksFromExportMaps,
    generatePerMapLegends: s.generatePerMapLegends,
  })))
  const config = (widgetConfigs[widgetId] ?? {}) as LegendWidgetConfig
  const setC = (patch: Partial<LegendWidgetConfig>) => setWidgetConfig(widgetId, patch as any)
  const mapWidgets = canvasWidgets.filter(w => w.type === 'map')
  const colorScaleMode = canvasSettings.colorScaleMode ?? 'shared-canvas'
  const [geoTick, setGeoTick] = useState(0)
  useEffect(() => {
    const cb = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(cb)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(cb)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])

  const formatMapScopeLabel = (mapId: string, idx: number) => {
    const cfg = widgetConfigs[mapId] as MapWidgetConfig | undefined
    const mScope = cfg?.customScope ?? scope
    const items = getActiveScopeItems(mScope)
    const areaText =
      items.length > 0
        ? items.map(it => formatScopeItemLabel(it, language)).join(', ')
        : isTh ? 'ทั่วประเทศ' : 'Nationwide'
    return `${isTh ? 'แผนที่' : 'Map'} #${idx + 1} (${areaText})`
  }

  const legendInfo = useMemo(
    () => {
      void geoTick
      return resolveLegendWidgetBreaks(
        {
          canvasSettings: { colorScaleMode },
          canvasWidgets,
          widgetConfigs,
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
          globalBreaks,
          isBreaksCustomized,
        },
        widgetId
      )
    },
    [
      widgetId, colorScaleMode, canvasWidgets, widgetConfigs, scope, dictionary,
      rawRows, periods, adminLevel, geoMode, isCumulative, selectedPeriods,
      timelineStartKey, timelineEndKey, numClasses, scaleStatsToRange,
      dataKeys, groupingMode, globalBreaks, isBreaksCustomized, geoTick,
    ]
  )

  const defaultBands = useMemo(
    () => {
      void currentStep
      void isCumulative
      void selectedPeriods
      void timelineStartKey
      void timelineEndKey
      void groupingMode
      void geoTick
      return computeActiveLegendBands({
        globalBreaks: legendInfo.breaks,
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
        scope: legendInfo.effectiveScope,
        scaleScope: legendInfo.effectiveScope,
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
      legendInfo.breaks, legendInfo.effectiveScope, breaksStart, palette, customColors, geoMode, colorMode,
      pointStyle, pointColor, pointColorStrategy, kdeKernel, kdeBandwidthMode, kdeBandwidthKm,
      kdeScaleMode, kdeWeighted, adminLevel, language,
      pointCategoryVisual, pointCategoryStyles, rawRows, dataKeys,
      periods, currentStep, isCumulative, selectedPeriods, timelineStartKey,
      timelineEndKey, groupingMode, geoTick, ingestionMode,
    ]
  )

  const hasCustomLabelOverrides = Boolean(
    config.customLabels && Object.values(config.customLabels).some(v => v && v.trim() !== '')
  )

  const defaultLabels = useMemo(() => {
    return defaultBands.map(b => b.label)
  }, [defaultBands])

  const handleCustomLabelChange = (index: number, val: string) => {
    setC({
      customLabels: {
        ...(config.customLabels || {}),
        [index]: val
      }
    })
  }

  const handleCustomize = () => {
    const initialBands: Array<{ color: string; label: string }> =
      defaultBands.length > 0
        ? defaultBands.map((b, i) => ({
            color: b.color,
            label: config.customLabels?.[i] || b.label,
          }))
        : [
            { color: '#22c55e', label: isTh ? 'ช่วงความเสี่ยงต่ำ' : 'Low Risk' },
            { color: '#fbbf24', label: isTh ? 'ช่วงความเสี่ยงปานกลาง' : 'Moderate Risk' },
            { color: '#ef4444', label: isTh ? 'ช่วงความเสี่ยงสูง' : 'High Risk' },
          ]
    setC({ customBands: initialBands })
  }

  const handleRevert = () => {
    setC({ customBands: undefined })
  }

  const handleCustomBandColorChange = (index: number, newColor: string) => {
    if (!config.customBands) return
    const updated = [...config.customBands]
    updated[index] = { ...updated[index], color: newColor }
    setC({ customBands: updated })
  }

  const handleCustomBandLabelChange = (index: number, newLabel: string) => {
    if (!config.customBands) return
    const updated = [...config.customBands]
    updated[index] = { ...updated[index], label: newLabel }
    setC({ customBands: updated })
  }

  const handleCustomBandDelete = (index: number) => {
    if (!config.customBands) return
    const updated = config.customBands.filter((_, idx) => idx !== index)
    setC({ customBands: updated })
  }

  const handleCustomBandAdd = () => {
    const defaultColor = COLOR_PRESETS[0] || '#ffffff'
    const newBand = { color: defaultColor, label: isTh ? 'ช่วงข้อมูลใหม่' : 'New Band' }
    const updated = [...(config.customBands || []), newBand]
    setC({ customBands: updated })
  }

  return (
    <div className="space-y-4 text-xs">
      {/* 0. Color Scale Mode & Per-Map Legend Binding */}
      {mapWidgets.length > 0 && (
        <div className="bg-indigo-950/30 border border-indigo-800/50 rounded-xl p-3 space-y-2.5">
          <div className="text-[10px] font-bold text-indigo-300 uppercase tracking-wider">
            {isTh ? '🎨 โหมดสเกลสี & แหล่งข้อมูล' : '🎨 Scale Mode & Binding'}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setCanvasSettings({ colorScaleMode: 'shared-canvas' })}
              className={`py-1.5 px-2 rounded text-[9.5px] font-bold transition-all cursor-pointer ${
                colorScaleMode === 'shared-canvas'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
              }`}
            >
              {isTh ? 'สเกลกลางร่วมทุกแผนที่' : 'Shared Canvas Scale'}
            </button>
            <button
              type="button"
              onClick={() => setCanvasSettings({ colorScaleMode: 'per-map' })}
              className={`py-1.5 px-2 rounded text-[9.5px] font-bold transition-all cursor-pointer ${
                colorScaleMode === 'per-map'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
              }`}
            >
              {isTh ? 'แยกสเกลต่อแผนที่' : 'Per-Map Scale'}
            </button>
          </div>

          {colorScaleMode === 'shared-canvas' ? (
            <div className="space-y-2">
              <div className="text-[9px] text-slate-300 bg-slate-900/60 border border-slate-800 rounded-lg px-2 py-1.5 leading-relaxed">
                {isBreaksCustomized
                  ? (isTh
                      ? 'กำลังใช้ช่วงสีที่กำหนดเองจาก Sidebar (ทุกแผนที่ใช้ช่วงเดียวกัน)'
                      : 'Using manual breaks from Sidebar (shared across all maps)')
                  : (isTh
                      ? `คำนวณอัตโนมัติรวมจาก ${mapWidgets.length} แผนที่: ${mapWidgets.map((mw, idx) => formatMapScopeLabel(mw.id, idx)).join(', ')}`
                      : `Auto-computed across ${mapWidgets.length} map(s): ${mapWidgets.map((mw, idx) => formatMapScopeLabel(mw.id, idx)).join(', ')}`)}
              </div>
              {isBreaksCustomized && (
                <button
                  type="button"
                  onClick={recalculateBreaksFromExportMaps}
                  disabled={periods.length === 0}
                  className="w-full py-1.5 px-2 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 disabled:opacity-40 border border-indigo-500/60 text-indigo-200 text-[10px] font-bold cursor-pointer transition-colors"
                >
                  {isTh ? `ปลดล็อกเป็น Auto รวม ${mapWidgets.length} แผนที่` : `Reset to Auto Union Scale (${mapWidgets.length} Maps)`}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="space-y-1">
                <label className="text-[10px] font-semibold text-slate-400 block">
                  {isTh ? 'ผูก Legend กล่องนี้กับแผนที่' : 'Link This Legend to Map'}
                </label>
                <select
                  value={legendInfo.linkedMapId ?? mapWidgets[0]?.id ?? ''}
                  onChange={e => {
                    const nextId = e.target.value || null
                    const idx = mapWidgets.findIndex(w => w.id === nextId)
                    const mCfg = nextId ? (widgetConfigs[nextId] as MapWidgetConfig | undefined) : undefined
                    const mScope = mCfg?.customScope ?? scope
                    const items = getActiveScopeItems(mScope)
                    const autoTitle =
                      items.length === 1
                        ? formatScopeItemLabel(items[0], language)
                        : idx >= 0
                          ? (isTh ? `คำอธิบายสี #${idx + 1}` : `Legend #${idx + 1}`)
                          : undefined
                    setC({
                      dataSourceMode: 'linked-map',
                      linkedMapId: nextId,
                      ...(autoTitle ? { customTitle: autoTitle } : {}),
                    })
                  }}
                  className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] cursor-pointer focus:outline-none"
                >
                  {mapWidgets.map((mw, idx) => (
                    <option key={mw.id} value={mw.id}>
                      {formatMapScopeLabel(mw.id, idx)}
                    </option>
                  ))}
                </select>
              </div>
              {mapWidgets.length > 1 && (
                <button
                  type="button"
                  onClick={generatePerMapLegends}
                  disabled={periods.length === 0}
                  className="w-full py-1.5 px-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 disabled:opacity-40 border border-emerald-500/50 text-emerald-200 text-[10px] font-bold cursor-pointer transition-colors"
                >
                  {isTh
                    ? `✨ สร้าง Legend แยกครบทุกแผนที่ (${Math.min(mapWidgets.length, MAX_EXPORT_LEGENDS)} กล่อง)`
                    : `✨ Generate ${Math.min(mapWidgets.length, MAX_EXPORT_LEGENDS)} Per-Map Legends`}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 1. รูปแบบ Legend */}
      <CollapsibleSection title={isTh ? '1️⃣ รูปแบบ Legend' : '1️⃣ Legend Layout'} defaultOpen={true}>
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ทิศทาง' : 'Orientation'}</label>
          <div className="flex gap-1.5">
            {([
              { id: 'vertical', label: isTh ? '↕ แนวตั้ง' : '↕ Vertical' },
              { id: 'horizontal', label: isTh ? '↔ แนวนอน' : '↔ Horizontal' }
            ] as const).map(opt => (
              <button key={opt.id} onClick={() => setC({ orientation: opt.id })}
                className={`flex-1 py-1.5 rounded text-[10px] font-bold transition-all cursor-pointer ${(config.orientation ?? 'vertical') === opt.id ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'}`}>
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สัญลักษณ์สี' : 'Swatch Style'}</label>
          <div className="flex gap-1.5">
            {([
              { id: 'square', label: isTh ? '■ สี่เหลี่ยม' : '■ Square' },
              { id: 'circle', label: isTh ? '● วงกลม' : '● Circle' },
              { id: 'line', label: isTh ? '─ เส้น' : '─ Line' },
            ] as const).map(opt => (
              <button key={opt.id} onClick={() => setC({ swatch: opt.id })}
                className={`flex-1 py-1.5 rounded text-[10px] font-bold transition-all cursor-pointer ${(config.swatch ?? 'square') === opt.id ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'}`}>
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </CollapsibleSection>

      {/* 2. ชื่อ Legend */}
      <CollapsibleSection title={isTh ? '2️⃣ ชื่อ Legend และการปรับแต่ง' : '2️⃣ Legend Title'} defaultOpen={false}>
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'หัวข้อ (Title)' : 'Title'}</label>
          <input type="text" value={config.customTitle ?? (isTh ? 'คำอธิบายสัญลักษณ์' : 'Legend')}
            onChange={e => setC({ customTitle: e.target.value })}
            placeholder={isTh ? 'พิมพ์ชื่ออธิบายสัญลักษณ์...' : 'Enter legend title...'}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] focus:outline-none focus:border-blue-500" />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ขนาดตัวอักษร:' : 'Font Size:'} {config.titleFontSize ?? 11}px</label>
          <input type="range" min={9} max={24} value={config.titleFontSize ?? 11}
            onChange={e => setC({ titleFontSize: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        <div className="space-y-1.5">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีตัวอักษร' : 'Font Color'}</label>
          <Swatch value={config.titleColor ?? '#f1f5f9'} onChange={v => setC({ titleColor: v })} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความหนา' : 'Font Weight'}</label>
          <div className="flex gap-1.5">
            {(['normal', 'bold'] as const).map(w => {
              const currentWeight = config.titleFontWeight || 'bold'
              return (
                <button key={w} onClick={() => setC({ titleFontWeight: w })}
                  className={`flex-1 py-1 rounded text-[10px] transition-all cursor-pointer ${currentWeight === w ? 'bg-blue-600 text-white font-bold' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'}`}
                  style={{ fontWeight: w }}>
                  {w === 'normal' ? (isTh ? 'ปกติ' : 'Normal') : (isTh ? 'หนา' : 'Bold')}
                </button>
              )
            })}
          </div>
        </div>
      </CollapsibleSection>

      {/* 3. รายละเอียดข้อมูลแต่ละ Legend */}
      <CollapsibleSection title={isTh ? '3️⃣ รายละเอียดข้อมูล' : '3️⃣ Legend Items'} defaultOpen={false}>
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ขนาดตัวอักษร:' : 'Font Size:'} {config.labelFontSize ?? 10}px</label>
          <input type="range" min={7} max={16} value={config.labelFontSize ?? 10}
            onChange={e => setC({ labelFontSize: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        <div className="space-y-1.5">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีตัวอักษร' : 'Text Color'}</label>
          <Swatch value={config.labelColor ?? '#cbd5e1'} onChange={v => setC({ labelColor: v })} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        </div>

        <hr className="border-slate-800" />
        {(hasCustomLabelOverrides || config.customBands) && (
          <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-amber-950/30 border border-amber-700/40 text-amber-200 text-[9px]">
            <span>{isTh ? 'มีข้อความ/ช่วงสีที่แก้เอง (ไม่อัปเดตตัวเลขอัตโนมัติ)' : 'Custom labels/bands active'}</span>
            <button
              type="button"
              onClick={() => setC({ customLabels: undefined, customBands: undefined })}
              className="shrink-0 font-bold text-amber-300 hover:underline cursor-pointer"
            >
              {isTh ? 'ล้าง' : 'Reset'}
            </button>
          </div>
        )}

        {config.customBands ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'แก้ไขช่วงสัญลักษณ์และสีเอง' : 'Custom Bands'}</label>
              <button
                onClick={handleRevert}
                className="px-2 py-1 bg-slate-900 border border-slate-800 hover:bg-slate-800 text-blue-400 rounded text-[9px] font-bold transition-all cursor-pointer flex items-center gap-1 active:scale-95"
                title={isTh ? 'ยกเลิกการปรับแต่งเองและกลับไปซิงก์ข้อมูลอัตโนมัติ' : 'Revert to auto-synced map legend'}
              >
                {isTh ? '🔄 ซิงก์ค่ากับแผนที่' : '🔄 Sync with Map'}
              </button>
            </div>

            <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
              {config.customBands.map((b, i) => (
                <div key={i} className="flex items-center gap-2 bg-slate-900/30 p-1.5 rounded border border-slate-800/40">
                  <span className="text-[9px] text-slate-500 w-3">{i + 1}.</span>
                  <input
                    type="color"
                    value={safeHex(b.color)}
                    onChange={e => handleCustomBandColorChange(i, e.target.value)}
                    className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent shrink-0"
                    title={isTh ? 'เลือกสี' : 'Pick color'}
                  />
                  <input 
                    type="text" 
                    value={b.label}
                    onChange={e => handleCustomBandLabelChange(i, e.target.value)}
                    placeholder={isTh ? 'พิมพ์ชื่อช่วง...' : 'Enter band label...'}
                    className="flex-1 bg-slate-950 border border-slate-800/80 text-slate-200 rounded px-2 py-1 text-[10px] focus:outline-none focus:border-blue-500" 
                  />
                  <button
                    onClick={() => handleCustomBandDelete(i)}
                    className="p-1 hover:bg-red-600/20 text-slate-500 hover:text-red-500 rounded transition-colors cursor-pointer"
                    title={isTh ? 'ลบช่วงสีนี้' : 'Delete band'}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <button
              onClick={handleCustomBandAdd}
              className="w-full py-1.5 bg-slate-900 border border-slate-800 hover:bg-slate-800 hover:border-slate-700 text-slate-300 rounded text-[10px] font-semibold transition-all cursor-pointer text-center block active:scale-95"
            >
              {isTh ? '➕ เพิ่มช่วงสีสัญลักษณ์' : '➕ Add Color Band'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-semibold text-slate-400">
                {defaultBands.length === 0 && colorMode === 'custom' && (geoMode !== 'coordinate' || (pointStyle !== 'heatmap' && Boolean(dataKeys.color)))
                  ? (isTh ? 'สีกำหนดเองตามคอลัมน์สี' : 'Custom column colors')
                  : (isTh ? 'ช่วงข้อมูลอัตโนมัติจากสถิติ' : 'Auto Statistical Ranges')}
              </label>
              <button
                onClick={handleCustomize}
                className="px-2 py-1 bg-blue-600/90 hover:bg-blue-500 text-white rounded text-[9px] font-bold transition-all cursor-pointer active:scale-95 shadow-sm"
              >
                {isTh ? '✏️ กำหนดช่วงและสีเอง' : '✏️ Customize Bands'}
              </button>
            </div>

            {defaultBands.length === 0 && colorMode === 'custom' && (geoMode !== 'coordinate' || (pointStyle !== 'heatmap' && Boolean(dataKeys.color))) ? (
              <p className="text-[9px] text-slate-500 italic bg-slate-900/25 p-2 rounded border border-slate-800/40">
                {isTh
                  ? 'ขณะนี้แผนที่แสดงสีกำหนดเองจากคอลัมน์ของตารางข้อมูล หากต้องการจัดทำคำอธิบายสีเองสำหรับออกรายงาน ให้กดปุ่มด้านบนได้เลยครับ'
                  : 'The map currently uses colors from your dataset column. Click Customize Bands above to build a custom report legend.'}
              </p>
            ) : (
              <div className="space-y-2">
                <label className="text-[9px] text-slate-500 block">{isTh ? 'แก้ไขเฉพาะคำอธิบายช่วง (เว้นว่างเพื่อใช้ค่าสถิติอัตโนมัติ):' : 'Override band labels (leave blank for auto):'}</label>
                {defaultLabels.map((lbl, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-[9px] text-slate-500 w-4">{i + 1}.</span>
                    <input 
                      type="text" 
                      value={config.customLabels?.[i] || ''}
                      onChange={e => handleCustomLabelChange(i, e.target.value)}
                      placeholder={lbl}
                      className="flex-1 bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1 text-[10px] focus:outline-none focus:border-blue-500" 
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CollapsibleSection>

      {/* 4. พื้นหลังและขอบ */}
      <CollapsibleSection title={isTh ? '4️⃣ ตั้งค่าพื้นหลังและเส้นขอบ' : '4️⃣ Background & Border'} defaultOpen={false}>
        <div className="space-y-1.5">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีพื้นหลัง' : 'Background Color'}</label>
          <Swatch value={config.bgColor ?? '#0f172a'} onChange={v => setC({ bgColor: v })} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความโปร่งใสพื้นหลัง:' : 'Background Opacity:'} {Math.round((config.bgOpacity ?? 0.85) * 100)}%</label>
          <input type="range" min={0} max={100} value={Math.round((config.bgOpacity ?? 0.85) * 100)}
            onChange={e => setC({ bgOpacity: Number(e.target.value) / 100 })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        <hr className="border-slate-800" />

        <div className="space-y-1.5">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีเส้นขอบ' : 'Border Color'}</label>
          <Swatch value={config.borderColor ?? '#334155'} onChange={v => setC({ borderColor: v })} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความหนาเส้นขอบ:' : 'Border Width:'} {config.borderWidth ?? 1}px</label>
          <input type="range" min={0} max={10} value={config.borderWidth ?? 1}
            onChange={e => setC({ borderWidth: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความโค้งมุม:' : 'Border Radius:'} {config.borderRadius ?? 12}px</label>
          <input type="range" min={0} max={32} value={config.borderRadius ?? 12}
            onChange={e => setC({ borderRadius: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>
      </CollapsibleSection>
    </div>
  )
}

