import React, { useState, useEffect, useRef, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../store/useAppStore'
import type { MapWidgetConfig } from '../../store/useAppStore'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { ensureGeoLevelLoaded, fitLeafletMapToScope, updateBaseMapVisibility } from '../../map/mapController'
import { getExportMap } from '../../map/exportMapRegistry'
import { getEffectiveLabelLevels, type LabelLevel } from '../../utils/labelHelpers'
import { AREA_COMPARE_PALETTE, getActiveScopeItems, scopeItemToScope } from '../../utils/scopeHelpers'
import { AreaPickerPopover } from '../comparison/AreaPickerPopover'
import { useTranslation } from '../../hooks/useTranslation'

interface Props { widgetId: string }

const COLOR_PRESETS = ['#ffffff', '#ffeb3b', '#f97316', '#22c55e', '#06b6d4', '#a855f7', '#f43f5e']
const STYLE_COLOR_PRESETS = ['#ffffff', '#f1f5f9', '#94a3b8', '#0f172a', '#ffeb3b', '#f97316', '#22c55e', '#06b6d4', '#a855f7', '#f43f5e']

const safeHex = (val: string, fallback = '#000000') => {
  const s = (val || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return fallback
}

const Swatch: React.FC<{ value: string; onChange: (v: string) => void; presets?: string[]; title?: string }> = ({ value, onChange, presets = STYLE_COLOR_PRESETS, title = 'Custom color' }) => (
  <div className="flex gap-1.5 flex-wrap items-center">
    {presets.map(c => (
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
        className="w-full flex items-center justify-between p-3 bg-slate-900/50 hover:bg-slate-800/50 transition-colors cursor-pointer text-left"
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

export const MapInspector: React.FC<Props> = ({ widgetId }) => {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const {
    widgetConfig, setWidgetConfig,
    mapLabelSource, setMapLabelSource,
    mapLabelColumn, setMapLabelColumn,
    mapLabelLimit, setMapLabelLimit,
    mapLabelThreshold, setMapLabelThreshold,
    mapLabelTopPerArea, setMapLabelTopPerArea,
    mapLabelAvoidOverlap, setMapLabelAvoidOverlap,
    mapLabelNameLevel,
    mapLabelLevels, setMapLabelLevels, toggleMapLabelLevel,
    adminLevel,
    geoMode,
    scope,
    canvasWidgets,
    firstRawRow,
    globalLabelStyle, updateGlobalLabelStyle,
    showLocationPrefix, setShowLocationPrefix,
    showBaseMap, setShowBaseMap,
    canvasSettings, setCanvasSettings,
    applyMapSettingsToAll,
    notify,
  } = useAppStore(useShallow(s => ({
    widgetConfig: s.widgetConfigs[widgetId] as MapWidgetConfig | undefined,
    setWidgetConfig: s.setWidgetConfig,
    mapLabelSource: s.mapLabelSource,
    setMapLabelSource: s.setMapLabelSource,
    mapLabelColumn: s.mapLabelColumn,
    setMapLabelColumn: s.setMapLabelColumn,
    mapLabelLimit: s.mapLabelLimit,
    setMapLabelLimit: s.setMapLabelLimit,
    mapLabelThreshold: s.mapLabelThreshold,
    setMapLabelThreshold: s.setMapLabelThreshold,
    mapLabelTopPerArea: s.mapLabelTopPerArea,
    setMapLabelTopPerArea: s.setMapLabelTopPerArea,
    mapLabelAvoidOverlap: s.mapLabelAvoidOverlap,
    setMapLabelAvoidOverlap: s.setMapLabelAvoidOverlap,
    mapLabelNameLevel: s.mapLabelNameLevel,
    mapLabelLevels: s.mapLabelLevels,
    setMapLabelLevels: s.setMapLabelLevels,
    toggleMapLabelLevel: s.toggleMapLabelLevel,
    adminLevel: s.adminLevel,
    geoMode: s.geoMode,
    scope: s.scope,
    canvasWidgets: s.canvasWidgets,
    firstRawRow: s.rawRows[0],
    globalLabelStyle: s.globalLabelStyle,
    updateGlobalLabelStyle: s.updateGlobalLabelStyle,
    showLocationPrefix: s.showLocationPrefix,
    setShowLocationPrefix: s.setShowLocationPrefix,
    showBaseMap: s.showBaseMap,
    setShowBaseMap: s.setShowBaseMap,
    canvasSettings: s.canvasSettings,
    setCanvasSettings: s.setCanvasSettings,
    applyMapSettingsToAll: s.applyMapSettingsToAll,
    notify: s.notify,
  })))

  const availableColumns = useMemo(() => (firstRawRow ? Object.keys(firstRawRow) : []), [firstRawRow])
  const mountedRef = useRef(true)
  const autoFitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (autoFitTimerRef.current) {
        clearTimeout(autoFitTimerRef.current)
        autoFitTimerRef.current = null
      }
    }
  }, [widgetId])

  const effectiveLabelLevels = getEffectiveLabelLevels(mapLabelLevels, mapLabelNameLevel, adminLevel)
  const isTransparentBg = Boolean(canvasSettings.transparentBg)

  const handleToggleLabelLevel = (lvl: LabelLevel) => {
    const willAdd = !effectiveLabelLevels.includes(lvl)
    if (willAdd) {
      if (lvl === 'district') void ensureGeoLevelLoaded('district')
      if (lvl === 'subdistrict') void ensureGeoLevelLoaded('subdistrict')
    }
    toggleMapLabelLevel(lvl)
  }

  const config = widgetConfig ?? ({} as MapWidgetConfig)
  const setC = (patch: Partial<MapWidgetConfig>) => setWidgetConfig(widgetId, patch as any)
  const effectiveScope = config.customScope ?? scope
  const activeScopeItems = getActiveScopeItems(effectiveScope)
  const mapWidgets = canvasWidgets.filter(w => w.type === 'map')
  const mapIndex = Math.max(
    0,
    mapWidgets.findIndex(w => w.id === widgetId)
  )
  const effectiveShowBaseMap = !isTransparentBg && (config.showBaseMap ?? showBaseMap)
  const pickerItem = activeScopeItems[0] ?? {
    id: 'all',
    region: effectiveScope.region || 'all',
    province: effectiveScope.province || 'all',
    district: effectiveScope.district || 'all',
    subdistrict: effectiveScope.subdistrict || 'all',
    color: AREA_COMPARE_PALETTE[mapIndex % AREA_COMPARE_PALETTE.length],
  }

  const handleAutoFit = (overrideTargetScope?: typeof effectiveScope) => {
    const targetMap = getExportMap(widgetId)
    if (!targetMap) return
    if (autoFitTimerRef.current) {
      clearTimeout(autoFitTimerRef.current)
      autoFitTimerRef.current = null
    }
    targetMap.invalidateSize({ animate: false })
    const targetScope = overrideTargetScope ?? effectiveScope
    autoFitTimerRef.current = setTimeout(() => {
      autoFitTimerRef.current = null
      if (!mountedRef.current || getExportMap(widgetId) !== targetMap) return
      fitLeafletMapToScope(
        targetMap,
        targetScope,
        { padding: [20, 20], duration: 0.6 },
        () => !mountedRef.current || getExportMap(widgetId) !== targetMap
      )
    }, 100)
  }

  const scopeBadgeBox = isTh ? `เฉพาะกล่อง #${mapIndex + 1}` : `Map #${mapIndex + 1} Only`
  const scopeBadgeAll = isTh ? 'ทุกแผนที่' : 'All Maps'

  return (
    <div className="space-y-4 text-xs">
      {/* ── Map Layout & Interaction Controls ── */}
      <CollapsibleSection title={isTh ? `⚙️ การจัดวางและพื้นหลัง (${scopeBadgeBox})` : `⚙️ Layout & Base Map (${scopeBadgeBox})`} defaultOpen={true}>
        {/* Lock Map Interaction */}
        <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
          <div className="space-y-0.5 pr-2">
            <span className="text-[10px] font-semibold text-slate-400 block">{isTh ? '🔒 ล็อกโหมดเลื่อน/ซูมแผนที่' : '🔒 Lock Map Pan/Zoom'}</span>
            <span className="text-[8px] text-slate-500 block">
              {config.isLocked ?? true
                ? (isTh ? 'ล็อกอยู่: ซูม/เลื่อนแผนที่ด้านในได้ปกติ' : 'Locked: pan/zoom inside map normally')
                : (isTh ? 'ปลดล็อก: คลิกพื้นที่แผนที่เพื่อลาก/ย่อขยายวัตถุ' : 'Unlocked: drag/resize map widget box')}
            </span>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" checked={config.isLocked ?? true}
              onChange={e => setC({ isLocked: e.target.checked })} className="sr-only peer" />
            <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
          </label>
        </div>

        {/* Lock Aspect Ratio */}
        <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
          <div className="space-y-0.5 pr-2">
            <span className="text-[10px] font-semibold text-slate-400 block">{isTh ? '📐 ล็อกอัตราส่วน กว้าง-ยาว' : '📐 Lock Aspect Ratio'}</span>
            <span className="text-[8px] text-slate-500 block">{isTh ? 'รักษาสัดส่วนกรอบแผนที่ไม่ให้เบี้ยวขณะปรับขนาด' : 'Keep map container ratio while resizing'}</span>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" checked={config.lockAspectRatio ?? false}
              onChange={e => setC({ lockAspectRatio: e.target.checked })} className="sr-only peer" />
            <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
          </label>
        </div>

        {/* Base Map Visibility (Per-Map Widget + Apply to All) */}
        <div className="space-y-1.5 pb-2 border-b border-slate-800/60">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5 pr-2">
              <span className="text-[10px] font-semibold text-slate-400 block">{isTh ? '🗺️ แสดงแผนที่พื้นหลัง (Base Map)' : '🗺️ Show Base Map'}</span>
              <span className="text-[8px] text-slate-500 block">{isTh ? 'เปิด/ปิดแผนที่พื้นหลังเฉพาะกล่องนี้ หรือใช้กับทุกกล่อง' : 'Toggle base tile map for this box or all boxes'}</span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={effectiveShowBaseMap}
                onChange={e => {
                  const next = e.target.checked
                  setC({ showBaseMap: next })
                  if (mapWidgets.length <= 1) {
                    setShowBaseMap(next)
                    updateBaseMapVisibility(next)
                  } else if (mapIndex === 0) {
                    updateBaseMapVisibility(next)
                  }
                  if (next && isTransparentBg) {
                    setCanvasSettings({ transparentBg: false })
                  }
                }}
                className="sr-only peer"
              />
              <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
            </label>
          </div>
          {mapWidgets.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const targetShowBaseMap = isTransparentBg ? (config.showBaseMap ?? showBaseMap) : effectiveShowBaseMap
                applyMapSettingsToAll({
                  showBaseMap: targetShowBaseMap,
                  showLabelCallouts: config.showLabelCallouts ?? true,
                  borderRadius: config.borderRadius ?? 12,
                  borderWidth: config.borderWidth ?? 0,
                  borderColor: config.borderColor ?? '#334155',
                  boxShadow: config.boxShadow ?? 'none',
                })
                if (!isTransparentBg) {
                  updateBaseMapVisibility(targetShowBaseMap)
                }
                notify('success', isTh ? `นำสไตล์กล่อง #${mapIndex + 1} ไปใช้กับแผนที่ทั้ง ${mapWidgets.length} กล่องแล้ว` : `Applied Map #${mapIndex + 1} style & base map to all ${mapWidgets.length} maps`)
              }}
              className="w-full py-1.5 rounded bg-indigo-950/50 hover:bg-indigo-900/60 border border-indigo-700/50 text-indigo-300 text-[9.5px] font-semibold cursor-pointer transition-colors"
            >
              {isTh ? 'ใช้สไตล์กล่องนี้ (พื้นหลัง + Callout + กรอบ) กับทุกแผนที่' : 'Apply Style & Base Map to All Maps'}
            </button>
          )}
        </div>

        {/* Transparent Canvas Background */}
        <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
          <div className="space-y-0.5 pr-2">
            <span className="text-[10px] font-semibold text-slate-400 block">{isTh ? '🪟 โหมดพื้นหลังโปร่งใส' : '🪟 Transparent Background'}</span>
            <span className="text-[8px] text-slate-500 block">{isTh ? 'ซ่อนพื้นหลังกระดาน/แผนที่เพื่อส่งออก PNG/WebM โปร่งใส' : 'Transparent canvas preview for PNG & WebM alpha export'}</span>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={isTransparentBg}
              onChange={e => {
                const next = e.target.checked
                setCanvasSettings({ transparentBg: next })
                const primaryCfg = mapWidgets[0]
                  ? (useAppStore.getState().widgetConfigs[mapWidgets[0].id] as MapWidgetConfig | undefined)
                  : undefined
                updateBaseMapVisibility(!next && (primaryCfg?.showBaseMap ?? showBaseMap))
              }}
              className="sr-only peer"
            />
            <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-teal-500 peer-checked:after:bg-white" />
          </label>
        </div>

        {/* Per-Map Area Scope + Auto Fit Viewport */}
        <div className="space-y-2 pt-1">
          <div className="space-y-1">
            <label className="text-[10px] font-semibold text-slate-400 block">
              {isTh ? '📍 พื้นที่ของกล่องแผนที่นี้' : '📍 Map Widget Area Scope'}
            </label>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  setC({ customScope: null })
                  handleAutoFit(scope)
                }}
                className={`px-2 py-1 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                  !config.customScope
                    ? 'bg-blue-600/25 border-blue-500 text-blue-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {isTh ? 'ตามขอบเขตหลัก' : 'Global Scope'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!config.customScope) {
                    setC({ customScope: scopeItemToScope(pickerItem) })
                  }
                }}
                className={`px-2 py-1 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                  config.customScope
                    ? 'bg-blue-600/25 border-blue-500 text-blue-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {isTh ? 'กำหนดเฉพาะกล่อง' : 'Custom Area'}
              </button>
            </div>
          </div>

          {config.customScope && (
            <div className="pt-0.5">
              <AreaPickerPopover
                value={pickerItem}
                language={language}
                screenIndex={mapIndex}
                onChange={(nextItem) => {
                  const nextScope = scopeItemToScope(nextItem)
                  setC({ customScope: nextScope })
                  handleAutoFit(nextScope)
                }}
                onFit={() => handleAutoFit()}
              />
            </div>
          )}

          <label className="text-[10px] font-semibold text-slate-400 block pt-1">{isTh ? '🎯 ซูมกึ่งกลางพื้นที่วิเคราะห์' : '🎯 Center Map on Scope'}</label>
          <button
            onClick={() => handleAutoFit()}
            className="w-full py-2 bg-blue-950/40 hover:bg-blue-900/60 border border-blue-800/50 hover:border-blue-600/70 rounded-lg text-blue-400 hover:text-blue-300 text-[10px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-[0.98]"
            title={isTh ? 'ซูมและจัดกึ่งกลางแผนที่ให้พอดีกับ Scope พื้นที่ของกล่องนี้' : 'Fit and center this map to its active scope'}
          >
            {isTh ? 'จัดแผนที่ให้พอดีขอบเขตวิเคราะห์' : 'Fit Map to Analysis Scope'}
          </button>
        </div>
      </CollapsibleSection>

      {/* ── Label Settings (shared across all maps) ── */}
      <CollapsibleSection title={isTh ? `🏷️ ป้ายกำกับบนแผนที่ (${scopeBadgeAll})` : `🏷️ Map Labels (${scopeBadgeAll})`} defaultOpen={false}>
        {/* Label Source */}
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'แสดงป้าย' : 'Label Content'}</label>
          <select value={mapLabelSource} onChange={e => setMapLabelSource(e.target.value as any)}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1 text-[10px] cursor-pointer focus:outline-none">
            <option value="none">{isTh ? 'ไม่แสดง' : 'None'}</option>
            <option value="name">{isTh ? 'ชื่อพื้นที่' : 'Area Name'}</option>
            <option value="value">{isTh ? 'ค่าสถิติ' : 'Value'}</option>
            <option value="name-value">{isTh ? 'ชื่อ + ค่าสถิติ' : 'Name + Value'}</option>
            {availableColumns.length > 0 && (
              <option value="custom-column">{isTh ? 'คอลัมน์จากไฟล์ (Custom)' : 'Custom Column'}</option>
            )}
          </select>
        </div>

        {mapLabelSource === 'custom-column' && availableColumns.length > 0 && (
          <div className="space-y-1">
            <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'เลือกคอลัมน์ป้ายกำกับ' : 'Label Column'}</label>
            <select
              value={mapLabelColumn}
              onChange={e => setMapLabelColumn(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1 text-[10px] cursor-pointer focus:outline-none"
            >
              <option value="">{isTh ? '-- เลือกคอลัมน์ --' : '-- Select column --'}</option>
              {availableColumns.map(col => (
                <option key={col} value={col}>{col}</option>
              ))}
            </select>
          </div>
        )}

        {/* Label font size */}
        {mapLabelSource !== 'none' && (
          <>
            {/* Multi-Level Name Selector (Admin mode only) */}
            {geoMode !== 'coordinate' && (
              <div className="space-y-1.5 pb-1">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-semibold text-slate-400">
                    {isTh ? 'ระดับชื่อพื้นที่ (เลือกได้หลายระดับ)' : 'Label Levels (Multi-select)'}
                  </label>
                  {mapLabelLevels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMapLabelLevels([])}
                      className="text-[9px] text-blue-400 hover:underline cursor-pointer"
                    >
                      {isTh ? 'รีเซ็ต (1 ระดับ)' : 'Reset (Default)'}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {([
                    { key: 'region', th: 'เขตสุขภาพ', en: 'Health Region' },
                    { key: 'province', th: 'จังหวัด', en: 'Province' },
                    { key: 'district', th: 'อำเภอ / เขต', en: 'District' },
                    { key: 'subdistrict', th: 'ตำบล / แขวง', en: 'Subdistrict' },
                  ] as const).map(opt => {
                    const active = effectiveLabelLevels.includes(opt.key)
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleToggleLabelLevel(opt.key)}
                        className={`px-2 py-1 rounded text-[10px] font-bold border text-left transition-colors cursor-pointer flex items-center justify-between ${
                          active
                            ? 'bg-blue-600/25 border-blue-500 text-blue-300'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <span>{isTh ? opt.th : opt.en}</span>
                        <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-blue-400' : 'bg-slate-700'}`} />
                      </button>
                    )
                  })}
                </div>
                {effectiveLabelLevels.length > 1 && (
                  <p className="text-[8.5px] text-slate-400 leading-snug">
                    {isTh
                      ? 'ระดับบนแสดงชื่อครบทุกพื้นที่ • ระดับล่างแสดงค่าและกรองตามเงื่อนไข'
                      : 'Upper levels show all names • Deepest level applies values & filter'}
                  </p>
                )}
              </div>
            )}
            {/* Label Density Limit */}
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'การจำกัดป้ายกำกับ' : 'Label Filter'}</label>
              <select value={mapLabelLimit} onChange={e => setMapLabelLimit(e.target.value as any)}
                className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1 text-[10px] cursor-pointer focus:outline-none">
                <option value="all">{isTh ? 'แสดงทั้งหมด' : 'Show All'}</option>
                <option value="top-5">{isTh ? 'แสดงเฉพาะ Top 5' : 'Top 5 Only'}</option>
                <option value="top-10">{isTh ? 'แสดงเฉพาะ Top 10' : 'Top 10 Only'}</option>
                <option value="top-20">{isTh ? 'แสดงเฉพาะ Top 20' : 'Top 20 Only'}</option>
                <option value="threshold">{isTh ? 'กำหนดเกณฑ์ขั้นต่ำ' : 'Minimum Threshold'}</option>
              </select>
            </div>

            {(mapLabelLimit === 'top-5' || mapLabelLimit === 'top-10' || mapLabelLimit === 'top-20') && activeScopeItems.length > 1 && (
              <div className="space-y-1">
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setMapLabelTopPerArea(true)}
                    className={`px-2 py-1 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                      mapLabelTopPerArea
                        ? 'bg-blue-600/25 border-blue-500 text-blue-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {isTh ? 'แยกต่อพื้นที่' : 'Per Area'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapLabelTopPerArea(false)}
                    className={`px-2 py-1 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                      !mapLabelTopPerArea
                        ? 'bg-blue-600/25 border-blue-500 text-blue-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {isTh ? 'รวมทุกพื้นที่' : 'Combined'}
                  </button>
                </div>
                <p className="text-[8.5px] text-slate-400 leading-snug">
                  {mapLabelTopPerArea
                    ? (isTh ? 'แยกแสดง Top N ของแต่ละพื้นที่ (เฉพาะค่า > 0)' : 'Show Top N separately per selected area (values > 0)')
                    : (isTh ? 'จัดอันดับ Top N รวมทุกพื้นที่ที่เลือก' : 'Rank Top N combined across all selected areas')}
                </p>
              </div>
            )}

            {/* Threshold Input */}
            {mapLabelLimit === 'threshold' && (
              <div className="space-y-1">
                <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'เกณฑ์กรณีขั้นต่ำ (ราย)' : 'Minimum Value Threshold'}</label>
                <input
                  type="number"
                  min={0}
                  value={mapLabelThreshold}
                  onChange={e => {
                    const n = Number(e.target.value)
                    setMapLabelThreshold(Number.isFinite(n) ? Math.max(0, n) : 0)
                  }}
                  className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1 text-[10px] focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ขนาดตัวอักษร:' : 'Font Size:'} {globalLabelStyle.fontSize}px</label>
              <input type="range" min={7} max={18} value={globalLabelStyle.fontSize}
                onChange={e => updateGlobalLabelStyle({ fontSize: Number(e.target.value) })}
                className="w-full accent-blue-500 cursor-pointer" />
            </div>

            {/* Label color */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีตัวอักษร' : 'Text Color'}</label>
              <Swatch value={globalLabelStyle.color} onChange={v => updateGlobalLabelStyle({ color: v })} presets={COLOR_PRESETS} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
            </div>

            {/* Text Outline Thickness */}
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความหนาเส้นขอบอักษร:' : 'Text Outline Width:'} {globalLabelStyle.textStrokeWidth ?? 1.5}px</label>
              <input type="range" min={0} max={4} step={0.5} value={globalLabelStyle.textStrokeWidth ?? 1.5}
                onChange={e => updateGlobalLabelStyle({ textStrokeWidth: Number(e.target.value) })}
                className="w-full accent-blue-500 cursor-pointer" />
            </div>

            {/* Text Outline Color */}
            <div className="space-y-1.5 pb-2 border-b border-slate-800/40">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีเส้นขอบอักษร' : 'Text Outline Color'}</label>
              <Swatch value={globalLabelStyle.textStrokeColor ?? '#000000'} onChange={v => updateGlobalLabelStyle({ textStrokeColor: v })} presets={['#000000', ...COLOR_PRESETS]} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
            </div>

            {/* Show Location Prefix (Admin mode only) */}
            {geoMode !== 'coordinate' && (
              <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
                <div className="space-y-0.5 pr-2">
                  <span className="text-[10px] font-semibold text-slate-400 block">{isTh ? '🏷️ แสดงคำนำหน้าพื้นที่' : '🏷️ Show Location Prefix'}</span>
                  <span className="text-[8px] text-slate-500 block">{isTh ? 'เช่น "จังหวัดลำปาง" / "เมืองลำปาง"' : 'e.g. Thai province/district prefix'}</span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input type="checkbox" checked={showLocationPrefix}
                    onChange={e => setShowLocationPrefix(e.target.checked)} className="sr-only peer" />
                  <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
                </label>
              </div>
            )}

            {/* Auto Avoid Overlap */}
            <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
              <div className="space-y-0.5 pr-2">
                <span className="text-[10px] font-semibold text-slate-400 block">
                  {isTh ? 'หลบป้ายซ้อนทับอัตโนมัติ' : 'Auto Avoid Label Overlap'}
                </span>
                <span className="text-[8px] text-slate-500 block">
                  {isTh
                    ? 'ขยับป้ายที่ทับกันออกจากจุดกึ่งกลางอัตโนมัติ (คงตำแหน่งป้ายที่ลากเอง)'
                    : 'Automatically shift colliding labels while preserving dragged labels'}
                </span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={mapLabelAvoidOverlap}
                  onChange={e => setMapLabelAvoidOverlap(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
              </label>
            </div>

            {/* Show callouts */}
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-slate-400">{isTh ? 'เส้นชี้เป้า (Callout)' : 'Callout Leader Lines'}</span>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" checked={config.showLabelCallouts ?? true}
                  onChange={e => setC({ showLabelCallouts: e.target.checked })} className="sr-only peer" />
                <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
              </label>
            </div>
          </>
        )}
      </CollapsibleSection>

      {/* ── Box Card Styling for Map Widget ── */}
      <CollapsibleSection title={isTh ? `📦 กรอบและรูปเล่มแผนที่ (${scopeBadgeBox})` : `📦 Map Frame & Shadow (${scopeBadgeBox})`} defaultOpen={false}>

        {/* Border Radius */}
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'มุมโค้งกรอบแผนที่:' : 'Border Radius:'} {config.borderRadius ?? 12}px</label>
          <input type="range" min={0} max={36} value={config.borderRadius ?? 12}
            onChange={e => setC({ borderRadius: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        {/* Border Width */}
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความหนาเส้นขอบ:' : 'Border Width:'} {config.borderWidth ?? 0}px</label>
          <input type="range" min={0} max={6} value={config.borderWidth ?? 0}
            onChange={e => setC({ borderWidth: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        {/* Border Color */}
        {(config.borderWidth ?? 0) > 0 && (
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีเส้นขอบ' : 'Border Color'}</label>
            <Swatch value={config.borderColor ?? '#334155'} onChange={v => setC({ borderColor: v })} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
          </div>
        )}

        {/* Box Shadow */}
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'มิติและเงา (Shadow)' : 'Drop Shadow'}</label>
          <select value={config.boxShadow ?? 'none'} onChange={e => setC({ boxShadow: e.target.value as any })}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] cursor-pointer focus:outline-none">
            <option value="none">{isTh ? 'ไม่มี (None)' : 'None'}</option>
            <option value="sm">{isTh ? 'บางเบา (Small)' : 'Small'}</option>
            <option value="md">{isTh ? 'ปานกลาง (Medium)' : 'Medium'}</option>
            <option value="lg">{isTh ? 'เด่นชัด (Large)' : 'Large'}</option>
            <option value="xl">{isTh ? 'เด่นชัดพิเศษ (Extra Large)' : 'Extra Large'}</option>
          </select>
        </div>
      </CollapsibleSection>
    </div>
  )
}
