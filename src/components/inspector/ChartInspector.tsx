import React, { useState, useMemo } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore, type ChartWidgetConfig, type MapWidgetConfig } from '../../store/useAppStore'
import { getDateModeLabel } from '../../utils/dateGrouping'
import {
  formatScopeItemLabel,
  resolveChartAreas,
} from '../../utils/scopeHelpers'
import { useTranslation } from '../../hooks/useTranslation'

interface Props { widgetId: string }

const COLOR_PRESETS = ['#3b82f6', '#f59e0b', '#ef4444', '#22c55e', '#a855f7', '#06b6d4', '#f97316', '#ffffff']

const safeHex = (val: string, fallback = '#000000') => {
  const s = (val || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return fallback
}

const Swatch: React.FC<{ value: string; onChange: (v: string) => void; label: string; title?: string }> = ({ value, onChange, label, title = 'Custom color' }) => (
  <div className="space-y-1">
    <label className="text-[10px] font-semibold text-slate-400">{label}</label>
    <div className="flex gap-1.5 flex-wrap items-center">
      {COLOR_PRESETS.map(c => (
        <button key={c} onClick={() => onChange(c)}
          style={{ backgroundColor: c }}
          className={`w-5 h-5 rounded cursor-pointer border-2 transition-all ${value === c ? 'border-blue-400 scale-110' : 'border-transparent hover:scale-105'}`} />
      ))}
      <input type="color" value={safeHex(value)} onChange={e => onChange(e.target.value)}
        className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent" title={title} />
    </div>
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

export const ChartInspector: React.FC<Props> = ({ widgetId }) => {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const {
    widgetConfigs,
    setWidgetConfig,
    groupingMode,
    hasData,
    isCumulative,
    epiCurveMode,
    canvasWidgets,
    scope,
    epiCompareMode,
  } = useAppStore(useShallow(s => ({
    widgetConfigs: s.widgetConfigs,
    setWidgetConfig: s.setWidgetConfig,
    groupingMode: s.groupingMode,
    hasData: s.rawRows.length > 0,
    isCumulative: s.isCumulative,
    epiCurveMode: s.epiCurveMode,
    canvasWidgets: s.canvasWidgets,
    scope: s.scope,
    epiCompareMode: s.epiCompareMode,
  })))
  const config = (widgetConfigs[widgetId] ?? {}) as ChartWidgetConfig
  const setC = (patch: Partial<ChartWidgetConfig>) => setWidgetConfig(widgetId, patch as any)
  const effectiveCumulativeMode = config.cumulativeMode ?? epiCurveMode

  const mapWidgets = canvasWidgets.filter(w => w.type === 'map')
  const chartWidgets = canvasWidgets.filter(w => w.type === 'chart')
  const chartIdx = Math.max(0, chartWidgets.findIndex(w => w.id === widgetId))
  const dataSourceMode = config.dataSourceMode === 'linked-map' ? 'linked-map' : 'auto-canvas'
  const validLinkedMapId =
    config.linkedMapId && mapWidgets.some(m => m.id === config.linkedMapId)
      ? config.linkedMapId
      : (mapWidgets[0]?.id ?? '')

  const { areas: resolvedAreas, autoMulti } = useMemo(
    () =>
      resolveChartAreas({
        dataSourceMode,
        linkedMapId: config.linkedMapId,
        customAreas: config.customAreas,
        globalScope: scope,
        canvasWidgets,
        widgetConfigs,
        isExportPreview: true,
      }),
    [dataSourceMode, config.linkedMapId, config.customAreas, scope, canvasWidgets, widgetConfigs]
  )

  const effectiveCompare =
    config.compareMode === 'combined'
      ? false
      : config.compareMode === 'compare'
        ? resolvedAreas.length > 1
        : resolvedAreas.length > 1 && (epiCompareMode === 'compare' || autoMulti)

  const formatMapOptionLabel = (mapWId: string, idx: number) => {
    const cfg = widgetConfigs[mapWId] as MapWidgetConfig | undefined
    const mScope = cfg?.customScope ?? scope
    const first = mScope.areas?.[0] ?? {
      region: mScope.region,
      province: mScope.province,
      district: mScope.district,
      subdistrict: mScope.subdistrict || 'all',
    }
    const label = formatScopeItemLabel(first, language)
    const extraCount = (mScope.areas?.length ?? 0) > 1 ? ` +${mScope.areas!.length - 1}` : ''
    return isTh ? `แผนที่ #${idx + 1}: ${label}${extraCount}` : `Map #${idx + 1}: ${label}${extraCount}`
  }

  return (
    <div className="space-y-4 text-xs">
      {/* 0. Data Source & Multi-Series Controls */}
      <CollapsibleSection
        title={isTh ? `🔗 แหล่งข้อมูลและเส้นกราฟ (#${chartIdx + 1})` : `🔗 Data Source & Series (#${chartIdx + 1})`}
        defaultOpen={true}
      >
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">
            {isTh ? 'แหล่งพื้นที่ของกราฟนี้' : 'Chart Area Source'}
          </label>
          <select
            value={dataSourceMode}
            onChange={e => {
              const mode = e.target.value as NonNullable<ChartWidgetConfig['dataSourceMode']>
              const patch: Partial<ChartWidgetConfig> = { dataSourceMode: mode }
              if (
                mode === 'linked-map' &&
                mapWidgets.length > 0 &&
                (!config.linkedMapId || !mapWidgets.some(m => m.id === config.linkedMapId))
              ) {
                patch.linkedMapId = mapWidgets[Math.min(chartIdx, mapWidgets.length - 1)]?.id ?? mapWidgets[0].id
              }
              setC(patch)
            }}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] cursor-pointer focus:outline-none"
          >
            <option value="auto-canvas">{isTh ? 'ทุกแผนที่บนกระดาน (Auto Canvas)' : 'All Canvas Maps (Auto)'}</option>
            <option value="linked-map" disabled={mapWidgets.length === 0}>
              {isTh ? 'ผูกกับแผนที่เฉพาะกล่อง (Linked Map)' : 'Link to Specific Map Box'}
            </option>
          </select>
        </div>

        {dataSourceMode === 'linked-map' && mapWidgets.length > 0 && (
          <div className="space-y-1">
            <label className="text-[10px] font-semibold text-slate-400">
              {isTh ? 'เลือกกล่องแผนที่' : 'Linked Map Box'}
            </label>
            <select
              value={validLinkedMapId}
              onChange={e => setC({ linkedMapId: e.target.value || null })}
              className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] cursor-pointer focus:outline-none"
            >
              {mapWidgets.map((mw, idx) => (
                <option key={mw.id} value={mw.id}>
                  {formatMapOptionLabel(mw.id, idx)}
                </option>
              ))}
            </select>
          </div>
        )}

        {resolvedAreas.length > 1 && (
          <div className="space-y-1.5 pt-1 border-t border-slate-800/60">
            <label className="text-[10px] font-semibold text-slate-400 block">
              {isTh ? 'การแสดงผลหลายพื้นที่' : 'Multi-Area Display'}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setC({ compareMode: 'compare' })}
                className={`py-1.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                  effectiveCompare ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                }`}
              >
                {isTh ? 'แยกเส้นเปรียบเทียบ' : 'Separate Lines'}
              </button>
              <button
                type="button"
                onClick={() => setC({ compareMode: 'combined' })}
                className={`py-1.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                  !effectiveCompare ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                }`}
              >
                {isTh ? 'รวมกราฟเดียว' : 'Combined'}
              </button>
            </div>
          </div>
        )}

      </CollapsibleSection>

      {/* 1. Chart Style & Colors */}
      <CollapsibleSection title={isTh ? '📊 รูปแบบและสีของกราฟ' : '📊 Chart Type & Colors'} defaultOpen={false}>
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ประเภทกราฟ' : 'Chart Type'}</label>
          <div className="grid grid-cols-3 gap-1.5">
            {([
              { id: 'bar', label: isTh ? '📊 แท่ง' : '📊 Bar' },
              { id: 'line', label: isTh ? '📈 เส้น' : '📈 Line' },
              { id: 'area', label: isTh ? '🏔 พื้นที่' : '🏔 Area' },
            ] as const).map(opt => {
              const effectiveChartType = config.chartType ?? (effectiveCompare ? 'line' : 'bar')
              return (
                <button key={opt.id} onClick={() => setC({ chartType: opt.id })}
                  className={`py-2 rounded text-[10px] font-bold transition-all cursor-pointer ${effectiveChartType === opt.id ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'}`}>
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {isCumulative && (
          <div className="space-y-1 mt-2">
            <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'โหมดแสดงผล (ข้อมูลสะสม)' : 'Display Mode (Cumulative)'}</label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => setC({ cumulativeMode: 'cumulative' })}
                className={`py-1.5 rounded text-[10px] font-bold transition-all cursor-pointer ${effectiveCumulativeMode === 'cumulative' ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'}`}
              >
                {isTh ? '∑ สะสม (ค่อยๆ สูงขึ้น)' : '∑ Cumulative'}
              </button>
              <button
                onClick={() => setC({ cumulativeMode: 'interval' })}
                className={`py-1.5 rounded text-[10px] font-bold transition-all cursor-pointer ${effectiveCumulativeMode === 'interval' ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:bg-slate-800'}`}
              >
                {isTh ? 'รายช่วงเวลา' : 'Per Period'}
              </button>
            </div>
          </div>
        )}

        <hr className="border-slate-800" />

        {effectiveCompare && resolvedAreas.length > 1 ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-semibold text-slate-400">
                {isTh ? '🎨 สีแยกตามพื้นที่' : '🎨 Area Series Colors'}
              </label>
              {config.seriesColors && Object.keys(config.seriesColors).length > 0 && (
                <button
                  type="button"
                  onClick={() => setC({ seriesColors: undefined })}
                  className="text-[9px] font-semibold text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  {isTh ? 'รีเซ็ตสี' : 'Reset'}
                </button>
              )}
            </div>
            <div className="space-y-1">
              {resolvedAreas.map(area => {
                const activeColor = config.seriesColors?.[area.id] || area.color
                return (
                  <div key={area.id} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-900/70 border border-slate-800">
                    <span className="text-[10px] text-slate-200 truncate">{formatScopeItemLabel(area, language)}</span>
                    <input
                      type="color"
                      value={safeHex(activeColor, '#3b82f6')}
                      onChange={e =>
                        setC({
                          seriesColors: {
                            ...(config.seriesColors || {}),
                            [area.id]: e.target.value,
                          },
                        })
                      }
                      className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent shrink-0"
                      title={isTh ? 'เปลี่ยนสีพื้นที่นี้' : 'Customize series color'}
                    />
                  </div>
                )
              })}
            </div>

            {/* Chart Legend Position & Alignment */}
            <div className="space-y-1.5 pt-2 border-t border-slate-800/60">
              <label className="text-[10px] font-semibold text-slate-400 block">
                {isTh ? '📍 ตำแหน่งคำอธิบายสีกราฟ' : '📍 Chart Legend Position'}
              </label>
              <div className="grid grid-cols-4 gap-1">
                {([
                  { id: 'top', label: isTh ? 'บน' : 'Top' },
                  { id: 'bottom', label: isTh ? 'ล่าง' : 'Bottom' },
                  { id: 'left', label: isTh ? 'ซ้าย' : 'Left' },
                  { id: 'right', label: isTh ? 'ขวา' : 'Right' },
                  { id: 'inside-top-left', label: isTh ? 'ใน:ซ้าย' : 'In:Left' },
                  { id: 'inside-top-right', label: isTh ? 'ใน:ขวา' : 'In:Right' },
                  { id: 'hidden', label: isTh ? 'ซ่อน' : 'Hide' },
                ] as const).map(pos => (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => setC({ legendPosition: pos.id })}
                    className={`py-1 rounded text-[9.5px] font-bold transition-all cursor-pointer ${
                      (config.legendPosition ?? 'top') === pos.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>
              {((config.legendPosition ?? 'top') === 'top' || (config.legendPosition ?? 'top') === 'bottom') && (
                <div className="grid grid-cols-3 gap-1 pt-0.5">
                  {([
                    { id: 'left', label: isTh ? 'ชิดซ้าย' : 'Left' },
                    { id: 'center', label: isTh ? 'กึ่งกลาง' : 'Center' },
                    { id: 'right', label: isTh ? 'ชิดขวา' : 'Right' },
                  ] as const).map(al => (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => setC({ legendAlign: al.id })}
                      className={`py-1 rounded text-[9px] font-semibold transition-all cursor-pointer ${
                        (config.legendAlign ?? 'left') === al.id
                          ? 'bg-indigo-600/80 text-white'
                          : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {al.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <Swatch value={config.barColor ?? '#3b82f6'} onChange={v => setC({ barColor: v })} label={isTh ? 'สีแท่ง/เส้นหลัก' : 'Primary Color'} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        )}

        <hr className="border-slate-800" />
        <div className="space-y-3">
          {/* Active / Selected Period (NOW) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-slate-400">📍 {isTh ? 'เวลาปัจจุบัน (NOW)' : 'Current Time (NOW)'}</span>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox"
                  checked={config.showNowMarker ?? true}
                  onChange={e => setC({ showNowMarker: e.target.checked })}
                  className="sr-only peer" />
                <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
              </label>
            </div>
            {(config.showNowMarker ?? true) && (
              <>
                <Swatch
                  value={config.barActiveColor ?? '#f59e0b'}
                  onChange={v => setC({ barActiveColor: v })}
                  label={isTh ? 'สีช่วงเวลาที่เลือก / NOW' : 'Selected / Active Color'}
                  title={isTh ? 'เลือกสีเอง' : 'Custom color'}
                />
                {effectiveCompare && resolvedAreas.length > 1 && (
                  <p className="text-[9px] text-slate-500">
                    {isTh ? 'ใช้กับเส้น NOW + แถบช่วงที่เลือก + ขอบจุด/แท่ง' : 'Controls NOW line, selected band & active ring'}
                  </p>
                )}
              </>
            )}
          </div>

          {/* Peak Marker (MAX) */}
          <div className="space-y-2 pt-2 border-t border-slate-800/60">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-slate-400">🔺 {isTh ? 'จุดสูงสุด (MAX)' : 'Peak Marker (MAX)'}</span>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox"
                  checked={config.showMaxMarker ?? true}
                  onChange={e => setC({ showMaxMarker: e.target.checked })}
                  className="sr-only peer" />
                <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
              </label>
            </div>
            {(config.showMaxMarker ?? true) && (
              <>
                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-400 block">
                    {isTh ? 'รูปแบบป้าย MAX' : 'MAX Label Format'}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setC({ maxLabelFormat: 'label' })}
                      className={`py-1 rounded text-[10px] font-bold transition-all cursor-pointer ${
                        (config.maxLabelFormat ?? 'label') === 'label'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      MAX
                    </button>
                    <button
                      type="button"
                      onClick={() => setC({ maxLabelFormat: 'label-value' })}
                      className={`py-1 rounded text-[10px] font-bold transition-all cursor-pointer ${
                        config.maxLabelFormat === 'label-value'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      {isTh ? 'MAX + ค่า' : 'MAX + Value'}
                    </button>
                  </div>
                </div>
                {effectiveCompare && resolvedAreas.length > 1 ? (
                  <p className="text-[9px] text-slate-500">
                    {isTh ? 'ใช้สีเดียวกับเส้นแต่ละพื้นที่ + เส้นชี้หลบซ้อนทับ' : "Uses each area's series color with callout pointer"}
                  </p>
                ) : (
                  <Swatch
                    value={config.peakColor ?? '#ef4444'}
                    onChange={v => setC({ peakColor: v })}
                    label={isTh ? 'สีจุดสูงสุด (Peak)' : 'Peak Color'}
                    title={isTh ? 'เลือกสีเอง' : 'Custom color'}
                  />
                )}
              </>
            )}
          </div>

          {/* Grid Lines */}
          <div className="space-y-2 pt-2 border-t border-slate-800/60">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-slate-400">📏 Grid Lines</span>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox"
                  checked={config.showGrid ?? true}
                  onChange={e => setC({ showGrid: e.target.checked })}
                  className="sr-only peer" />
                <div className="w-8 h-4 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600 peer-checked:after:bg-white" />
              </label>
            </div>
            {(config.showGrid ?? true) && (
              <Swatch value={config.gridColor ?? ''} onChange={v => setC({ gridColor: v })} label={isTh ? 'สีเส้น Grid' : 'Grid Color'} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
            )}
          </div>
        </div>

        {/* Global Grouping Mode info */}
        <div className="text-[9px] text-slate-500 bg-slate-900/60 rounded p-2 space-y-0.5 mt-2">
          <div>{isTh ? '🗓 การจัดกลุ่ม:' : '🗓 Grouping:'} <span className="text-slate-300">{getDateModeLabel(groupingMode, isTh)}</span></div>
          <div className="opacity-60">{isTh ? '→ เปลี่ยนได้จากหน้า Explorer' : '→ Change in Explorer'}</div>
        </div>
      </CollapsibleSection>

      {/* 2. Background & Box */}
      <CollapsibleSection title={isTh ? '🖼️ พื้นหลังและกรอบกราฟ' : '🖼️ Background & Border'} defaultOpen={false}>
        <Swatch value={config.bgColor ?? 'transparent'} onChange={v => setC({ bgColor: v })} label={isTh ? 'สีพื้นหลัง (Background)' : 'Background Color'} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความโปร่งใสพื้นหลัง:' : 'Background Opacity:'} {config.bgOpacity ?? 1}</label>
          <input type="range" min={0} max={1} step={0.1} value={config.bgOpacity ?? 1}
            onChange={e => setC({ bgOpacity: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        <hr className="border-slate-800" />
        <Swatch value={config.borderColor ?? 'transparent'} onChange={v => setC({ borderColor: v })} label={isTh ? 'สีเส้นขอบ (Border)' : 'Border Color'} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความหนาเส้นขอบ:' : 'Border Width:'} {config.borderWidth ?? 0}px</label>
          <input type="range" min={0} max={10} value={config.borderWidth ?? 0}
            onChange={e => setC({ borderWidth: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>
      </CollapsibleSection>

      {/* 3. Chart Title */}
      <CollapsibleSection title={isTh ? '📝 ชื่อแผนภูมิ' : '📝 Chart Title'} defaultOpen={false}>
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ชื่อแผนภูมิ (ตรงกลางบน)' : 'Title (Top Center)'}</label>
          <input type="text" value={config.chartTitle ?? ''}
            onChange={e => setC({ chartTitle: e.target.value })}
            placeholder={isTh ? 'เช่น สถานการณ์โรค...' : 'e.g. Epidemic Curve...'}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] focus:outline-none focus:border-blue-500" />
        </div>

        {config.chartTitle && (
          <div className="space-y-3 pt-2">
            <Swatch value={config.chartTitleColor ?? ''} onChange={v => setC({ chartTitleColor: v })} label={isTh ? 'สีชื่อแผนภูมิ' : 'Title Color'} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ขนาดตัวอักษรชื่อ:' : 'Title Font Size:'} {config.chartTitleFontSize ?? 11}px</label>
              <input type="range" min={8} max={24} value={config.chartTitleFontSize ?? 11}
                onChange={e => setC({ chartTitleFontSize: Number(e.target.value) })}
                className="w-full accent-blue-500 cursor-pointer" />
            </div>

            <hr className="border-slate-800" />
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ระยะขอบบน (Padding Top):' : 'Padding Top:'} {config.paddingTop ?? 35}px</label>
              <input type="range" min={10} max={100} value={config.paddingTop ?? 35}
                onChange={e => setC({ paddingTop: Number(e.target.value) })}
                className="w-full accent-indigo-500 cursor-pointer" />
            </div>
          </div>
        )}
      </CollapsibleSection>

      {/* 4. Axes & Labels */}
      <CollapsibleSection title={isTh ? '📐 แกนและป้ายกำกับ' : '📐 Axes & Labels'} defaultOpen={false}>
        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ชื่อแกน Y (จำนวน)' : 'Y-Axis Label'}</label>
          <input type="text" value={config.yAxisLabel ?? (isTh ? 'จำนวนราย' : 'Cases')}
            onChange={e => setC({ yAxisLabel: e.target.value })}
            placeholder={isTh ? 'เช่น จำนวนราย, ผู้ป่วย...' : 'e.g. Cases, Count...'}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] focus:outline-none focus:border-blue-500" />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ชื่อแกน X (เวลา)' : 'X-Axis Label'}</label>
          <input type="text" value={config.xAxisLabel ?? ''}
            onChange={e => setC({ xAxisLabel: e.target.value })}
            placeholder={isTh ? 'เช่น ช่วงเวลา, สัปดาห์...' : 'e.g. Period, Week...'}
            className="w-full bg-slate-900 border border-slate-800 text-slate-200 rounded px-2 py-1.5 text-[10px] focus:outline-none focus:border-blue-500" />
        </div>

        <hr className="border-slate-800 my-2" />

        <Swatch value={config.textColor ?? ''} onChange={v => setC({ textColor: v })} label={isTh ? 'สีตัวอักษร (Text Color)' : 'Text Color'} title={isTh ? 'เลือกสีเอง' : 'Custom color'} />

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ขนาดตัวอักษรแกน:' : 'Axis Font Size:'} {config.fontSize ?? 9}px</label>
          <input type="range" min={7} max={16} value={config.fontSize ?? 9}
            onChange={e => setC({ fontSize: Number(e.target.value) })}
            className="w-full accent-blue-500 cursor-pointer" />
        </div>

        <hr className="border-slate-800 my-2" />

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ระยะขอบซ้าย (Padding Left):' : 'Padding Left:'} {config.paddingLeft ?? 60}px</label>
          <input type="range" min={20} max={150} value={config.paddingLeft ?? 60}
            onChange={e => setC({ paddingLeft: Number(e.target.value) })}
            className="w-full accent-indigo-500 cursor-pointer" />
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ระยะขอบล่าง (Padding Bottom):' : 'Padding Bottom:'} {config.paddingBottom ?? 80}px</label>
          <input type="range" min={20} max={150} value={config.paddingBottom ?? 80}
            onChange={e => setC({ paddingBottom: Number(e.target.value) })}
            className="w-full accent-indigo-500 cursor-pointer" />
        </div>
      </CollapsibleSection>

      {!hasData && (
        <p className="text-[10px] text-amber-400 text-center py-2">
          {isTh ? '⚠️ ยังไม่มีข้อมูล — import ข้อมูลก่อนจากหน้า Explorer' : '⚠️ No data loaded — import data in Explorer first'}
        </p>
      )}
    </div>
  )
}
