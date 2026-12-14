import { logger } from '../utils/logger'
import { create } from 'zustand'
import { getPeriodLabel, isValidWideTimeHeader, type DateMode } from '../data/dateParser'
import { isExplicitCssColor, type PointShape } from '../map/pointShapes'
import { calculateGlobalStats, buildDictionary, buildStaticDictionary, buildWideDictionary, clearCumulativeCache } from '../data/aggregator'
import { calcBreaks, getDecimalPlaces } from '../map/mapController'
import { clearScopeCheckCache } from '../data/healthZones'
import { clearKdeCache } from '../map/kdeEngine'
import {
  AREA_COMPARE_PALETTE,
  makeScopeItemId,
  getActiveScopeItems,
  formatScopeItemLabel,
  getNextScopeColor,
} from '../utils/scopeHelpers'
import { LABEL_LEVEL_ORDER, type LabelLevel } from '../utils/labelHelpers'
import {
  saveDatasetWithStatus,
  loadAllDatasets,
  loadAllUIState,
  saveUIState,
  clearAllPersistence,
  clearAllDatasets as clearAllDatasetsInDB,
  estimateStorageUsage,
  deleteDataset,
} from '../data/persistence'

// ── Debounce utility (ไม่ต้องพึ่ง lodash) ──
type Debounced<T extends (...args: any[]) => void> = T & { cancel: () => void }
function debounce<T extends (...args: Parameters<T>) => void>(fn: T, delay: number): Debounced<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const debounced = ((...args: Parameters<T>) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      fn(...args)
    }, delay)
  }) as Debounced<T>
  debounced.cancel = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
  return debounced
}

function relabelPeriods(
  periods: PeriodBucket[],
  groupingMode: DateMode,
  yearFormat: 'be' | 'ce',
  language: 'th' | 'en',
  isWide: boolean
): PeriodBucket[] {
  return periods.map(p => {
    if (p.key === '__static__') {
      return { ...p, label: language === 'en' ? 'All Data' : 'ข้อมูลทั้งหมด' }
    }
    if (p.labelMode) {
      if (p.labelMode === 'raw') return p
      return { ...p, label: getPeriodLabel(p.date, p.labelMode, yearFormat, language) }
    }
    if (!isWide) {
      return { ...p, label: getPeriodLabel(p.date, groupingMode, yearFormat, language) }
    }
    return p
  })
}

const debouncedSaveCanvasWidgets = debounce((widgets: CanvasWidget[]) => {
  saveUIState('canvasWidgets', widgets).catch(() => { })
}, 300)
const debouncedSaveWidgetConfigs = debounce((configs: Record<string, WidgetConfig>) => {
  saveUIState('widgetConfigs', configs).catch(() => { })
}, 300)
const debouncedSaveExportTitle = debounce((title: string) => {
  saveUIState('exportTitle', title).catch(() => { })
}, 300)
const debouncedSaveExportSubtitle = debounce((subtitle: string) => {
  saveUIState('exportSubtitle', subtitle).catch(() => { })
}, 300)
const debouncedSaveAnnotations = debounce((annotations: AppState['annotations']) => {
  saveUIState('annotations', annotations).catch(() => { })
}, 300)
const debouncedSaveArrows = debounce((arrows: AppState['arrows']) => {
  saveUIState('arrows', arrows).catch(() => { })
}, 300)

function cancelAllDebouncedSaves(): void {
  debouncedSaveCanvasWidgets.cancel()
  debouncedSaveWidgetConfigs.cancel()
  debouncedSaveExportTitle.cancel()
  debouncedSaveExportSubtitle.cancel()
  debouncedSaveAnnotations.cancel()
  debouncedSaveArrows.cancel()
}

// ──────────────────────────────────────────
// Types
// ──────────────────────────────────────────
export type AdminLevel = 'province' | 'district' | 'subdistrict'
export type DisplayMode = 'choropleth' | 'bubble' | 'heatmap' | 'points'
export type IngestionMode = 'admin_static' | 'admin_dynamic' | 'coord_static' | 'coord_dynamic'
export type ColorPalette = 'YlOrRd' | 'Blues' | 'Greens' | 'Reds' | 'YlGnBu' | 'Spectral' | 'GnYlRd' | 'Spectrum' | 'Custom'
export interface CanvasWidget {
  id: string
  type: 'map' | 'chart' | 'title' | 'legend' | 'logo'
  x: number // percent
  y: number // percent
  w: number // percent
  h: number // percent
  zIndex: number
}

export interface CanvasSettings {
  aspectRatio: '16:9' | '4:3' | 'A4-landscape'
  theme: 'dark' | 'light'
  transparentBg?: boolean
  colorScaleMode?: 'shared-canvas' | 'per-map'
}

export const MAX_EXPORT_MAPS = 4
export const MAX_EXPORT_CHARTS = 4
export const MAX_EXPORT_LEGENDS = 4
export const MAX_EXPORT_TITLES = 6

// ── Widget-specific visual configs (export-only styling) ──
export interface MapWidgetConfig {
  type: 'map'
  showLabelCallouts: boolean
  labelFontSize: number
  labelColor: string
  bgColor?: string
  bgOpacity?: number
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  boxShadow?: 'none' | 'sm' | 'md' | 'lg' | 'xl'
  isLocked?: boolean
  lockAspectRatio?: boolean
  customScope?: Scope | null
  showBaseMap?: boolean
}

export interface ChartWidgetConfig {
  type: 'chart'
  chartType: 'bar' | 'line' | 'area'
  cumulativeMode?: 'cumulative' | 'interval'
  barColor: string
  barActiveColor: string
  peakColor: string
  showGrid: boolean
  showMaxMarker: boolean
  showNowMarker: boolean
  xAxisLabel: string
  yAxisLabel: string
  fontSize: number
  paddingLeft?: number
  paddingBottom?: number
  paddingTop?: number
  gridColor?: string
  borderColor?: string
  borderWidth?: number
  bgColor?: string
  bgOpacity?: number
  textColor?: string
  chartTitle?: string
  chartTitleColor?: string
  chartTitleFontSize?: number
  dataSourceMode?: 'auto-canvas' | 'linked-map' | 'custom-areas' | 'global'
  linkedMapId?: string | null
  customAreas?: ScopeItem[]
  compareMode?: 'compare' | 'combined'
  seriesColors?: Record<string, string>
  maxLabelFormat?: 'label' | 'label-value'
  legendPosition?: 'top' | 'bottom' | 'left' | 'right' | 'inside-top-left' | 'inside-top-right' | 'hidden'
  legendAlign?: 'left' | 'center' | 'right'
}

export interface TitleWidgetConfig {
  type: 'title'
  customTitle?: string
  customSubtitle?: string
  titleFontSize: number
  titleColor: string
  titleFontWeight: 'normal' | 'bold'
  subtitleFontSize: number
  subtitleColor: string
  subtitleFontWeight: 'normal' | 'bold'
  subtitleAlign: 'left' | 'center' | 'right'
  bgColor: string
  bgOpacity: number
  borderColor: string
  borderWidth: number
  borderRadius: number
  showLogo: boolean
  showPeriodMeta: boolean
  align: 'left' | 'center' | 'right'
}

export interface LegendWidgetConfig {
  type: 'legend'
  orientation: 'vertical' | 'horizontal'
  swatch: 'square' | 'circle' | 'line'
  customTitle: string
  titleFontSize?: number
  titleColor?: string
  titleFontWeight?: 'normal' | 'bold'
  labelFontSize: number
  labelColor: string
  customLabels?: Record<number, string>
  customBands?: Array<{ color: string; label: string }>
  bgColor: string
  bgOpacity: number
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  dataSourceMode?: 'auto-canvas' | 'linked-map'
  linkedMapId?: string | null
}

export interface LogoWidgetConfig {
  type: 'logo'
  imageUrl?: string
  objectFit?: 'contain' | 'cover'
  opacity: number
  bgColor?: string
  bgOpacity?: number
  padding?: number
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  dataSourceMode?: 'auto-canvas' | 'linked-map'
  linkedMapId?: string | null
}

export type WidgetConfig = MapWidgetConfig | ChartWidgetConfig | TitleWidgetConfig | LegendWidgetConfig | LogoWidgetConfig

export const DEFAULT_WIDGET_CONFIGS: {
  map: MapWidgetConfig
  chart: ChartWidgetConfig
  title: TitleWidgetConfig
  legend: LegendWidgetConfig
  logo: LogoWidgetConfig
} = {
  map: {
    type: 'map',
    showLabelCallouts: true,
    labelFontSize: 10,
    labelColor: '#ffffff',
    bgColor: '#0f172a',
    bgOpacity: 0,
    borderColor: '#334155',
    borderWidth: 0,
    borderRadius: 12,
    boxShadow: 'none',
    isLocked: true,
    lockAspectRatio: false,
  },
  chart: {
    type: 'chart',
    chartType: 'bar',
    barColor: '#3b82f6',
    barActiveColor: '#f59e0b',
    peakColor: '#ef4444',
    showGrid: true,
    showMaxMarker: true,
    showNowMarker: true,
    xAxisLabel: '',
    yAxisLabel: 'จำนวนราย',
    fontSize: 9,
    paddingLeft: 60,
    paddingBottom: 80,
  },
  title: {
    type: 'title',
    titleFontSize: 13,
    titleColor: '#f1f5f9',
    titleFontWeight: 'bold',
    subtitleFontSize: 9,
    subtitleColor: '#94a3b8',
    subtitleFontWeight: 'normal',
    subtitleAlign: 'left',
    bgColor: '#0f172a',
    bgOpacity: 0,
    borderColor: '#334155',
    borderWidth: 0,
    borderRadius: 8,
    showLogo: false,
    showPeriodMeta: true,
    align: 'left',
  },
  legend: {
    type: 'legend',
    orientation: 'vertical',
    customTitle: 'คำอธิบายสัญลักษณ์',
    labelFontSize: 10,
    labelColor: '#e2e8f0',
    bgColor: '#0f172a',
    bgOpacity: 0.85,
    swatch: 'square',
  },
  logo: {
    type: 'logo',
    objectFit: 'contain',
    opacity: 1,
    bgColor: 'transparent',
    bgOpacity: 0,
    padding: 8,
    borderRadius: 8,
  },
}

import type {
  DataKeys, Scope, ScopeItem, PeriodBucket, SubdistrictCounts, DistrictData, ProvinceData,
  DateDictionary, DatasetMeta, GlobalStats, StatsRecord
} from '../types'

export type {
  DataKeys, Scope, ScopeItem, PeriodBucket, SubdistrictCounts, DistrictData, ProvinceData,
  DateDictionary, DatasetMeta, GlobalStats, StatsRecord, LabelLevel
}
export {
  AREA_COMPARE_PALETTE,
  makeScopeItemId,
  getActiveScopeItems,
  formatScopeItemLabel,
  getNextScopeColor,
}

// ──────────────────────────────────────────
// Store Definition
// ──────────────────────────────────────────
export interface PendingImport {
  fileName: string
  rows: Record<string, unknown>[]
  columns: string[]
  guessedMapping: Partial<DataKeys>
  sheetNames: string[]
  fileBytes?: Uint8Array
  inferredFlow: 'static' | 'dynamic' | 'linelist'
  inferredDynamicLayout: 'wide' | 'long'
}

export interface AppState {
  datasets: DatasetMeta[]
  activeDatasetId: string | null
  rawRows: Record<string, unknown>[]
  dataKeys: DataKeys
  ingestionMode: IngestionMode
  dictionary: DateDictionary
  periods: PeriodBucket[]
  groupingMode: DateMode
  currentStep: number
  timelineStartKey: string | null
  timelineEndKey: string | null
  isPlaying: boolean
  playSpeed: number
  adminLevel: AdminLevel
  scope: Scope
  displayMode: DisplayMode
  palette: ColorPalette
  isCumulative: boolean
  epiCurveMode: 'cumulative' | 'interval'
  epiCompareMode: 'combined' | 'compare'
  scaleStatsToRange: boolean
  cropChartToRange: boolean
  showZeroAreas: boolean
  mapReady: boolean
  isMappingOpen: boolean
  isWidgetInspectorOpen: boolean
  isCompareModalOpen: boolean
  compareModalMode: 'time' | 'areas'
  globalStats: GlobalStats | null
  globalBreaks: number[]
  isBreaksCustomized: boolean
  breaksStart: number
  showLegendZeroRow: boolean
  setGlobalBreaks: (breaks: number[], isCustom?: boolean) => void
  numClasses: number
  customColors: string[]
  setNumClasses: (n: number) => void
  setCustomColors: (colors: string[]) => void
  isLoading: boolean
  loadingMsg: string
  notification: { type: 'info' | 'success' | 'error' | 'warning'; msg: string } | null
  selectedPeriods: Set<string>
  lastClickedPeriod: string | null
  colorMode: 'value' | 'custom'
  mappingModalTab: 'upload' | 'mapping'
  pendingImport: PendingImport | null
  geoMode: 'admin' | 'coordinate'
  pointStyle: 'cluster' | 'heatmap' | 'proportional'
  pointColor: string
  pointColorStrategy: 'value' | 'single'
  kdeKernel: 'quartic' | 'gaussian'
  kdeBandwidthMode: 'auto' | 'manual'
  kdeBandwidthKm: number
  kdeScaleMode: 'global' | 'per-frame'
  kdeWeighted: boolean
  kdeClipToScope: boolean
  kdeOpacity: number
  kdeShowPoints: boolean
  kdePointColor: string
  pointCategoryVisual: 'color' | 'shape' | 'both'
  pointCategoryStyles: Record<string, { color?: string; shape?: PointShape }>
  pointSize: number
  bubbleScale: number
  pointRadiusBuffer: number
  baseMapStyle: 'dark' | 'street' | 'satellite'
  showBoundaries: boolean
  showBaseMap: boolean
  showBorders: boolean
  isZenMode: boolean
  theme: 'dark' | 'light' | 'system'
  language: 'th' | 'en'
  yearFormat: 'be' | 'ce'
  setYearFormat: (v: 'be' | 'ce') => void
  exportTitle: string
  exportSubtitle: string
  watermarkPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  legendPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  logoUrl: string | null
  logoPlacement: 'watermark' | 'center-bg'
  logoOpacity: number
  annotations: { id: string; text: string; x: number; y: number; color: string; fontSize: number }[]
  arrows: { id: string; x1: number; y1: number; x2: number; y2: number; color: string; strokeWidth: number }[]
  includeEpiCurve: boolean

  // ── Persistence Settings ──
  retentionDays: number | null  // null = ไม่หมดอายุ
  storageUsageBytes: number

  // ── Automatic Label & Callout Customization ──
  mapLabelSource: 'none' | 'name' | 'value' | 'name-value' | 'custom-column'
  mapLabelColumn: string
  mapLabelLimit: 'all' | 'top-5' | 'top-10' | 'top-20' | 'threshold'
  mapLabelThreshold: number
  mapLabelTopPerArea: boolean
  mapLabelAvoidOverlap: boolean
  mapLabelNameLevel: 'default' | 'province' | 'district'
  mapLabelLevels: LabelLevel[]
  labelCallouts: Record<string, {
    id: string
    areaName: string
    value: number
    dx: number
    dy: number
    isCustomized: boolean
    style: Partial<{
      fontSize: number
      color: string
      bgColor: string
      bgOpacity: number
      borderColor: string
      borderWidth: number
      borderStyle: 'solid' | 'dashed' | 'dotted'
      borderRadius: number
      lineWidth: number
      lineColor: string
      lineStyle: 'solid' | 'dashed' | 'dotted'
      markerType: 'dot' | 'arrow' | 'none'
      textStrokeColor: string
      textStrokeWidth: number
    }>
  }>
  globalLabelStyle: {
    fontSize: number
    color: string
    bgColor: string
    bgOpacity: number
    borderColor: string
    borderWidth: number
    borderStyle: 'solid' | 'dashed' | 'dotted'
    borderRadius: number
    lineWidth: number
    lineColor: string
    lineStyle: 'solid' | 'dashed' | 'dotted'
    markerType: 'dot' | 'arrow' | 'none'
    textStrokeColor: string
    textStrokeWidth: number
  }
  selectedLabelId: string | null
  showLocationPrefix: boolean

  // ── Canvas Artboard Compositor States ──
  canvasWidgets: CanvasWidget[]
  canvasSettings: CanvasSettings
  selectedWidgetId: string | null
  widgetConfigs: Record<string, WidgetConfig>
  mapVersion: number
}

export interface AppActions {
  setRawRows: (rows: Record<string, unknown>[], meta: Omit<DatasetMeta, 'id'> & { id?: string; ingestionMode?: IngestionMode }) => void
  setDataKeys: (keys: Partial<DataKeys>) => void
  setDictionary: (dict: DateDictionary) => void
  setPeriods: (p: PeriodBucket[]) => void
  clearStats: () => void
  setGroupingMode: (m: DateMode) => void
  setCurrentStep: (s: number) => void
  setIsPlaying: (v: boolean) => void
  setTimelineStartKey: (key: string | null) => void
  setTimelineEndKey: (key: string | null) => void
  nextStep: () => void
  prevStep: () => void
  setAdminLevel: (l: AdminLevel) => void
  setScope: (s: Partial<Scope>) => void
  addScopeArea: (item: Omit<ScopeItem, 'id' | 'color'>) => void
  removeScopeArea: (id: string) => void
  setScopeAreas: (items: ScopeItem[]) => void
  clearScopeAreas: () => void
  setDisplayMode: (m: DisplayMode) => void
  setPalette: (p: ColorPalette) => void
  setIsCumulative: (v: boolean) => void
  setEpiCurveMode: (mode: 'cumulative' | 'interval') => void
  setEpiCompareMode: (mode: 'combined' | 'compare') => void
  openCompareModal: (mode?: 'time' | 'areas') => void
  closeCompareModal: () => void
  setScaleStatsToRange: (v: boolean) => void
  setCropChartToRange: (v: boolean) => void
  setIngestionMode: (m: IngestionMode) => void
  setIsMappingOpen: (v: boolean) => void
  setMapReady: (v: boolean) => void
  setLoading: (loading: boolean, msg?: string) => void
  notify: (type: 'info' | 'success' | 'error' | 'warning', msg: string) => void
  clearNotification: () => void
  syncStats: () => void
  resetBreaks: () => void
  setBreaksStart: (val: number) => void
  setShowLegendZeroRow: (show: boolean) => void
  getCurrentPeriodData: () => Record<string, ProvinceData> | null
  togglePeriodSelection: (key: string, isShift: boolean) => void
  clearPeriodSelection: () => void
  setSelectedPeriods: (keys: Set<string>) => void
  setColorMode: (mode: 'value' | 'custom') => void
  setMappingModalTab: (tab: 'upload' | 'mapping') => void
  setPendingImport: (pending: PendingImport | null) => void
  setGeoMode: (mode: 'admin' | 'coordinate') => void
  setPointStyle: (style: 'cluster' | 'heatmap' | 'proportional') => void
  setPointColor: (color: string) => void
  setPointColorStrategy: (strategy: 'value' | 'single') => void
  setKdeKernel: (kernel: 'quartic' | 'gaussian') => void
  setKdeBandwidthMode: (mode: 'auto' | 'manual') => void
  setKdeBandwidthKm: (km: number) => void
  setKdeScaleMode: (mode: 'global' | 'per-frame') => void
  setKdeWeighted: (weighted: boolean) => void
  setKdeClipToScope: (clip: boolean) => void
  setKdeOpacity: (opacity: number) => void
  setKdeShowPoints: (show: boolean) => void
  setKdePointColor: (color: string) => void
  setPointCategoryVisual: (mode: 'color' | 'shape' | 'both') => void
  setPointCategoryStyle: (category: string, patch: { color?: string; shape?: PointShape }) => void
  resetPointCategoryStyles: () => void
  setPointSize: (size: number) => void
  setBubbleScale: (scale: number) => void
  setPointRadiusBuffer: (radius: number) => void
  setBaseMapStyle: (style: 'dark' | 'street' | 'satellite') => void
  setShowBoundaries: (show: boolean) => void
  setShowBaseMap: (show: boolean) => void
  setShowBorders: (show: boolean) => void
  setShowZeroAreas: (show: boolean) => void
  setIsZenMode: (v: boolean) => void
  setExportTitle: (t: string) => void
  setExportSubtitle: (s: string) => void
  setWatermarkPosition: (pos: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right') => void
  setLegendPosition: (pos: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right') => void
  setLogoUrl: (url: string | null) => void
  setLogoPlacement: (placement: 'watermark' | 'center-bg') => void
  setLogoOpacity: (opacity: number) => void
  setAnnotations: (ann: { id: string; text: string; x: number; y: number; color: string; fontSize: number }[]) => void
  setArrows: (arr: { id: string; x1: number; y1: number; x2: number; y2: number; color: string; strokeWidth: number }[]) => void
  setIncludeEpiCurve: (v: boolean) => void
  setRetentionDays: (days: number | null) => void
  setTheme: (theme: 'dark' | 'light' | 'system') => void
  setLanguage: (lang: 'th' | 'en') => void
  setYearFormat: (v: 'be' | 'ce') => void
  hydrateFromDB: () => Promise<void>
  clearAllData: () => Promise<void>
  clearAllDatasets: () => Promise<void>
  refreshStorageUsage: () => Promise<void>
  loadDatasetById: (id: string) => Promise<void>
  deleteDatasetById: (id: string) => Promise<void>
  setMapLabelSource: (source: 'none' | 'name' | 'value' | 'name-value' | 'custom-column') => void
  setMapLabelColumn: (col: string) => void
  setMapLabelLimit: (limit: 'all' | 'top-5' | 'top-10' | 'top-20' | 'threshold') => void
  setMapLabelThreshold: (val: number) => void
  setMapLabelTopPerArea: (perArea: boolean) => void
  setMapLabelAvoidOverlap: (avoid: boolean) => void
  setMapLabelNameLevel: (level: 'default' | 'province' | 'district') => void
  setMapLabelLevels: (levels: LabelLevel[]) => void
  toggleMapLabelLevel: (level: LabelLevel) => void
  updateLabelOffset: (id: string, dx: number, dy: number) => void
  updateLabelStyle: (id: string, style: Partial<{
    fontSize: number
    color: string
    bgColor: string
    bgOpacity: number
    borderColor: string
    borderWidth: number
    borderStyle: 'solid' | 'dashed' | 'dotted'
    borderRadius: number
    lineWidth: number
    lineColor: string
    lineStyle: 'solid' | 'dashed' | 'dotted'
    markerType: 'dot' | 'arrow' | 'none'
    textStrokeColor: string
    textStrokeWidth: number
  }>) => void
  updateGlobalLabelStyle: (style: Partial<{
    fontSize: number
    color: string
    bgColor: string
    bgOpacity: number
    borderColor: string
    borderWidth: number
    borderStyle: 'solid' | 'dashed' | 'dotted'
    borderRadius: number
    lineWidth: number
    lineColor: string
    lineStyle: 'solid' | 'dashed' | 'dotted'
    markerType: 'dot' | 'arrow' | 'none'
    textStrokeColor: string
    textStrokeWidth: number
  }>) => void
  resetLabelOffset: (id: string) => void
  setSelectedLabelId: (id: string | null) => void
  setShowLocationPrefix: (show: boolean) => void
  addCanvasWidget: (type: 'map' | 'chart' | 'title' | 'legend' | 'logo') => void
  deleteCanvasWidget: (id: string) => void
  updateWidgetGeometry: (id: string, x: number, y: number, w: number, h: number) => void
  setSelectedWidgetId: (id: string | null) => void
  setIsWidgetInspectorOpen: (isOpen: boolean) => void
  setCanvasSettings: (settings: Partial<CanvasSettings>) => void
  loadCanvasTemplate: (template: 'blank' | 'standard' | 'split') => void
  bringWidgetToFront: (id: string) => void
  sendWidgetToBack: (id: string) => void
  bringWidgetForward: (id: string) => void
  sendWidgetBackward: (id: string) => void
  setWidgetConfig: (id: string, patch: Partial<WidgetConfig>) => void
  getWidgetConfig: <T extends WidgetConfig>(id: string) => T | null
  applyMapSettingsToAll: (patch: Partial<Pick<MapWidgetConfig, 'showBaseMap' | 'showLabelCallouts' | 'borderRadius' | 'borderWidth' | 'borderColor' | 'boxShadow' | 'isLocked' | 'lockAspectRatio'>>) => void
  recalculateBreaksFromExportMaps: () => void
  generatePerMapLegends: () => void
  incrementMapVersion: () => void
}

function buildMapLegendTitle(
  mapCfg: MapWidgetConfig | undefined,
  globalScope: Scope,
  fallbackIndex: number,
  language: 'th' | 'en'
): string {
  const mScope = mapCfg?.customScope ?? globalScope
  const items = getActiveScopeItems(mScope)
  if (items.length === 1) {
    return formatScopeItemLabel(items[0], language)
  }
  return language === 'en' ? `Legend #${fallbackIndex + 1}` : `คำอธิบายสี #${fallbackIndex + 1}`
}

const reorderWidgets = (widgets: CanvasWidget[], id: string, action: 'front' | 'back' | 'forward' | 'backward'): CanvasWidget[] => {
  const sorted = [...widgets].sort((a, b) => a.zIndex - b.zIndex)
  const idx = sorted.findIndex(w => w.id === id)
  if (idx === -1) return widgets

  if (action === 'front') {
    const [target] = sorted.splice(idx, 1)
    sorted.push(target)
  } else if (action === 'back') {
    const [target] = sorted.splice(idx, 1)
    sorted.unshift(target)
  } else if (action === 'forward') {
    if (idx < sorted.length - 1) {
      const temp = sorted[idx]
      sorted[idx] = sorted[idx + 1]
      sorted[idx + 1] = temp
    }
  } else if (action === 'backward') {
    if (idx > 0) {
      const temp = sorted[idx]
      sorted[idx] = sorted[idx - 1]
      sorted[idx - 1] = temp
    }
  }

  return sorted.map((w, index) => ({ ...w, zIndex: index + 1 }))
}

const DEFAULT_KEYS: DataKeys = {
  date: '', province: '', district: '', subdistrict: '',
  lat: '', lng: '', value: '', color: ''
}

function detectCoordVisualSettings(rows: Record<string, unknown>[], keys: DataKeys, ingestionMode?: IngestionMode) {
  const hasValCol = !!keys.value
  const geoCols = new Set([keys.province, keys.district, keys.subdistrict, keys.lat, keys.lng, keys.color, keys.value].filter(Boolean))
  const isStaticMode = ingestionMode === 'admin_static' || ingestionMode === 'coord_static'
  const isWide = !isStaticMode && !keys.date && rows.length > 0 && Object.keys(rows[0]).some(c => !geoCols.has(c) && isValidWideTimeHeader(c))
  const hasNumeric = hasValCol || isWide
  const hasNonHexCat = !!keys.color && rows.some(r => {
    const v = String(r[keys.color] ?? '').trim()
    return !!v && !isExplicitCssColor(v)
  })
  return { hasNumeric, hasNonHexCat }
}

const DEFAULT_SCOPE: Scope = {
  region: 'all', province: 'all', district: 'all', subdistrict: 'all'
}

const buildScopedStatsPatch = (
  state: AppState,
  targetScope: Scope,
  forceRecalcBreaks: boolean
): Partial<AppState> | null => {
  const {
    dictionary, periods, adminLevel, isCumulative, selectedPeriods, geoMode, rawRows, dataKeys, groupingMode,
    scaleStatsToRange, timelineStartKey, timelineEndKey, isBreaksCustomized, numClasses,
  } = state
  const hasDict = Object.keys(dictionary).length > 0
  const hasCoords = geoMode === 'coordinate' && rawRows.length > 0
  if (!periods.length || (!hasDict && !hasCoords)) return null

  let periodsToCalculate = periods
  const effectiveCumulative = isCumulative || (selectedPeriods ? selectedPeriods.size > 1 : false)
  if (selectedPeriods && selectedPeriods.size > 0) {
    periodsToCalculate = periods.filter(p => selectedPeriods.has(p.key))
  } else if (scaleStatsToRange) {
    const startIdx = timelineStartKey ? periods.findIndex(p => p.key === timelineStartKey) : 0
    const endIdx = timelineEndKey ? periods.findIndex(p => p.key === timelineEndKey) : periods.length - 1
    let clampedStart = startIdx === -1 ? 0 : startIdx
    let clampedEnd = endIdx === -1 ? periods.length - 1 : endIdx
    if (clampedStart > clampedEnd) {
      const tmp = clampedStart
      clampedStart = clampedEnd
      clampedEnd = tmp
    }
    periodsToCalculate = periods.slice(clampedStart, clampedEnd + 1)
  } else if (isCumulative && timelineStartKey) {
    const startIdx = periods.findIndex(p => p.key === timelineStartKey)
    if (startIdx > 0) {
      periodsToCalculate = periods.slice(startIdx)
    }
  }

  if (periodsToCalculate.length === 0) return null

  const results = calculateGlobalStats(
    dictionary,
    periodsToCalculate,
    adminLevel,
    targetScope,
    effectiveCumulative,
    geoMode,
    rawRows,
    dataKeys,
    groupingMode
  )
  if (!results) return null

  const nextState: Partial<AppState> = {
    globalStats: {
      max: results.max,
      min: results.min,
      mean: results.mean,
      median: results.median,
      p25: results.p25,
      p75: results.p75,
      count: results.count,
      sum: results.sum,
      peak: results.peak,
    },
  }
  if (forceRecalcBreaks || !isBreaksCustomized) {
    nextState.globalBreaks = calcBreaks(results.allValues, numClasses)
    if (forceRecalcBreaks) nextState.isBreaksCustomized = false
  }
  return nextState
}

// Debounced syncStats — created once at module level (shared across all store calls)
// ป้องกัน calculateGlobalStats() ถูกเรียกซ้ำเมื่อ user เปลี่ยน setting หลายอย่างติดต่อกัน
let _debouncedSyncStats: Debounced<() => void> | null = null
let _datasetLoadSeq = 0
let _loadingDatasetId: string | null = null
let _widgetIdSeq = 0
function getDebouncedSyncStats(syncFn: () => void) {
  if (!_debouncedSyncStats) {
    _debouncedSyncStats = debounce(syncFn, 120)
  }
  return _debouncedSyncStats
}

export const useAppStore = create<AppState & AppActions>((set, get) => ({
  datasets: [],
  activeDatasetId: null,
  rawRows: [],
  dataKeys: DEFAULT_KEYS,
  ingestionMode: 'admin_dynamic',
  dictionary: {},
  periods: [],
  groupingMode: 'weekly',
  currentStep: 0,
  timelineStartKey: null,
  timelineEndKey: null,
  isPlaying: false,
  playSpeed: 800,
  adminLevel: 'district',
  scope: DEFAULT_SCOPE,
  displayMode: 'choropleth',
  palette: 'YlOrRd',
  numClasses: 5,
  customColors: ['#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
  isCumulative: false,
  epiCurveMode: 'cumulative',
  epiCompareMode: 'compare',
  scaleStatsToRange: false,
  cropChartToRange: false,
  showZeroAreas: true,
  mapReady: false,
  mapVersion: 0,
  isMappingOpen: false,
  isWidgetInspectorOpen: false,
  isCompareModalOpen: false,
  compareModalMode: 'time',
  theme: 'dark',
  language: 'th',
  yearFormat: 'ce',
  globalStats: null,
  globalBreaks: [],
  isBreaksCustomized: false,
  breaksStart: 1,
  showLegendZeroRow: false,
  isLoading: false,
  loadingMsg: '',
  notification: null,
  selectedPeriods: new Set<string>(),
  lastClickedPeriod: null,
  colorMode: 'value',
  mappingModalTab: 'upload',
  pendingImport: null,
  geoMode: 'admin',
  pointStyle: 'cluster',
  pointColor: '#3b82f6',
  pointColorStrategy: 'value',
  kdeKernel: 'quartic',
  kdeBandwidthMode: 'auto',
  kdeBandwidthKm: 5,
  kdeScaleMode: 'global',
  kdeWeighted: true,
  kdeClipToScope: false,
  kdeOpacity: 0.75,
  kdeShowPoints: true,
  kdePointColor: '#ffffff',
  pointCategoryVisual: 'both',
  pointCategoryStyles: {},
  pointSize: 7,
  bubbleScale: 1.0,
  pointRadiusBuffer: 0,
  baseMapStyle: 'dark',
  showBoundaries: true,
  showBaseMap: true,
  showBorders: true,
  isZenMode: false,
  exportTitle: 'สรุปสถานการณ์การระบาดสะสม',
  exportSubtitle: '',
  watermarkPosition: 'top-left',
  legendPosition: 'bottom-right',
  logoUrl: null,
  logoPlacement: 'watermark',
  logoOpacity: 0.15,
  annotations: [],
  arrows: [],
  includeEpiCurve: false,
  retentionDays: null,
  storageUsageBytes: 0,
  mapLabelSource: 'none',
  mapLabelColumn: '',
  mapLabelLimit: 'all',
  mapLabelThreshold: 1,
  mapLabelTopPerArea: true,
  mapLabelAvoidOverlap: true,
  mapLabelNameLevel: 'default',
  mapLabelLevels: [],
  labelCallouts: {},
  globalLabelStyle: {
    fontSize: 10,
    color: '#ffffff',
    bgColor: '#0f172a',
    bgOpacity: 0.85,
    borderColor: '#475569',
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: 4,
    lineWidth: 1.5,
    lineColor: '#f1f5f9',
    lineStyle: 'dashed',
    markerType: 'dot',
    textStrokeColor: '#000000',
    textStrokeWidth: 1.5
  },
  selectedLabelId: null,
  showLocationPrefix: true,
  canvasWidgets: [],
  canvasSettings: {
    aspectRatio: '16:9',
    theme: 'dark',
    transparentBg: false,
    colorScaleMode: 'shared-canvas',
  },
  selectedWidgetId: null,
  widgetConfigs: {},

  syncStats: () => {
    _debouncedSyncStats?.cancel()
    const state = get()
    const nextState = buildScopedStatsPatch(state, state.scope, false)
    if (nextState) {
      set(nextState)
    } else {
      set(s => ({
        globalStats: null,
        globalBreaks: s.isBreaksCustomized ? s.globalBreaks : []
      }))
    }
  },

  setRawRows: (rows, meta) => {
    const seq = ++_datasetLoadSeq
    _debouncedSyncStats?.cancel()
    clearScopeCheckCache()
    clearCumulativeCache()
    clearKdeCache()
    const id = meta.id || crypto.randomUUID()
    const loadedAt = new Date()
    const currentIngestionMode = meta.ingestionMode || get().ingestionMode
    const sheetNames = (meta as any).sheetNames as string[] | undefined
    const hasMultiSheets = (sheetNames?.length ?? 0) > 1
    const persistedFileBytes = hasMultiSheets ? (meta as any).fileBytes : undefined
    const newMeta: DatasetMeta = {
      id,
      fileName: meta.fileName,
      rowCount: meta.rowCount,
      keys: meta.keys,
      loadedAt,
      flowType: meta.flowType,
      fileBytes: persistedFileBytes,
      sheetNames,
      selectedSheet: (meta as any).selectedSheet,
    }
    set(s => {
      const idx = s.datasets.findIndex(d => d.id === id)
      const next = [...s.datasets]
      if (idx !== -1) {
        next[idx] = newMeta
      } else {
        next.push(newMeta)
      }
      return {
        rawRows: rows,
        datasets: next,
        activeDatasetId: id,
        ingestionMode: currentIngestionMode,
        isBreaksCustomized: false,
        breaksStart: 1,
        pointCategoryStyles: {},
        labelCallouts: {},
        selectedLabelId: null,
      }
    })
    // Persist to IndexedDB (บันทึก activeDatasetId ต่อเมื่อเขียนลง DB สำเร็จและยังเป็นโหลดล่าสุดเท่านั้น)
    const { retentionDays } = get()
    saveDatasetWithStatus(id, rows, {
      fileName: meta.fileName,
      rowCount: meta.rowCount,
      keys: meta.keys,
      ingestionMode: currentIngestionMode,
      loadedAt,
      flowType: meta.flowType,
      fileBytes: persistedFileBytes,
      sheetNames,
      selectedSheet: (meta as any).selectedSheet,
    }, retentionDays)
      .then((saved) => {
        if (saved && seq === _datasetLoadSeq && get().activeDatasetId === id) {
          return saveUIState('activeDatasetId', id)
        }
      })
      .catch(logger.warn)
      .finally(() => {
        get().refreshStorageUsage()
      })
  },

  setDataKeys: (keys) => {
    clearKdeCache()
    set(s => ({ dataKeys: { ...s.dataKeys, ...keys } }))
  },
  setDictionary: (dict) => set({ dictionary: dict }),
  setPeriods: (p) => {
    clearKdeCache()
    set({
      periods: p,
      currentStep: 0,
      timelineStartKey: null,
      timelineEndKey: null,
      selectedPeriods: new Set<string>(),
      lastClickedPeriod: null,
      isPlaying: false,
    })
    get().syncStats()
  },
  clearStats: () => {
    _debouncedSyncStats?.cancel()
    set({ globalStats: null, globalBreaks: [] })
  },
  setGlobalBreaks: (breaks, isCustom = true) => set({ globalBreaks: breaks, isBreaksCustomized: isCustom }),
  resetBreaks: () => {
    set({ isBreaksCustomized: false, breaksStart: 1 })
    get().syncStats()
  },
  setBreaksStart: (val) => set({ breaksStart: val, isBreaksCustomized: true }),
  setShowLegendZeroRow: (show) => set({ showLegendZeroRow: show }),
  setNumClasses: (n) => {
    const isCustom = get().isBreaksCustomized
    if (isCustom) {
      const oldBreaks = get().globalBreaks
      const targetLength = n - 1
      let nextBreaks = [...oldBreaks]

      if (targetLength < nextBreaks.length) {
        nextBreaks = nextBreaks.slice(0, targetLength)
      } else if (targetLength > nextBreaks.length) {
        let lastVal = nextBreaks.length > 0 ? nextBreaks[nextBreaks.length - 1] : 10
        let step = 10
        if (oldBreaks.length >= 2) {
          step = oldBreaks[oldBreaks.length - 1] - oldBreaks[oldBreaks.length - 2]
          if (step <= 0) step = 10
        } else if (oldBreaks.length === 1) {
          step = oldBreaks[0] > 0 ? oldBreaks[0] : 10
        }

        let decimalPlaces = 0
        oldBreaks.forEach(v => {
          const dec = Math.min(15, getDecimalPlaces(v))
          if (dec > decimalPlaces) decimalPlaces = dec
        })

        while (nextBreaks.length < targetLength) {
          lastVal = lastVal + step
          const rounded = step >= 1e-15 ? parseFloat(lastVal.toFixed(decimalPlaces)) : lastVal
          nextBreaks.push(rounded)
        }
      }

      set({ numClasses: n, globalBreaks: nextBreaks })
    } else {
      set({ numClasses: n, isBreaksCustomized: false })
      get().syncStats()
    }
  },
  setCustomColors: (colors) => set({ customColors: colors }),

  setGroupingMode: (m) => { set({ groupingMode: m }); saveUIState('groupingMode', m).catch(() => { }) },
  setCurrentStep: (s) => set({ currentStep: s }),
  setIsPlaying: (v) => set({ isPlaying: v }),

  setTimelineStartKey: (key) => {
    set(s => {
      if (s.periods.length === 0) {
        return { timelineStartKey: key, currentStep: 0 }
      }
      const lastIdx = s.periods.length - 1
      const startIdx = key ? s.periods.findIndex(p => p.key === key) : 0
      const clampedStart = startIdx === -1 ? 0 : startIdx
      const endIdx = s.timelineEndKey ? s.periods.findIndex(p => p.key === s.timelineEndKey) : lastIdx
      let clampedEnd = endIdx === -1 ? lastIdx : endIdx
      let nextEndKey = s.timelineEndKey

      if (key && s.timelineEndKey && clampedStart > clampedEnd) {
        clampedEnd = clampedStart
        nextEndKey = key
      }

      let nextStep = s.currentStep
      if (nextStep < clampedStart) nextStep = clampedStart
      if (nextStep > clampedEnd) nextStep = clampedEnd

      return { timelineStartKey: key, timelineEndKey: nextEndKey, currentStep: nextStep }
    })
    get().syncStats()
  },

  setTimelineEndKey: (key) => {
    set(s => {
      if (s.periods.length === 0) {
        return { timelineEndKey: key, currentStep: 0 }
      }
      const lastIdx = s.periods.length - 1
      const startIdx = s.timelineStartKey ? s.periods.findIndex(p => p.key === s.timelineStartKey) : 0
      let clampedStart = startIdx === -1 ? 0 : startIdx
      const endIdx = key ? s.periods.findIndex(p => p.key === key) : lastIdx
      const clampedEnd = endIdx === -1 ? lastIdx : endIdx
      let nextStartKey = s.timelineStartKey

      if (key && s.timelineStartKey && clampedEnd < clampedStart) {
        clampedStart = clampedEnd
        nextStartKey = key
      }

      let nextStep = s.currentStep
      if (nextStep < clampedStart) nextStep = clampedStart
      if (nextStep > clampedEnd) nextStep = clampedEnd

      return { timelineStartKey: nextStartKey, timelineEndKey: key, currentStep: nextStep }
    })
    get().syncStats()
  },

  nextStep: () => set(s => {
    if (s.periods.length === 0) return { currentStep: 0 }
    const lastIdx = s.periods.length - 1
    const startIdx = s.timelineStartKey ? s.periods.findIndex(p => p.key === s.timelineStartKey) : 0
    const clampedStart = startIdx === -1 ? 0 : startIdx
    const endIdx = s.timelineEndKey ? s.periods.findIndex(p => p.key === s.timelineEndKey) : lastIdx
    const clampedEnd = endIdx === -1 ? lastIdx : endIdx

    const next = s.currentStep + 1
    if (next <= clampedEnd && next >= clampedStart) return { currentStep: next }
    return { currentStep: clampedStart }
  }),
  prevStep: () => set(s => {
    if (s.periods.length === 0) return { currentStep: 0 }
    const startIdx = s.timelineStartKey ? s.periods.findIndex(p => p.key === s.timelineStartKey) : 0
    const clampedStart = startIdx === -1 ? 0 : startIdx
    return { currentStep: Math.max(clampedStart, s.currentStep - 1) }
  }),

  setAdminLevel: (l) => {
    set({ adminLevel: l, labelCallouts: {}, selectedLabelId: null })
    saveUIState('adminLevel', l).catch(() => { })
    getDebouncedSyncStats(get().syncStats)()
  },
  setScope: (sc) => {
    clearScopeCheckCache()
    set(s => {
      if (sc.areas !== undefined) {
        const areas = sc.areas
        if (areas.length === 1) {
          const single = areas[0]
          return {
            scope: {
              region: single.region,
              province: single.province,
              district: single.district,
              subdistrict: single.subdistrict,
              areas,
            },
            labelCallouts: {},
            selectedLabelId: null,
          }
        }
        return {
          scope: {
            region: sc.region ?? 'all',
            province: sc.province ?? 'all',
            district: sc.district ?? 'all',
            subdistrict: sc.subdistrict ?? 'all',
            areas,
          },
          labelCallouts: {},
          selectedLabelId: null,
        }
      }
      return { scope: { ...s.scope, ...sc, areas: [] }, labelCallouts: {}, selectedLabelId: null }
    })
    getDebouncedSyncStats(get().syncStats)()
  },
  addScopeArea: (item) => {
    const id = makeScopeItemId(item)
    if (id === 'all') return
    clearScopeCheckCache()
    set(s => {
      const existing = getActiveScopeItems(s.scope)
      if (existing.some(a => a.id === id)) return s
      const nextItem: ScopeItem = {
        id,
        region: item.region || 'all',
        province: item.province || 'all',
        district: item.district || 'all',
        subdistrict: item.subdistrict || 'all',
        color: getNextScopeColor(existing),
      }
      const nextAreas = [...existing, nextItem]
      if (nextAreas.length === 1) {
        return {
          scope: {
            region: nextItem.region,
            province: nextItem.province,
            district: nextItem.district,
            subdistrict: nextItem.subdistrict,
            areas: nextAreas,
          },
          labelCallouts: {},
          selectedLabelId: null,
        }
      }
      return {
        scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: nextAreas },
        labelCallouts: {},
        selectedLabelId: null,
      }
    })
    getDebouncedSyncStats(get().syncStats)()
  },
  removeScopeArea: (id) => {
    clearScopeCheckCache()
    set(s => {
      const existing = getActiveScopeItems(s.scope)
      const nextAreas = existing.filter(a => a.id !== id)
      if (nextAreas.length === 1) {
        const only = nextAreas[0]
        return {
          scope: {
            region: only.region,
            province: only.province,
            district: only.district,
            subdistrict: only.subdistrict,
            areas: nextAreas,
          },
          labelCallouts: {},
          selectedLabelId: null,
        }
      }
      return {
        scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: nextAreas },
        labelCallouts: {},
        selectedLabelId: null,
      }
    })
    getDebouncedSyncStats(get().syncStats)()
  },
  setScopeAreas: (items) => {
    clearScopeCheckCache()
    const cleaned = items.filter(it => makeScopeItemId(it) !== 'all')
    set(() => {
      if (cleaned.length === 1) {
        const only = cleaned[0]
        return {
          scope: {
            region: only.region,
            province: only.province,
            district: only.district,
            subdistrict: only.subdistrict,
            areas: cleaned,
          },
          labelCallouts: {},
          selectedLabelId: null,
        }
      }
      return {
        scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: cleaned },
        labelCallouts: {},
        selectedLabelId: null,
      }
    })
    getDebouncedSyncStats(get().syncStats)()
  },
  clearScopeAreas: () => {
    clearScopeCheckCache()
    set({ scope: { ...DEFAULT_SCOPE, areas: [] }, labelCallouts: {}, selectedLabelId: null })
    getDebouncedSyncStats(get().syncStats)()
  },
  setDisplayMode: (m) => { set({ displayMode: m }); saveUIState('displayMode', m).catch(() => { }) },
  setPalette: (p) => { set({ palette: p }); saveUIState('palette', p).catch(() => { }) },
  setIsCumulative: (v) => {
    set({ isCumulative: v })
    saveUIState('isCumulative', v).catch(() => { })
    getDebouncedSyncStats(get().syncStats)()
  },
  setEpiCurveMode: (mode) => {
    set({ epiCurveMode: mode })
    saveUIState('epiCurveMode', mode).catch(() => { })
  },
  setEpiCompareMode: (mode) => {
    set({ epiCompareMode: mode })
    saveUIState('epiCompareMode', mode).catch(() => { })
  },
  openCompareModal: (mode) => {
    set(s => ({
      isCompareModalOpen: true,
      compareModalMode: mode ?? (s.periods.length <= 1 ? 'areas' : s.compareModalMode),
    }))
  },
  closeCompareModal: () => set({ isCompareModalOpen: false }),
  setScaleStatsToRange: (v) => {
    set({ scaleStatsToRange: v })
    saveUIState('scaleStatsToRange', v).catch(() => { })
    getDebouncedSyncStats(get().syncStats)()
  },
  setCropChartToRange: (v) => {
    set({ cropChartToRange: v })
    saveUIState('cropChartToRange', v).catch(() => { })
  },
  setIngestionMode: (m) => { clearKdeCache(); set({ ingestionMode: m }) },
  setIsMappingOpen: (v) => set({ isMappingOpen: v }),
  setMapReady: (v) => set({ mapReady: v }),
  setColorMode: (m) => set({ colorMode: m }),
  setMappingModalTab: (tab) => set({ mappingModalTab: tab }),
  setPendingImport: (pendingImport) => set({ pendingImport }),
  setGeoMode: (mode) => {
    const { colorMode, dataKeys, rawRows, ingestionMode } = get()
    const { hasNumeric, hasNonHexCat } = detectCoordVisualSettings(rawRows, dataKeys, ingestionMode)
    const patch: Partial<AppState> = { geoMode: mode }
    if (mode === 'admin') {
      if (colorMode === 'custom' && hasNonHexCat) {
        patch.colorMode = 'value'
      }
    } else if (mode === 'coordinate') {
      if (hasNumeric && hasNonHexCat) {
        patch.pointCategoryVisual = 'shape'
        patch.colorMode = 'value'
      } else if (dataKeys.color && !hasNumeric) {
        patch.pointCategoryVisual = 'both'
        patch.colorMode = 'custom'
      } else if (dataKeys.color) {
        patch.pointCategoryVisual = 'both'
        patch.colorMode = 'custom'
      }
    }
    set(patch)
    saveUIState('geoMode', mode).catch(() => { })
    get().syncStats()
  },
  setPointStyle: (style) => { set({ pointStyle: style }); saveUIState('pointStyle', style).catch(() => { }) },
  setPointColor: (pointColor) => { set({ pointColor }); saveUIState('pointColor', pointColor).catch(() => { }) },
  setPointColorStrategy: (pointColorStrategy) => { set({ pointColorStrategy }); saveUIState('pointColorStrategy', pointColorStrategy).catch(() => { }) },
  setKdeKernel: (kdeKernel) => { set({ kdeKernel }); saveUIState('kdeKernel', kdeKernel).catch(() => { }) },
  setKdeBandwidthMode: (kdeBandwidthMode) => { set({ kdeBandwidthMode }); saveUIState('kdeBandwidthMode', kdeBandwidthMode).catch(() => { }) },
  setKdeBandwidthKm: (km) => {
    const val = Math.max(0.5, Math.min(50, Number.isFinite(km) ? km : 5))
    set({ kdeBandwidthKm: val })
    saveUIState('kdeBandwidthKm', val).catch(() => { })
  },
  setKdeScaleMode: (kdeScaleMode) => { set({ kdeScaleMode }); saveUIState('kdeScaleMode', kdeScaleMode).catch(() => { }) },
  setKdeWeighted: (kdeWeighted) => { set({ kdeWeighted }); saveUIState('kdeWeighted', kdeWeighted).catch(() => { }) },
  setKdeClipToScope: (kdeClipToScope) => { set({ kdeClipToScope }); saveUIState('kdeClipToScope', kdeClipToScope).catch(() => { }) },
  setKdeOpacity: (opacity) => {
    const val = Math.max(0.2, Math.min(1, Number.isFinite(opacity) ? opacity : 0.75))
    set({ kdeOpacity: val })
    saveUIState('kdeOpacity', val).catch(() => { })
  },
  setKdeShowPoints: (kdeShowPoints) => { set({ kdeShowPoints }); saveUIState('kdeShowPoints', kdeShowPoints).catch(() => { }) },
  setKdePointColor: (kdePointColor) => { set({ kdePointColor }); saveUIState('kdePointColor', kdePointColor).catch(() => { }) },
  setPointCategoryVisual: (mode) => set({ pointCategoryVisual: mode }),
  setPointCategoryStyle: (category, patch) => set(s => ({
    pointCategoryStyles: {
      ...s.pointCategoryStyles,
      [category]: {
        ...s.pointCategoryStyles[category],
        ...patch,
      },
    },
  })),
  resetPointCategoryStyles: () => set({ pointCategoryStyles: {} }),
  setPointSize: (size) => set({ pointSize: size }),
  setBubbleScale: (scale) => set({ bubbleScale: scale }),
  setPointRadiusBuffer: (radius) => {
    const val = Math.max(0, Math.min(10000, Number.isFinite(radius) ? radius : 0))
    set({ pointRadiusBuffer: val })
    saveUIState('pointRadiusBuffer', val).catch(() => { })
  },
  setBaseMapStyle: (style) => set({ baseMapStyle: style }),
  setShowBoundaries: (show) => set({ showBoundaries: show }),
  setShowBaseMap: (show) => set({ showBaseMap: show }),
  setShowBorders: (show) => set({ showBorders: show }),
  setShowZeroAreas: (show) => set({ showZeroAreas: show }),
  setIsZenMode: (show) => set({ isZenMode: show }),
  setExportTitle: (exportTitle) => { set({ exportTitle }); debouncedSaveExportTitle(exportTitle) },
  setExportSubtitle: (exportSubtitle) => { set({ exportSubtitle }); debouncedSaveExportSubtitle(exportSubtitle) },
  setWatermarkPosition: (watermarkPosition) => set({ watermarkPosition }),
  setLegendPosition: (legendPosition) => set({ legendPosition }),
  setLogoUrl: (logoUrl) => set({ logoUrl }),
  setLogoPlacement: (logoPlacement) => set({ logoPlacement }),
  setLogoOpacity: (logoOpacity) => set({ logoOpacity }),
  setAnnotations: (annotations) => { set({ annotations }); debouncedSaveAnnotations(annotations) },
  setArrows: (arrows) => { set({ arrows }); debouncedSaveArrows(arrows) },
  setIncludeEpiCurve: (includeEpiCurve) => set({ includeEpiCurve }),

  setRetentionDays: (retentionDays) => {
    set({ retentionDays })
    saveUIState('retentionDays', retentionDays).catch(() => { })
  },
  setTheme: (theme) => {
    saveUIState('theme', theme).catch(() => { })

    // Sync export canvas theme when UI theme changes
    const isSystemDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    const canvasTheme = theme === 'system'
      ? (isSystemDark ? 'dark' : 'light')
      : theme

    set(state => {
      const next = { ...state.canvasSettings, theme: canvasTheme }
      saveUIState('canvasSettings', next).catch(() => { })
      return { theme, canvasSettings: next }
    })
  },
  setLanguage: (language) => {
    saveUIState('language', language).catch(() => { })
    const { periods, groupingMode, yearFormat, ingestionMode, dataKeys, exportTitle, widgetConfigs } = get()
    const isWide = (ingestionMode === 'admin_dynamic' || ingestionMode === 'coord_dynamic') && !dataKeys.date
    const patch: Partial<AppState> = { language }
    if (periods.length > 0) {
      patch.periods = relabelPeriods(periods, groupingMode, yearFormat, language, isWide)
    }
    if (language === 'en' && exportTitle === 'สรุปสถานการณ์การระบาดสะสม') {
      patch.exportTitle = 'Cumulative Outbreak Summary'
      debouncedSaveExportTitle.cancel()
      saveUIState('exportTitle', patch.exportTitle).catch(() => { })
    } else if (language === 'th' && exportTitle === 'Cumulative Outbreak Summary') {
      patch.exportTitle = 'สรุปสถานการณ์การระบาดสะสม'
      debouncedSaveExportTitle.cancel()
      saveUIState('exportTitle', patch.exportTitle).catch(() => { })
    }
    let configsChanged = false
    const nextConfigs: Record<string, WidgetConfig> = { ...widgetConfigs }
    for (const [id, cfg] of Object.entries(widgetConfigs)) {
      if (cfg.type === 'chart') {
        if (language === 'en' && cfg.yAxisLabel === 'จำนวนราย') {
          nextConfigs[id] = { ...cfg, yAxisLabel: 'Cases' }
          configsChanged = true
        } else if (language === 'th' && cfg.yAxisLabel === 'Cases') {
          nextConfigs[id] = { ...cfg, yAxisLabel: 'จำนวนราย' }
          configsChanged = true
        }
      } else if (cfg.type === 'legend') {
        if (language === 'en' && cfg.customTitle === 'คำอธิบายสัญลักษณ์') {
          nextConfigs[id] = { ...cfg, customTitle: 'Legend' }
          configsChanged = true
        } else if (language === 'th' && cfg.customTitle === 'Legend') {
          nextConfigs[id] = { ...cfg, customTitle: 'คำอธิบายสัญลักษณ์' }
          configsChanged = true
        }
      }
    }
    if (configsChanged) {
      patch.widgetConfigs = nextConfigs
      debouncedSaveWidgetConfigs.cancel()
      saveUIState('widgetConfigs', nextConfigs).catch(() => { })
    }
    set(patch)
    get().syncStats()
  },

  setYearFormat: (yearFormat) => {
    saveUIState('yearFormat', yearFormat).catch(() => { })
    const { periods, groupingMode, language, ingestionMode, dataKeys } = get()
    const isWide = (ingestionMode === 'admin_dynamic' || ingestionMode === 'coord_dynamic') && !dataKeys.date
    if (periods.length > 0) {
      set({ yearFormat, periods: relabelPeriods(periods, groupingMode, yearFormat, language, isWide) })
    } else {
      set({ yearFormat })
    }
    get().syncStats()
  },

  refreshStorageUsage: async () => {
    const bytes = await estimateStorageUsage()
    set({ storageUsageBytes: bytes })
  },

  hydrateFromDB: async () => {
    const seq = ++_datasetLoadSeq
    try {
      // โหลด UI state ก่อนเสมอ (แม้ยังไม่มี dataset เพื่อไม่ให้ Settings เช่น theme/language หายตอน reload)
      const ui = await loadAllUIState()
      if (seq !== _datasetLoadSeq) return
      const savedGroupingMode = (ui.groupingMode as DateMode) || get().groupingMode
      const savedGeoMode = (ui.geoMode as 'admin' | 'coordinate') || get().geoMode
      const savedActiveId = ui.activeDatasetId as string | undefined

      const patch: Partial<AppState> = {}
      if (ui.annotations) patch.annotations = ui.annotations as AppState['annotations']
      if (ui.arrows) patch.arrows = ui.arrows as AppState['arrows']
      if (ui.theme) patch.theme = ui.theme as AppState['theme']
      if (ui.language) patch.language = ui.language as AppState['language']
      if (ui.canvasWidgets) patch.canvasWidgets = ui.canvasWidgets as AppState['canvasWidgets']
      if (ui.widgetConfigs) patch.widgetConfigs = ui.widgetConfigs as AppState['widgetConfigs']
      if (ui.canvasSettings) patch.canvasSettings = ui.canvasSettings as AppState['canvasSettings']
      if (ui.exportTitle !== undefined) patch.exportTitle = ui.exportTitle as string
      if (ui.exportSubtitle !== undefined) patch.exportSubtitle = ui.exportSubtitle as string
      if (ui.groupingMode) patch.groupingMode = savedGroupingMode
      if (ui.adminLevel) patch.adminLevel = ui.adminLevel as AppState['adminLevel']
      if (ui.displayMode) patch.displayMode = ui.displayMode as AppState['displayMode']
      if (ui.palette) patch.palette = ui.palette as AppState['palette']
      if (ui.isCumulative !== undefined) patch.isCumulative = ui.isCumulative as boolean
      if (ui.epiCurveMode !== undefined) patch.epiCurveMode = ui.epiCurveMode as 'cumulative' | 'interval'
      if (ui.epiCompareMode === 'combined' || ui.epiCompareMode === 'compare') {
        patch.epiCompareMode = ui.epiCompareMode
      }
      if (ui.scaleStatsToRange !== undefined) patch.scaleStatsToRange = ui.scaleStatsToRange as boolean
      if (ui.cropChartToRange !== undefined) patch.cropChartToRange = ui.cropChartToRange as boolean
      if (savedGeoMode) patch.geoMode = savedGeoMode
      if (ui.yearFormat) patch.yearFormat = ui.yearFormat as AppState['yearFormat']
      if (ui.retentionDays !== undefined) patch.retentionDays = ui.retentionDays as number | null
      if (typeof ui.mapLabelTopPerArea === 'boolean') patch.mapLabelTopPerArea = ui.mapLabelTopPerArea
      if (typeof ui.mapLabelAvoidOverlap === 'boolean') patch.mapLabelAvoidOverlap = ui.mapLabelAvoidOverlap
      if (ui.pointStyle === 'cluster' || ui.pointStyle === 'proportional' || ui.pointStyle === 'heatmap') {
        patch.pointStyle = ui.pointStyle
      }
      if (typeof ui.pointColor === 'string' && ui.pointColor.trim()) patch.pointColor = ui.pointColor
      if (ui.pointColorStrategy === 'value' || ui.pointColorStrategy === 'single') {
        patch.pointColorStrategy = ui.pointColorStrategy
      }
      if (ui.kdeKernel === 'quartic' || ui.kdeKernel === 'gaussian') patch.kdeKernel = ui.kdeKernel
      if (ui.kdeBandwidthMode === 'auto' || ui.kdeBandwidthMode === 'manual') patch.kdeBandwidthMode = ui.kdeBandwidthMode
      if (typeof ui.kdeBandwidthKm === 'number' && Number.isFinite(ui.kdeBandwidthKm)) {
        patch.kdeBandwidthKm = Math.max(0.5, Math.min(50, ui.kdeBandwidthKm))
      }
      if (ui.kdeScaleMode === 'global' || ui.kdeScaleMode === 'per-frame') patch.kdeScaleMode = ui.kdeScaleMode
      if (typeof ui.kdeWeighted === 'boolean') patch.kdeWeighted = ui.kdeWeighted
      if (typeof ui.kdeClipToScope === 'boolean') patch.kdeClipToScope = ui.kdeClipToScope
      if (typeof ui.kdeOpacity === 'number' && Number.isFinite(ui.kdeOpacity)) {
        patch.kdeOpacity = Math.max(0.2, Math.min(1, ui.kdeOpacity))
      }
      if (typeof ui.kdeShowPoints === 'boolean') patch.kdeShowPoints = ui.kdeShowPoints
      if (typeof ui.kdePointColor === 'string' && ui.kdePointColor.trim()) patch.kdePointColor = ui.kdePointColor
      if (typeof ui.pointRadiusBuffer === 'number' && Number.isFinite(ui.pointRadiusBuffer)) {
        patch.pointRadiusBuffer = Math.max(0, Math.min(10000, ui.pointRadiusBuffer))
      }

      if (Object.keys(patch).length > 0) set(patch)

      const datasets = await loadAllDatasets()
      if (seq !== _datasetLoadSeq || datasets.length === 0) return

      // โหลด dataset ที่ควรจะเป็น Active จริง
      let latest = datasets.find(d => d.id === savedActiveId)
      if (!latest) {
        // ค้นหาตัวที่อัปโหลดล่าสุดเรียงลำดับตามเวลาจริง ป้องกัน UUID sorting random bug
        const sorted = [...datasets].sort((a, b) => new Date(b.loadedAt).getTime() - new Date(a.loadedAt).getTime())
        latest = sorted[0]
      }

      clearScopeCheckCache()
      clearCumulativeCache()
    clearKdeCache()

      const hasColorKey = !!latest.keys.color
      const isStatic = latest.ingestionMode === 'admin_static' || latest.ingestionMode === 'coord_static'
      const isCoordMode = latest.ingestionMode === 'coord_static' || latest.ingestionMode === 'coord_dynamic'
      const hasCoords = !!(latest.keys.lat && latest.keys.lng)
      const resolvedGeoMode: 'admin' | 'coordinate' =
        (savedGeoMode === 'coordinate' && hasCoords) ? 'coordinate'
          : (isCoordMode && hasCoords) ? 'coordinate'
            : 'admin'
      const { hasNumeric, hasNonHexCat } = detectCoordVisualSettings(latest.rows, latest.keys, latest.ingestionMode)
      let determinedColorMode: 'value' | 'custom' = (hasColorKey && isStatic) ? 'custom' : 'value'
      let determinedCategoryVisual: 'color' | 'shape' | 'both' = 'both'
      if (resolvedGeoMode === 'coordinate') {
        if (hasNumeric && hasNonHexCat) {
          determinedCategoryVisual = 'shape'
          determinedColorMode = 'value'
        } else if (hasColorKey) {
          determinedCategoryVisual = 'both'
          determinedColorMode = 'custom'
        } else {
          determinedColorMode = 'value'
        }
      } else if (hasColorKey && hasNonHexCat) {
        determinedColorMode = 'value'
      }

      set(s => {
        let nextAdminLevel = s.adminLevel
        if (resolvedGeoMode === 'admin') {
          if (nextAdminLevel === 'subdistrict' && !latest.keys.subdistrict) {
            nextAdminLevel = latest.keys.district ? 'district' : 'province'
          } else if (nextAdminLevel === 'district' && !latest.keys.district && !latest.keys.subdistrict) {
            nextAdminLevel = 'province'
          }
        }
        return {
          rawRows: latest.rows,
          activeDatasetId: latest.id,
          datasets: datasets.map(ds => ({
            id: ds.id,
            fileName: ds.fileName,
            rowCount: ds.rowCount,
            keys: ds.keys,
            loadedAt: new Date(ds.loadedAt),
            flowType: ds.flowType,
            fileBytes: ds.id === latest.id && (ds.sheetNames?.length ?? 0) > 1 ? ds.fileBytes : undefined,
            sheetNames: ds.sheetNames,
            selectedSheet: ds.selectedSheet,
          })),
          dataKeys: latest.keys,
          ingestionMode: latest.ingestionMode,
          adminLevel: nextAdminLevel,
          colorMode: determinedColorMode,
          geoMode: resolvedGeoMode,
          pointCategoryVisual: determinedCategoryVisual,
          pointCategoryStyles: {},
          labelCallouts: {},
          selectedLabelId: null,
          selectedPeriods: new Set<string>(),
          lastClickedPeriod: null,
          timelineStartKey: null,
          timelineEndKey: null,
          isBreaksCustomized: false,
          breaksStart: 1,
          isPlaying: false,
        }
      })

      // ── สร้าง dictionary + periods ใหม่จาก rawRows (เหมือนตอน import ครั้งแรก) ──
      const keys = latest.keys
      const mode = latest.ingestionMode
      let result: { dictionary: Record<string, any>; periods: PeriodBucket[] } | null = null

      try {
        if (mode === 'admin_static' || mode === 'coord_static') {
          result = await buildStaticDictionary(latest.rows, keys)
        } else if (keys.date) {
          // Long format dynamic (daily / weekly / monthly / yearly)
          result = await buildDictionary(latest.rows, keys, savedGroupingMode)
        } else {
          // Wide format dynamic — infer valid time columns from all non-geo columns
          const geoCols = new Set([keys.province, keys.district, keys.subdistrict, keys.lat, keys.lng, keys.color, keys.value].filter(Boolean))
          const timeCols = latest.rows.length > 0 ? Object.keys(latest.rows[0]).filter(c => !geoCols.has(c) && isValidWideTimeHeader(c)) : []
          if (timeCols.length > 0) {
            result = await buildWideDictionary(latest.rows, keys, timeCols)
          }
        }
      } catch (buildErr) {
        logger.warn('[Store] hydrateFromDB: rebuild dictionary failed:', buildErr)
      }

      if (seq !== _datasetLoadSeq) return
      if (result) {
        set({ dictionary: result.dictionary, periods: result.periods, currentStep: 0 })
        get().syncStats()
        logger.log(`[Store] Rebuilt ${result.periods.length} period(s) from hydrated data`)
      } else {
        set({ dictionary: {}, periods: [], currentStep: 0, globalStats: null, globalBreaks: [] })
      }

      get().refreshStorageUsage()
      logger.log(`[Store] Hydrated ${datasets.length} dataset(s) from IndexedDB`)
    } catch (err) {
      logger.warn('[Store] hydrateFromDB failed:', err)
    }
  },

  clearAllData: async () => {
    ++_datasetLoadSeq
    _debouncedSyncStats?.cancel()
    cancelAllDebouncedSaves()
    await clearAllPersistence()
    clearScopeCheckCache()
    clearCumulativeCache()
    clearKdeCache()
    set({
      datasets: [],
      activeDatasetId: null,
      rawRows: [],
      dataKeys: DEFAULT_KEYS,
      dictionary: {},
      periods: [],
      currentStep: 0,
      timelineStartKey: null,
      timelineEndKey: null,
      globalStats: null,
      globalBreaks: [],
      isBreaksCustomized: false,
      breaksStart: 1,
      scope: { ...DEFAULT_SCOPE, areas: [] },
      canvasWidgets: [],
      widgetConfigs: {},
      selectedWidgetId: null,
      pendingImport: null,
      annotations: [],
      arrows: [],
      storageUsageBytes: 0,
      pointCategoryStyles: {},
      geoMode: 'admin',
      colorMode: 'value',
      pointStyle: 'cluster',
      pointColor: '#3b82f6',
      pointColorStrategy: 'value',
      kdeKernel: 'quartic',
      kdeBandwidthMode: 'auto',
      kdeBandwidthKm: 5,
      kdeScaleMode: 'global',
      kdeWeighted: true,
      kdeClipToScope: false,
      kdeOpacity: 0.75,
      kdeShowPoints: true,
      kdePointColor: '#ffffff',
      pointRadiusBuffer: 0,
      labelCallouts: {},
      selectedLabelId: null,
      selectedPeriods: new Set<string>(),
      lastClickedPeriod: null,
      isPlaying: false,
    })
  },

  loadDatasetById: async (id) => {
    const seq = ++_datasetLoadSeq
    _loadingDatasetId = id
    try {
      const datasets = await loadAllDatasets()
      if (seq !== _datasetLoadSeq) return
      const ds = datasets.find(d => d.id === id)
      if (!ds) return

      const hasColorKey = !!ds.keys.color
      const isStatic = ds.ingestionMode === 'admin_static' || ds.ingestionMode === 'coord_static'
      const isCoordMode = ds.ingestionMode === 'coord_static' || ds.ingestionMode === 'coord_dynamic'
      const hasCoords = !!(ds.keys.lat && ds.keys.lng)
      const resolvedGeoMode: 'admin' | 'coordinate' = (isCoordMode && hasCoords) ? 'coordinate' : 'admin'
      const { hasNumeric, hasNonHexCat } = detectCoordVisualSettings(ds.rows, ds.keys, ds.ingestionMode)
      let determinedColorMode: 'value' | 'custom' = (hasColorKey && isStatic) ? 'custom' : 'value'
      let determinedCategoryVisual: 'color' | 'shape' | 'both' = 'both'
      if (resolvedGeoMode === 'coordinate') {
        if (hasNumeric && hasNonHexCat) {
          determinedCategoryVisual = 'shape'
          determinedColorMode = 'value'
        } else if (hasColorKey) {
          determinedCategoryVisual = 'both'
          determinedColorMode = 'custom'
        } else {
          determinedColorMode = 'value'
        }
      } else if (hasColorKey && hasNonHexCat) {
        determinedColorMode = 'value'
      }

      // Rebuild dictionary + periods using active groupingMode before committing dataset state atomically
      const savedGroupingMode = get().groupingMode
      const keys = ds.keys
      const mode = ds.ingestionMode
      let result: { dictionary: Record<string, any>; periods: PeriodBucket[] } | null = null

      try {
        if (mode === 'admin_static' || mode === 'coord_static') {
          result = await buildStaticDictionary(ds.rows, keys)
        } else if (keys.date) {
          result = await buildDictionary(ds.rows, keys, savedGroupingMode)
        } else {
          const geoCols = new Set([keys.province, keys.district, keys.subdistrict, keys.lat, keys.lng, keys.color, keys.value].filter(Boolean))
          const timeCols = ds.rows.length > 0 ? Object.keys(ds.rows[0]).filter(c => !geoCols.has(c) && isValidWideTimeHeader(c)) : []
          if (timeCols.length > 0) {
            result = await buildWideDictionary(ds.rows, keys, timeCols)
          }
        }
      } catch (buildErr) {
        logger.warn('[Store] loadDatasetById: rebuild dictionary failed:', buildErr)
      }

      if (seq !== _datasetLoadSeq) return

      clearScopeCheckCache()
      clearCumulativeCache()
    clearKdeCache()

      set(s => {
        let nextAdminLevel = s.adminLevel
        if (resolvedGeoMode === 'admin') {
          if (nextAdminLevel === 'subdistrict' && !ds.keys.subdistrict) {
            nextAdminLevel = ds.keys.district ? 'district' : 'province'
          } else if (nextAdminLevel === 'district' && !ds.keys.district && !ds.keys.subdistrict) {
            nextAdminLevel = 'province'
          }
        }
        return {
          rawRows: ds.rows,
          dataKeys: ds.keys,
          activeDatasetId: id,
          ingestionMode: ds.ingestionMode,
          adminLevel: nextAdminLevel,
          isBreaksCustomized: false,
          breaksStart: 1,
          selectedLabelId: null,
          labelCallouts: {},
          selectedPeriods: new Set<string>(),
          lastClickedPeriod: null,
          timelineStartKey: null,
          timelineEndKey: null,
          isPlaying: false,
          colorMode: determinedColorMode,
          geoMode: resolvedGeoMode,
          pointCategoryVisual: determinedCategoryVisual,
          pointCategoryStyles: {},
          dictionary: result ? result.dictionary : {},
          periods: result ? result.periods : [],
          currentStep: 0,
          ...(result ? {} : { globalStats: null, globalBreaks: [] }),
          datasets: datasets.map(d => ({
            id: d.id,
            fileName: d.fileName,
            rowCount: d.rowCount,
            keys: d.keys,
            loadedAt: new Date(d.loadedAt),
            flowType: d.flowType,
            fileBytes: d.id === id && (d.sheetNames?.length ?? 0) > 1 ? d.fileBytes : undefined,
            sheetNames: d.sheetNames,
            selectedSheet: d.selectedSheet,
          }))
        }
      })
      saveUIState('activeDatasetId', id).catch(logger.warn)
      saveUIState('geoMode', resolvedGeoMode).catch(() => { })

      if (result) {
        get().syncStats()
      }
      get().refreshStorageUsage()
      const isEn = get().language === 'en'
      get().notify('success', isEn ? `Loaded "${ds.fileName}" onto map.` : `โหลดข้อมูลไฟล์ "${ds.fileName}" เข้าสู่แผนที่เรียบร้อยแล้ว!`)
    } catch (err) {
      logger.warn('[Store] loadDatasetById failed:', err)
      const isEn = get().language === 'en'
      get().notify('error', isEn ? 'Failed to load this dataset' : 'ไม่สามารถโหลดข้อมูลชุดนี้ได้')
    } finally {
      if (_loadingDatasetId === id) {
        _loadingDatasetId = null
      }
    }
  },

  deleteDatasetById: async (id) => {
    try {
      if (id === _loadingDatasetId) {
        ++_datasetLoadSeq
      }
      await deleteDataset(id)
      const remaining = get().datasets.filter(d => d.id !== id)

      set({ datasets: remaining })
      get().refreshStorageUsage()

      const currentActiveId = get().activeDatasetId
      if (remaining.length === 0) {
        ++_datasetLoadSeq
        _debouncedSyncStats?.cancel()
        clearScopeCheckCache()
        clearCumulativeCache()
    clearKdeCache()
        set({
          rawRows: [],
          dataKeys: DEFAULT_KEYS,
          dictionary: {},
          periods: [],
          currentStep: 0,
          timelineStartKey: null,
          timelineEndKey: null,
          globalStats: null,
          globalBreaks: [],
          isBreaksCustomized: false,
          breaksStart: 1,
          activeDatasetId: null,
          pointCategoryStyles: {},
          labelCallouts: {},
          selectedLabelId: null,
          selectedPeriods: new Set<string>(),
          lastClickedPeriod: null,
          isPlaying: false,
        })
        saveUIState('activeDatasetId', null).catch(logger.warn)
      } else if (id === currentActiveId || get().rawRows.length === 0) {
        const sortedRemaining = [...remaining].sort((a, b) => new Date(b.loadedAt).getTime() - new Date(a.loadedAt).getTime())
        const newLatest = sortedRemaining[0]
        await get().loadDatasetById(newLatest.id)
      }

      const isEn = get().language === 'en'
      get().notify('success', isEn ? 'Dataset deleted' : 'ลบข้อมูลสำเร็จ')
    } catch (err) {
      logger.warn('[Store] deleteDatasetById failed:', err)
      const reason = err instanceof Error ? err.message : String(err)
      const isEn = get().language === 'en'
      get().notify('error', isEn ? `Failed to delete dataset: ${reason}` : `ไม่สามารถลบข้อมูลนี้ได้: ${reason}`)
    }
  },

  clearAllDatasets: async () => {
    ++_datasetLoadSeq
    _debouncedSyncStats?.cancel()
    try {
      await clearAllDatasetsInDB()
      clearScopeCheckCache()
      clearCumulativeCache()
    clearKdeCache()
      set({
        datasets: [],
        rawRows: [],
        dataKeys: DEFAULT_KEYS,
        dictionary: {},
        periods: [],
        currentStep: 0,
        timelineStartKey: null,
        timelineEndKey: null,
        globalStats: null,
        globalBreaks: [],
        isBreaksCustomized: false,
        breaksStart: 1,
        activeDatasetId: null,
        pointCategoryStyles: {},
        labelCallouts: {},
        selectedLabelId: null,
        selectedPeriods: new Set<string>(),
        lastClickedPeriod: null,
        isPlaying: false,
      })
      saveUIState('activeDatasetId', null).catch(logger.warn)
      get().refreshStorageUsage()
      const isEn = get().language === 'en'
      get().notify('success', isEn ? 'All datasets cleared' : 'ลบข้อมูลทั้งหมดเรียบร้อยแล้ว')
    } catch (err) {
      logger.warn('[Store] clearAllDatasets failed:', err)
      const isEn = get().language === 'en'
      get().notify('error', isEn ? 'Failed to clear all datasets' : 'ไม่สามารถลบข้อมูลทั้งหมดได้')
    }
  },

  setMapLabelSource: (source) => set({ mapLabelSource: source }),
  setMapLabelColumn: (col) => set({ mapLabelColumn: col }),
  setMapLabelLimit: (limit) => set({ mapLabelLimit: limit }),
  setMapLabelThreshold: (val) => set({ mapLabelThreshold: val }),
  setMapLabelTopPerArea: (perArea) => {
    set({ mapLabelTopPerArea: perArea })
    saveUIState('mapLabelTopPerArea', perArea).catch(() => { })
  },
  setMapLabelAvoidOverlap: (avoid) => {
    set({ mapLabelAvoidOverlap: avoid })
    saveUIState('mapLabelAvoidOverlap', avoid).catch(() => { })
  },
  setMapLabelNameLevel: (level) => set({
    mapLabelNameLevel: level,
    mapLabelLevels: level === 'default' ? [] : [level],
  }),
  setMapLabelLevels: (levels) => {
    const unique = new Set(levels)
    const sorted = LABEL_LEVEL_ORDER.filter(l => unique.has(l))
    set({
      mapLabelLevels: sorted,
      mapLabelNameLevel: sorted.length === 1 && (sorted[0] === 'province' || sorted[0] === 'district') ? sorted[0] : 'default',
    })
  },
  toggleMapLabelLevel: (level) => set(state => {
    const current: LabelLevel[] = state.mapLabelLevels.length > 0
      ? state.mapLabelLevels
      : state.mapLabelNameLevel === 'province'
        ? ['province']
        : state.mapLabelNameLevel === 'district'
          ? [state.adminLevel === 'subdistrict' ? 'district' : state.adminLevel]
          : [state.adminLevel]
    const has = current.includes(level)
    const rawNext = has ? current.filter(l => l !== level) : [...current, level]
    if (rawNext.length === 0) {
      return { mapLabelLevels: [], mapLabelNameLevel: 'default' }
    }
    const valid = new Set(rawNext)
    const sorted = LABEL_LEVEL_ORDER.filter(l => valid.has(l))
    return {
      mapLabelLevels: sorted,
      mapLabelNameLevel: sorted.length === 1 && (sorted[0] === 'province' || sorted[0] === 'district') ? sorted[0] : 'default',
    }
  }),
  updateLabelOffset: (id, dx, dy) => set(state => {
    const callout = state.labelCallouts[id] || {
      id,
      areaName: '',
      value: 0,
      dx: 0,
      dy: 0,
      isCustomized: false,
      style: {}
    }
    return {
      labelCallouts: {
        ...state.labelCallouts,
        [id]: {
          ...callout,
          dx,
          dy,
          isCustomized: true
        }
      }
    }
  }),
  updateLabelStyle: (id, style) => set(state => {
    const callout = state.labelCallouts[id] || {
      id,
      areaName: '',
      value: 0,
      dx: 0,
      dy: 0,
      isCustomized: false,
      style: {}
    }
    return {
      labelCallouts: {
        ...state.labelCallouts,
        [id]: {
          ...callout,
          style: {
            ...callout.style,
            ...style
          }
        }
      }
    }
  }),
  updateGlobalLabelStyle: (style) => set(state => ({
    globalLabelStyle: {
      ...state.globalLabelStyle,
      ...style
    }
  })),
  resetLabelOffset: (id) => set(state => {
    if (!state.labelCallouts[id]) return {}
    return {
      labelCallouts: {
        ...state.labelCallouts,
        [id]: {
          ...state.labelCallouts[id],
          dx: 0,
          dy: 0,
          isCustomized: false
        }
      }
    }
  }),
  setSelectedLabelId: (id) => set({ selectedLabelId: id }),
  setShowLocationPrefix: (showLocationPrefix) => set({ showLocationPrefix }),


  setLoading: (loading, msg = '') => set({ isLoading: loading, loadingMsg: msg }),
  notify: (type, msg) => {
    // ผู้ใช้ต้องการให้ซ่อน pop-up success และ info (สีเขียว, ขาว, ฟ้า) เพราะบังแผนที่และเสียเวลาปิด
    if (type === 'success' || type === 'info' || type === ('font' as any)) return
    set({ notification: { type, msg } })
  },
  clearNotification: () => set({ notification: null }),

  togglePeriodSelection: (key, isShift) => {
    const { selectedPeriods, lastClickedPeriod, periods } = get()
    const newSelected = new Set(selectedPeriods)

    if (isShift && lastClickedPeriod && periods.length > 0) {
      const keys = periods.map(p => p.key)
      const startIdx = keys.indexOf(lastClickedPeriod)
      const endIdx = keys.indexOf(key)
      if (startIdx !== -1 && endIdx !== -1) {
        const minIdx = Math.min(startIdx, endIdx)
        const maxIdx = Math.max(startIdx, endIdx)
        for (let i = minIdx; i <= maxIdx; i++) {
          newSelected.add(keys[i])
        }
      }
    } else {
      if (newSelected.has(key)) {
        newSelected.delete(key)
      } else {
        newSelected.add(key)
      }
    }

    set({ selectedPeriods: newSelected, lastClickedPeriod: key })
    get().syncStats()
  },

  clearPeriodSelection: () => {
    set({ selectedPeriods: new Set<string>(), lastClickedPeriod: null })
    get().syncStats()
  },

  setSelectedPeriods: (keys: Set<string>) => {
    set({ selectedPeriods: keys, lastClickedPeriod: Array.from(keys).pop() || null })
    get().syncStats()
  },

  getCurrentPeriodData: () => {
    const { dictionary, periods, currentStep } = get()
    const period = periods[currentStep]
    if (!period) return null
    return dictionary[period.key] ?? null
  },

  addCanvasWidget: (type) => set(state => {
    const caps: Record<CanvasWidget['type'], number> = {
      map: MAX_EXPORT_MAPS,
      chart: MAX_EXPORT_CHARTS,
      legend: MAX_EXPORT_LEGENDS,
      title: MAX_EXPORT_TITLES,
      logo: Infinity,
    }
    const existingCount = state.canvasWidgets.filter(w => w.type === type).length
    if (existingCount >= caps[type]) {
      return {}
    }
    debouncedSaveCanvasWidgets.cancel()
    debouncedSaveWidgetConfigs.cancel()
    const id = `widget-${type}-${Date.now()}-${++_widgetIdSeq}`
    const zIndex = state.canvasWidgets.reduce((max, w) => Math.max(max, w.zIndex), 0) + 1
    const newWidget: CanvasWidget = {
      id,
      type,
      x: existingCount > 0 ? Math.min(55, 15 + existingCount * 5) : 15,
      y: existingCount > 0 ? Math.min(60, 15 + existingCount * 5) : 15,
      w: type === 'map' && existingCount > 0 ? 42 : type === 'title' ? 50 : type === 'legend' ? 25 : 40,
      h: type === 'map' && existingCount > 0 ? 45 : type === 'title' ? 10 : type === 'legend' ? 15 : 30,
      zIndex
    }
    const nextWidgets = [...state.canvasWidgets, newWidget]
    const defaultCfg: WidgetConfig = { ...DEFAULT_WIDGET_CONFIGS[type] }
    const isLight = state.canvasSettings.theme === 'light'
    if (defaultCfg.type === 'title') {
      if (isLight) {
        defaultCfg.titleColor = '#0f172a'
        defaultCfg.subtitleColor = '#475569'
        defaultCfg.bgColor = '#ffffff'
      }
      if (existingCount > 0) {
        defaultCfg.customTitle = state.language === 'en' ? `Title #${existingCount + 1}` : `หัวข้อ #${existingCount + 1}`
        defaultCfg.customSubtitle = ''
      }
    }
    if (defaultCfg.type === 'chart' && existingCount > 0) {
      const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map')
      const targetMap = mapWidgets[existingCount]
      if (targetMap) {
        defaultCfg.dataSourceMode = 'linked-map'
        defaultCfg.linkedMapId = targetMap.id
      }
    }
    if (defaultCfg.type === 'legend') {
      if (isLight) {
        defaultCfg.labelColor = '#0f172a'
        defaultCfg.bgColor = '#ffffff'
        defaultCfg.titleColor = '#0f172a'
      }
      if (state.language === 'en') {
        defaultCfg.customTitle = 'Legend'
      }
      const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map')
      if (state.canvasSettings.colorScaleMode === 'per-map' || existingCount > 0) {
        const targetMap = mapWidgets[existingCount] ?? mapWidgets[0]
        if (targetMap) {
          defaultCfg.dataSourceMode = 'linked-map'
          defaultCfg.linkedMapId = targetMap.id
          defaultCfg.customTitle = buildMapLegendTitle(
            state.widgetConfigs[targetMap.id] as MapWidgetConfig | undefined,
            state.scope,
            existingCount,
            state.language
          )
        }
      }
    }
    if (state.language === 'en' && defaultCfg.type === 'chart') {
      defaultCfg.yAxisLabel = 'Cases'
    }
    const nextConfigs = {
      ...state.widgetConfigs,
      [id]: defaultCfg
    }
    saveUIState('canvasWidgets', nextWidgets).catch(() => { })
    saveUIState('widgetConfigs', nextConfigs).catch(() => { })
    return {
      canvasWidgets: nextWidgets,
      selectedWidgetId: id,
      widgetConfigs: nextConfigs
    }
  }),

  deleteCanvasWidget: (id) => set(state => {
    debouncedSaveCanvasWidgets.cancel()
    debouncedSaveWidgetConfigs.cancel()
    const deletedWidget = state.canvasWidgets.find(w => w.id === id)
    const filtered = state.canvasWidgets.filter(w => w.id !== id)
    const newConfigs = { ...state.widgetConfigs }
    delete newConfigs[id]
    if (deletedWidget?.type === 'map') {
      const fallbackMapId = filtered.find(w => w.type === 'map')?.id
      for (const [wid, cfg] of Object.entries(newConfigs)) {
        if (cfg && 'linkedMapId' in cfg && cfg.linkedMapId === id) {
          const updated = { ...cfg }
          if (fallbackMapId) updated.linkedMapId = fallbackMapId
          else delete updated.linkedMapId
          newConfigs[wid] = updated
        }
      }
    }
    saveUIState('canvasWidgets', filtered).catch(() => { })
    saveUIState('widgetConfigs', newConfigs).catch(() => { })
    return {
      canvasWidgets: filtered,
      selectedWidgetId: state.selectedWidgetId === id ? null : state.selectedWidgetId,
      widgetConfigs: newConfigs
    }
  }),

  updateWidgetGeometry: (id, x, y, w, h) => set(state => {
    const nextWidgets = state.canvasWidgets.map(widget =>
      widget.id === id ? { ...widget, x, y, w, h } : widget
    )
    debouncedSaveCanvasWidgets(nextWidgets)
    return { canvasWidgets: nextWidgets }
  }),

  setSelectedWidgetId: (id) => set({ selectedWidgetId: id }),
  setIsWidgetInspectorOpen: (isOpen) => set({ isWidgetInspectorOpen: isOpen }),
  setCanvasSettings: (settings) => set(state => {
    const next = { ...state.canvasSettings, ...settings }
    saveUIState('canvasSettings', next).catch(() => { })
    return { canvasSettings: next }
  }),

  loadCanvasTemplate: (template) => set((state) => {
    debouncedSaveCanvasWidgets.cancel()
    debouncedSaveWidgetConfigs.cancel()
    const t = Date.now()
    const isEn = state.language === 'en'
    const isLight = state.canvasSettings.theme === 'light'
    const lightTitlePatch = isLight ? { titleColor: '#0f172a', subtitleColor: '#475569', bgColor: '#ffffff' } : {}
    const lightLegendPatch = isLight ? { labelColor: '#0f172a', titleColor: '#0f172a', bgColor: '#ffffff' } : {}
    if (template === 'blank') {
      saveUIState('canvasWidgets', []).catch(() => { })
      saveUIState('widgetConfigs', {}).catch(() => { })
      return {
        canvasWidgets: [],
        selectedWidgetId: null,
        widgetConfigs: {}
      }
    }
    if (template === 'standard') {
      const mapId = `widget-map-${t}`, chartId = `widget-chart-${t}`, titleId = `widget-title-${t}`, legendId = `widget-legend-${t}`
      const nextWidgets: CanvasWidget[] = [
        { id: mapId, type: 'map', x: 2, y: 15, w: 96, h: 50, zIndex: 1 },
        { id: chartId, type: 'chart', x: 2, y: 68, w: 96, h: 30, zIndex: 2 },
        { id: titleId, type: 'title', x: 2, y: 2, w: 60, h: 10, zIndex: 3 },
        { id: legendId, type: 'legend', x: 70, y: 2, w: 28, h: 12, zIndex: 4 }
      ]
      const nextConfigs = {
        [mapId]: { ...DEFAULT_WIDGET_CONFIGS.map },
        [chartId]: { ...DEFAULT_WIDGET_CONFIGS.chart, ...(isEn ? { yAxisLabel: 'Cases' } : {}) },
        [titleId]: { ...DEFAULT_WIDGET_CONFIGS.title, ...lightTitlePatch },
        [legendId]: { ...DEFAULT_WIDGET_CONFIGS.legend, ...(isEn ? { customTitle: 'Legend' } : {}), ...lightLegendPatch },
      }
      saveUIState('canvasWidgets', nextWidgets).catch(() => { })
      saveUIState('widgetConfigs', nextConfigs).catch(() => { })
      return {
        canvasWidgets: nextWidgets,
        selectedWidgetId: null,
        widgetConfigs: nextConfigs
      }
    }
    if (template === 'split') {
      const mapId = `widget-map-${t}`, chartId = `widget-chart-${t}`, titleId = `widget-title-${t}`
      const nextWidgets: CanvasWidget[] = [
        { id: mapId, type: 'map', x: 2, y: 12, w: 60, h: 86, zIndex: 1 },
        { id: chartId, type: 'chart', x: 64, y: 12, w: 34, h: 86, zIndex: 2 },
        { id: titleId, type: 'title', x: 2, y: 2, w: 96, h: 8, zIndex: 3 }
      ]
      const nextConfigs = {
        [mapId]: { ...DEFAULT_WIDGET_CONFIGS.map },
        [chartId]: { ...DEFAULT_WIDGET_CONFIGS.chart, ...(isEn ? { yAxisLabel: 'Cases' } : {}) },
        [titleId]: { ...DEFAULT_WIDGET_CONFIGS.title, ...lightTitlePatch },
      }
      saveUIState('canvasWidgets', nextWidgets).catch(() => { })
      saveUIState('widgetConfigs', nextConfigs).catch(() => { })
      return {
        canvasWidgets: nextWidgets,
        selectedWidgetId: null,
        widgetConfigs: nextConfigs
      }
    }
    return {}
  }),

  bringWidgetToFront: (id) => set(state => {
    debouncedSaveCanvasWidgets.cancel()
    const nextWidgets = reorderWidgets(state.canvasWidgets, id, 'front')
    saveUIState('canvasWidgets', nextWidgets).catch(() => { })
    return { canvasWidgets: nextWidgets }
  }),

  sendWidgetToBack: (id) => set(state => {
    debouncedSaveCanvasWidgets.cancel()
    const nextWidgets = reorderWidgets(state.canvasWidgets, id, 'back')
    saveUIState('canvasWidgets', nextWidgets).catch(() => { })
    return { canvasWidgets: nextWidgets }
  }),

  bringWidgetForward: (id) => set(state => {
    debouncedSaveCanvasWidgets.cancel()
    const nextWidgets = reorderWidgets(state.canvasWidgets, id, 'forward')
    saveUIState('canvasWidgets', nextWidgets).catch(() => { })
    return { canvasWidgets: nextWidgets }
  }),

  sendWidgetBackward: (id) => set(state => {
    debouncedSaveCanvasWidgets.cancel()
    const nextWidgets = reorderWidgets(state.canvasWidgets, id, 'backward')
    saveUIState('canvasWidgets', nextWidgets).catch(() => { })
    return { canvasWidgets: nextWidgets }
  }),

  setWidgetConfig: (id, patch) => set(state => {
    const widget = state.canvasWidgets.find(w => w.id === id)
    const existing = state.widgetConfigs[id] ?? (widget ? DEFAULT_WIDGET_CONFIGS[widget.type] : undefined)
    if (!existing) return {}
    const nextConfigs = {
      ...state.widgetConfigs,
      [id]: { ...existing, ...patch } as WidgetConfig
    }
    debouncedSaveWidgetConfigs(nextConfigs)
    return { widgetConfigs: nextConfigs }
  }),
  getWidgetConfig: (id) => {
    const { widgetConfigs } = get()
    return (widgetConfigs[id] ?? null) as any
  },
  applyMapSettingsToAll: (patch) => set(state => {
    const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map')
    if (mapWidgets.length === 0) return {}
    debouncedSaveWidgetConfigs.cancel()
    const nextConfigs = { ...state.widgetConfigs }
    mapWidgets.forEach(w => {
      const existing = (nextConfigs[w.id] ?? DEFAULT_WIDGET_CONFIGS.map) as MapWidgetConfig
      nextConfigs[w.id] = { ...existing, ...patch }
    })
    saveUIState('widgetConfigs', nextConfigs).catch(() => { })

    const out: Partial<AppState> = { widgetConfigs: nextConfigs }
    if (typeof patch.showBaseMap === 'boolean') {
      out.showBaseMap = patch.showBaseMap
      if (patch.showBaseMap && state.canvasSettings.transparentBg) {
        const nextCanvasSettings = { ...state.canvasSettings, transparentBg: false }
        out.canvasSettings = nextCanvasSettings
        saveUIState('canvasSettings', nextCanvasSettings).catch(() => { })
      }
    }
    return out
  }),
  recalculateBreaksFromExportMaps: () => {
    const state = get()
    const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map')
    let unionScope: Scope = state.scope
    if (mapWidgets.length > 0) {
      const seen = new Set<string>()
      const collected: ScopeItem[] = []
      let hasNationwide = false
      for (const w of mapWidgets) {
        const cfg = state.widgetConfigs[w.id] as MapWidgetConfig | undefined
        const wScope = cfg?.customScope ?? state.scope
        const items = getActiveScopeItems(wScope)
        if (items.length === 0) {
          hasNationwide = true
          break
        }
        items.forEach(it => {
          if (!seen.has(it.id)) {
            seen.add(it.id)
            collected.push(it)
          }
        })
      }
      unionScope = hasNationwide || collected.length === 0
        ? { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] }
        : { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: collected }
    }
    const patch = buildScopedStatsPatch(state, unionScope, true)
    if (patch) {
      set({ ...patch, isBreaksCustomized: false })
      const isEn = state.language === 'en'
      state.notify('success', isEn ? 'Recalculated shared color scale across all canvas maps' : 'คำนวณช่วงสีกลางใหม่จากทุกแผนที่บนกระดานแล้ว')
    } else if (state.isBreaksCustomized) {
      set({ isBreaksCustomized: false })
    }
  },
  generatePerMapLegends: () => set(state => {
    const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map').slice(0, MAX_EXPORT_LEGENDS)
    const isEn = state.language === 'en'
    if (mapWidgets.length === 0) return {}

    debouncedSaveCanvasWidgets.cancel()
    debouncedSaveWidgetConfigs.cancel()
    const isLight = state.canvasSettings.theme === 'light'
    const existingLegends = state.canvasWidgets.filter(w => w.type === 'legend')
    const nextWidgets = [...state.canvasWidgets]
    const nextConfigs = { ...state.widgetConfigs }
    let maxZ = nextWidgets.reduce((m, w) => Math.max(m, w.zIndex), 0)

    mapWidgets.forEach((m, i) => {
      const mCfg = state.widgetConfigs[m.id] as MapWidgetConfig | undefined
      const title = buildMapLegendTitle(mCfg, state.scope, i, state.language)
      const reuse = existingLegends[i]
      const targetId = reuse ? reuse.id : `widget-legend-${Date.now()}-${++_widgetIdSeq}`
      if (!reuse) {
        const legW = Math.min(28, Math.max(18, Math.round(m.w * 0.7)))
        const legH = 16
        const legX = Math.max(0, Math.min(100 - legW, m.x))
        const legY = Math.min(100 - legH - 1, m.y + m.h + 1)
        nextWidgets.push({
          id: targetId,
          type: 'legend',
          x: legX,
          y: Math.max(2, legY),
          w: legW,
          h: legH,
          zIndex: ++maxZ,
        })
      }
      const baseCfg: LegendWidgetConfig = reuse
        ? { ...(DEFAULT_WIDGET_CONFIGS.legend), ...(nextConfigs[targetId] as LegendWidgetConfig | undefined) }
        : {
            ...DEFAULT_WIDGET_CONFIGS.legend,
            ...(isLight ? { labelColor: '#0f172a', bgColor: '#ffffff', titleColor: '#0f172a' } : {}),
          }
      nextConfigs[targetId] = {
        ...baseCfg,
        dataSourceMode: 'linked-map',
        linkedMapId: m.id,
        customTitle: title,
        customLabels: undefined,
        customBands: undefined,
      }
    })

    const nextCanvasSettings: CanvasSettings = { ...state.canvasSettings, colorScaleMode: 'per-map' }
    saveUIState('canvasWidgets', nextWidgets).catch(() => { })
    saveUIState('widgetConfigs', nextConfigs).catch(() => { })
    saveUIState('canvasSettings', nextCanvasSettings).catch(() => { })
    state.notify(
      'success',
      isEn
        ? `Generated ${mapWidgets.length} per-map Legend box(es)`
        : `สร้าง Legend แยกตามแผนที่ครบ ${mapWidgets.length} กล่องแล้ว`
    )
    return {
      canvasWidgets: nextWidgets,
      widgetConfigs: nextConfigs,
      canvasSettings: nextCanvasSettings,
    }
  }),
  incrementMapVersion: () => set(state => ({ mapVersion: state.mapVersion + 1 })),
}))
