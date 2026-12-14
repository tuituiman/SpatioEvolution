/**
 * MapInfoPanel.tsx — Legend + Stats panel (bottom-right)
 * แสดง: ตำนานสี (Legend) + สถิติ (Max, Min, Mean, Median, P25, P75)
 */
import { memo, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../store/useAppStore'
import { COLOR_PALETTES, buildLegendBands, fitToScope, fitToScopeObject } from '../map/mapController'
import { getActiveCoordinatesSlice, getCoordinateKdeSurface, getPointCategoryEntries, hasNumericPointValues } from '../map/pointLayer'
import { registry } from '../data/registry'
import { formatKdeDensity } from '../map/kdeEngine'
import { calculatePerAreaSummaries } from '../data/aggregator'
import { getActiveScopeItems, formatScopeItemLabel, scopeItemToScope } from '../utils/scopeHelpers'
import { PointShapeIcon } from './PointShapeIcon'
import { useTranslation } from '../hooks/useTranslation'
import { MapPin } from 'lucide-react'
import { locationResolver } from '../data/locationResolver'

// ──────────────────────────────────────────
// Statistics Calculator
// ──────────────────────────────────────────

function fmt(v: number) {
  return v.toLocaleString(undefined, { maximumFractionDigits: Number.isInteger(v) ? 0 : 2 })
}

// ──────────────────────────────────────────
// Legend Panel
// ──────────────────────────────────────────
const LegendPanel = memo(function LegendPanel({ breaks, palette }: { breaks: number[]; palette: string }) {
  const { t } = useTranslation()
  const { breaksStart, showLegendZeroRow, showZeroAreas, customColors } = useAppStore(useShallow(s => ({
    breaksStart: s.breaksStart,
    showLegendZeroRow: s.showLegendZeroRow,
    showZeroAreas: s.showZeroAreas,
    customColors: s.customColors,
  })))
  if (breaks.length === 0) return null
  const colors = (palette === 'Custom' && customColors?.length > 0)
    ? customColors
    : (COLOR_PALETTES[palette] ?? COLOR_PALETTES.YlOrRd)

  const bands = buildLegendBands(breaks, breaksStart, colors)

  return (
    <div className="spatio-glass p-2">
      <span className="block text-[10px] text-spatio-muted uppercase tracking-wider mb-1.5">
        {t('info_legend')}
      </span>
      {bands.map((b, i) => (
        <div key={i} className="flex items-center gap-1.5 mb-1 last:mb-0">
          <div className="w-3.5 h-2.5 rounded-sm shrink-0 shadow-sm" style={{ background: b.color }} />
          <span className="text-[10.5px] text-spatio-text leading-none">{b.label}</span>
        </div>
      ))}
      {showLegendZeroRow && (
        <div className="flex items-center gap-1.5 mt-1.5 border-t border-spatio-border/20 pt-1.5">
          <div 
            className="w-3.5 h-2.5 rounded-sm shrink-0 border border-spatio-border" 
            style={{ backgroundColor: showZeroAreas ? '#f8fafc' : 'transparent' }}
          />
          <span className="text-[10px] text-spatio-muted leading-none">{t('info_no_data_short')}</span>
        </div>
      )}
    </div>
  )
})

// ──────────────────────────────────────────
// Stats Row
// ──────────────────────────────────────────
function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-center py-0.5 border-b border-spatio-border last:border-0">
      <span className="text-[10px] text-spatio-muted leading-none">{label}</span>
      <span className="text-[10px] text-spatio-text font-medium tabular-nums leading-none">{value}</span>
    </div>
  )
}

function handlePeakLocationClick(locationStr: string) {
  if (!locationStr || locationStr === '—') return

  const parts = locationStr.split(',').map(p => p.trim())

  let province = 'all'
  let district = 'all'
  let subdistrict = 'all'

  if (parts.length === 3) {
    subdistrict = parts[0].replace(/^(ตำบล|ต\.|แขวง|Tambon\s+|Khwaeng\s+)/i, '').trim()
    district = parts[1].replace(/^(อำเภอ|อ\.|เขต|Amphoe\s+|Khet\s+)/i, '').trim()
    province = parts[2].replace(/^(จังหวัด|จ\.|Changwat\s+)/i, '').trim()
  } else if (parts.length === 2) {
    district = parts[0].replace(/^(อำเภอ|อ\.|เขต|Amphoe\s+|Khet\s+)/i, '').trim()
    province = parts[1].replace(/^(จังหวัด|จ\.|Changwat\s+)/i, '').trim()
  } else if (parts.length === 1) {
    province = parts[0].replace(/^(จังหวัด|จ\.|Changwat\s+)/i, '').trim()
  }

  // Convert English or variant area names to canonical Thai names expected by Scope/Registry
  const resolved = locationResolver.resolve(
    province === 'all' ? '' : province,
    district === 'all' ? '' : district,
    subdistrict === 'all' ? '' : subdistrict
  )
  if (resolved) {
    if (resolved.pName) province = resolved.pName.replace(/^(จังหวัด|จ\.)/, '').trim()
    if (district !== 'all' && resolved.aName) district = resolved.aName.replace(/^(อำเภอ|อ\.|เขต)/, '').trim()
    if (subdistrict !== 'all' && resolved.tName) subdistrict = resolved.tName.replace(/^(ตำบล|ต\.|แขวง)/, '').trim()
  }

  fitToScope(province, district, subdistrict)
}

// ──────────────────────────────────────────
// Stats Panel
// ──────────────────────────────────────────
const StatsPanel = memo(function StatsPanel() {
  const {
    isCumulative,
    globalStats,
    scope,
    dictionary,
    periods,
    adminLevel,
    geoMode,
    rawRows,
    dataKeys,
    groupingMode,
    scaleStatsToRange,
    timelineStartKey,
    timelineEndKey,
    selectedPeriods,
  } = useAppStore(useShallow(s => ({
    isCumulative: s.isCumulative,
    globalStats: s.globalStats,
    scope: s.scope,
    dictionary: s.dictionary,
    periods: s.periods,
    adminLevel: s.adminLevel,
    geoMode: s.geoMode,
    rawRows: s.rawRows,
    dataKeys: s.dataKeys,
    groupingMode: s.groupingMode,
    scaleStatsToRange: s.scaleStatsToRange,
    timelineStartKey: s.timelineStartKey,
    timelineEndKey: s.timelineEndKey,
    selectedPeriods: s.selectedPeriods,
  })))
  const { t, language } = useTranslation()

  const activeAreas = useMemo(() => getActiveScopeItems(scope), [scope])
  const areaSummaries = useMemo(() => {
    if (activeAreas.length <= 1 || periods.length === 0) return []
    let periodsToUse = periods
    if (selectedPeriods && selectedPeriods.size > 0) {
      periodsToUse = periods.filter(p => selectedPeriods.has(p.key))
    } else if (scaleStatsToRange) {
      const sIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
      const eIdx = timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
      periodsToUse = periods.slice(sIdx === -1 ? 0 : sIdx, (eIdx === -1 ? periods.length - 1 : eIdx) + 1)
    }
    if (periodsToUse.length === 0) return []
    return calculatePerAreaSummaries(
      dictionary,
      periodsToUse,
      adminLevel,
      activeAreas,
      isCumulative,
      geoMode,
      rawRows,
      dataKeys,
      groupingMode
    )
  }, [activeAreas, dictionary, periods, adminLevel, isCumulative, geoMode, rawRows, dataKeys, groupingMode, scaleStatsToRange, timelineStartKey, timelineEndKey, selectedPeriods])

  if (!globalStats) return null

  return (
    <div className="spatio-glass p-2 min-w-[180px] w-[180px]">
      <span className="block text-[9.5px] text-spatio-muted uppercase tracking-wider mb-1.5">
        {t('info_current_stats')}{' '}
        <span className="text-spatio-muted/60 text-[8px]">
          ({globalStats.count})
        </span>
      </span>

      <div className="mb-1.5 flex flex-col gap-0.5">
        <StatRow label={t('info_max')} value={fmt(globalStats.max)} />
        <StatRow label={t('info_min')} value={fmt(globalStats.min)} />
        <StatRow label={t('info_mean')} value={fmt(globalStats.mean)} />
        <StatRow label={t('info_median')} value={fmt(globalStats.median)} />
        <StatRow label="P25" value={fmt(globalStats.p25)} />
        <StatRow label="P75" value={fmt(globalStats.p75)} />
      </div>

      <div className="pt-1.5 mt-1.5 border-t border-spatio-border bg-indigo-500/5 -mx-2 px-2 pb-0.5">
        <div className="flex items-center gap-1 mb-1">
          <div className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
          <span className="text-[9px] text-indigo-600 dark:text-indigo-400 uppercase tracking-tight font-semibold">
            {t('info_peak_overall')}
          </span>
        </div>
        <div className="flex justify-between items-baseline">
          <span className="text-[8.5px] text-spatio-muted">{t('info_peak_value')}</span>
          <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold tabular-nums">
            {fmt(globalStats.peak.value)}
          </span>
        </div>
        <div
          className="text-[9.5px] text-spatio-muted leading-tight mt-1 hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline cursor-pointer transition-all active:scale-95"
          title={language === 'th' ? 'คลิกเพื่อซูมไปยังพื้นที่นี้' : 'Click to zoom to this location'}
          onClick={() => handlePeakLocationClick(globalStats.peak.location)}
        >
          <span className="text-spatio-text font-medium block whitespace-normal mt-0.5 flex items-center gap-1 select-none">
            <MapPin size={10} className="text-indigo-500 animate-bounce shrink-0" />
            <span>{globalStats.peak.location}</span>
          </span>
        </div>
        {!isCumulative && (
          <div className="text-[9.5px] text-spatio-muted leading-tight mt-0.5">
            {t('info_date')}{' '}
            <span className="text-spatio-text font-medium">{globalStats.peak.date}</span>
          </div>
        )}
      </div>

      {areaSummaries.length > 1 && (
        <div className="pt-1.5 mt-1.5 border-t border-spatio-border">
          <div className="flex items-center justify-between gap-1 text-[9px] text-spatio-muted uppercase tracking-wider font-semibold mb-1">
            <span>{language === 'th' ? `เทียบรายพื้นที่ (${areaSummaries.length})` : `Area Breakdown (${areaSummaries.length})`}</span>
            <span className="text-[8px] font-medium normal-case tracking-normal opacity-80">
              {language === 'th' ? 'รวม / สูงสุด' : 'Sum / Max'}
            </span>
          </div>
          <div className="flex flex-col gap-1 max-h-28 overflow-y-auto pr-0.5">
            {areaSummaries.map(({ item, sum, max }) => (
              <button
                key={item.id}
                onClick={() => fitToScopeObject(scopeItemToScope(item))}
                className="flex items-center justify-between gap-1.5 text-left px-1 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                title={
                  language === 'th'
                    ? `รวม: ${fmt(sum)} / สูงสุด: ${fmt(max)} — คลิกเพื่อซูมไปยังพื้นที่นี้`
                    : `Sum: ${fmt(sum)} / Max: ${fmt(max)} — Click to zoom`
                }
              >
                <span className="flex items-center gap-1 min-w-0">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                  <span className="text-[9.5px] text-spatio-text truncate">{formatScopeItemLabel(item, language)}</span>
                </span>
                <span className="text-[9.5px] font-mono font-bold text-spatio-text shrink-0 tabular-nums">
                  {fmt(sum)} <span className="text-spatio-muted font-normal">/ {fmt(max)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})

// ──────────────────────────────────────────
// Main Export
// ──────────────────────────────────────────
export const MapInfoPanel = memo(function MapInfoPanel({ periodsReady, isColorOnly = false }: {
  periodsReady: boolean
  isColorOnly?: boolean
}) {
  const {
    palette,
    customColors,
    colorMode,
    globalBreaks,
    displayMode,
    geoMode,
    adminLevel,
    pointStyle,
    pointColor,
    pointColorStrategy,
    groupingMode,
    kdeKernel,
    kdeBandwidthMode,
    kdeBandwidthKm,
    kdeScaleMode,
    kdeWeighted,
    kdeOpacity,
    scope,
    currentStep,
    isCumulative,
    timelineStartKey,
    timelineEndKey,
    selectedPeriods,
    dataKeys,
    rawRows,
    periods,
    ingestionMode,
    pointCategoryVisual,
    pointCategoryStyles,
  } = useAppStore(useShallow(s => ({
    palette: s.palette,
    customColors: s.customColors,
    colorMode: s.colorMode,
    globalBreaks: s.globalBreaks,
    displayMode: s.displayMode,
    geoMode: s.geoMode,
    adminLevel: s.adminLevel,
    pointStyle: s.pointStyle,
    pointColor: s.pointColor,
    pointColorStrategy: s.pointColorStrategy,
    groupingMode: s.groupingMode,
    kdeKernel: s.kdeKernel,
    kdeBandwidthMode: s.kdeBandwidthMode,
    kdeBandwidthKm: s.kdeBandwidthKm,
    kdeScaleMode: s.kdeScaleMode,
    kdeWeighted: s.kdeWeighted,
    kdeOpacity: s.kdeOpacity,
    scope: s.scope,
    currentStep: s.currentStep,
    isCumulative: s.isCumulative,
    timelineStartKey: s.timelineStartKey,
    timelineEndKey: s.timelineEndKey,
    selectedPeriods: s.selectedPeriods,
    dataKeys: s.dataKeys,
    rawRows: s.rawRows,
    periods: s.periods,
    ingestionMode: s.ingestionMode,
    pointCategoryVisual: s.pointCategoryVisual,
    pointCategoryStyles: s.pointCategoryStyles,
  })))
  const { t, language } = useTranslation()
  const isTh = language === 'th'
  const breaks = globalBreaks
  const [geoTick, setGeoTick] = useState(0)
  useEffect(() => {
    const cb = () => setGeoTick(v => v + 1)
    registry.onLoadCallbacks.push(cb)
    return () => {
      const idx = registry.onLoadCallbacks.indexOf(cb)
      if (idx !== -1) registry.onLoadCallbacks.splice(idx, 1)
    }
  }, [])

  const isCustomColor = colorMode === 'custom'
  const isAdminShowable = geoMode === 'admin' && (displayMode === 'choropleth' || displayMode === 'bubble')
  const isCoordShowable = geoMode === 'coordinate'
  const isHeatmapMode = isCoordShowable && pointStyle === 'heatmap'
  const categoryLegend = useMemo(
    () => (isCoordShowable && !isHeatmapMode && dataKeys.color ? getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles) : []),
    [isCoordShowable, isHeatmapMode, rawRows, dataKeys, pointCategoryStyles]
  )
  const hasNumericPointVal = useMemo(
    () => (isCoordShowable ? hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode }) : false),
    [isCoordShowable, rawRows, dataKeys, periods, ingestionMode]
  )

  const kdeLegendInfo = useMemo(() => {
    if (!isHeatmapMode || !periodsReady) return null
    const sliceData = getActiveCoordinatesSlice(undefined, scope)
    const out = getCoordinateKdeSurface(sliceData, {
      scope,
      adminLevel,
      hasNumericVal: hasNumericPointVal,
      palette,
      customColors,
      kdeKernel,
      kdeBandwidthMode,
      kdeBandwidthKm,
      kdeScaleMode,
      kdeWeighted,
      kdeClipToScope: false,
      kdeOpacity,
      gridMaxDim: 160,
      skipRender: true,
    })
    if (out.scaleMax <= 0) return null
    const paletteColors =
      palette === 'Custom' && customColors && customColors.length > 0
        ? customColors
        : (COLOR_PALETTES[palette] ?? COLOR_PALETTES.YlOrRd)
    return {
      scaleMax: out.scaleMax,
      bandwidthKm: out.bandwidthKm,
      weighted: out.weighted,
      paletteColors,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isHeatmapMode, periodsReady, scope, adminLevel, hasNumericPointVal,
    palette, customColors, kdeKernel, kdeBandwidthMode, kdeBandwidthKm,
    kdeScaleMode, kdeWeighted, kdeOpacity, currentStep, isCumulative,
    timelineStartKey, timelineEndKey, selectedPeriods, rawRows, dataKeys, periods, ingestionMode,
    groupingMode, geoTick,
  ])

  const showCategoryLegend = isCoordShowable && !isHeatmapMode && categoryLegend.length > 0
  const usesPointValueColor = isCoordShowable
    && !isHeatmapMode
    && hasNumericPointVal
    && pointColorStrategy === 'value'
    && (categoryLegend.length === 0 || pointCategoryVisual === 'shape')
    && !(dataKeys.color && categoryLegend.length === 0 && isCustomColor)

  // color-only mode: ไม่แสดง legend ช่วงตัวเลขและไม่แสดงสถิติ
  const showLegend = periodsReady && !isColorOnly && breaks.length > 0 && (
    (isAdminShowable && !isCustomColor) || usesPointValueColor
  )
  const showStats = periodsReady && !isColorOnly && isAdminShowable
  const showCustomColor = isCustomColor && (isAdminShowable || (isCoordShowable && !isHeatmapMode && !!dataKeys.color && categoryLegend.length === 0))

  if (!showLegend && !showStats && !showCustomColor && !showCategoryLegend && !kdeLegendInfo) return null

  return (
    <div className="flex flex-col gap-1.5 w-[180px]">
      {kdeLegendInfo && (
        <div className="spatio-glass p-2 min-w-[180px] w-[180px]">
          <div className="flex items-center justify-between gap-1 mb-1">
            <span className="text-[10px] text-spatio-muted font-bold uppercase tracking-wider">
              {isTh ? 'ความหนาแน่น 2D KDE' : '2D KDE Density'}
            </span>
            <span className="text-[9px] px-1 py-0.5 rounded bg-indigo-500/15 text-indigo-500 font-semibold">
              {kdeKernel === 'quartic' ? 'Quartic' : 'Gaussian'}
            </span>
          </div>
          <div
            className="w-full h-3 rounded border border-spatio-border/40"
            style={{ background: `linear-gradient(to right, ${kdeLegendInfo.paletteColors.join(', ')})` }}
          />
          <div className="flex justify-between text-[9.5px] font-mono tabular-nums text-spatio-text mt-1">
            <span>0</span>
            <span>{formatKdeDensity(kdeLegendInfo.scaleMax / 2)}</span>
            <span className="font-bold">{formatKdeDensity(kdeLegendInfo.scaleMax)}</span>
          </div>
          <div className="text-[9px] text-spatio-muted mt-1 leading-tight">
            {kdeLegendInfo.weighted
              ? (isTh ? 'หน่วย: ราย / ตร.กม.' : 'Unit: cases / km²')
              : (isTh ? 'หน่วย: จุด / ตร.กม.' : 'Unit: points / km²')}
            <br />
            h = {kdeLegendInfo.bandwidthKm.toFixed(1)} km ({kdeBandwidthMode === 'auto' ? 'Silverman' : (isTh ? 'กำหนดเอง' : 'Manual')}) • {kdeScaleMode === 'global' || periods.length <= 1 ? 'Global' : 'Per-frame'}
          </div>
        </div>
      )}
      {showCategoryLegend && (
        <div className="spatio-glass p-2 min-w-[180px] w-[180px]">
          <span className="block text-[10px] text-spatio-muted uppercase tracking-wider mb-1.5 truncate" title={dataKeys.color}>
            {dataKeys.color || t('info_legend')}
          </span>
          <div className="flex flex-col gap-1 max-h-40 overflow-y-auto">
            {categoryLegend.map(item => (
              <div key={item.label} className="flex items-center gap-1.5">
                <PointShapeIcon
                  shape={pointCategoryVisual === 'color' ? 'circle' : item.shape}
                  color={pointCategoryVisual === 'shape' ? (hasNumericPointVal && pointColorStrategy === 'value' ? '#94a3b8' : pointColor) : item.color}
                  size={14}
                  className="shrink-0"
                />
                <span className="text-[10.5px] text-spatio-text truncate" title={item.label}>{item.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {showCustomColor && (
        <div className="spatio-glass p-2 min-w-[180px] w-[180px]">
          <span className="block text-[10px] text-spatio-muted uppercase tracking-wider mb-1.5">
            {t('info_legend')}
          </span>
          <div className="flex items-center gap-1.5">
            <div className="w-4 h-3.5 rounded bg-gradient-to-r from-red-500 via-emerald-400 to-blue-500 shrink-0 shadow-sm" />
            <span className="text-[10.5px] text-spatio-text">{t('info_custom_colors')}</span>
          </div>
        </div>
      )}
      {showLegend && <LegendPanel breaks={breaks} palette={palette} />}
      {showStats && <StatsPanel />}
    </div>
  )
})
