import { calculateGlobalStats } from '../data/aggregator'
import { registry } from '../data/registry'
import { calcBreaks } from '../map/mapController'
import type {
  AppState,
  CanvasWidget,
  LegendWidgetConfig,
  MapWidgetConfig,
  WidgetConfig,
} from '../store/useAppStore'
import type { Scope, ScopeItem } from '../types'
import { computeActiveLegendBands, type LegendBandItem } from './legendHelpers'
import { getActiveScopeItems } from './scopeHelpers'

export interface ScopedBreaksResult {
  breaks: number[]
  min: number
  max: number
}

const scopedBreaksCache = new WeakMap<object, Map<string, ScopedBreaksResult>>()
const MAX_CACHE_ENTRIES = 64

/** Merge all export canvas map widget scopes into a single deduplicated union scope */
export function getExportUnionScope(
  canvasWidgets: CanvasWidget[],
  widgetConfigs: Record<string, WidgetConfig>,
  globalScope: Scope
): Scope {
  const mapWidgets = canvasWidgets.filter(w => w.type === 'map')
  if (mapWidgets.length === 0) return globalScope

  const seen = new Set<string>()
  const collected: ScopeItem[] = []
  let hasNationwide = false

  for (const w of mapWidgets) {
    const cfg = widgetConfigs[w.id] as MapWidgetConfig | undefined
    const wScope = cfg?.customScope ?? globalScope
    const items = getActiveScopeItems(wScope)
    if (items.length === 0) {
      hasNationwide = true
      break
    }
    for (const item of items) {
      if (!seen.has(item.id)) {
        seen.add(item.id)
        collected.push(item)
      }
    }
  }

  if (hasNationwide || collected.length === 0) {
    return { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] }
  }
  return { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: collected }
}

/** Build a stable cache signature for a Scope object */
function getScopeSignature(scope: Scope): string {
  const items = getActiveScopeItems(scope)
  if (items.length === 0) return 'all'
  return items.map(i => i.id).sort().join(',')
}

export type ScopedBreaksStateSlice = Pick<
  AppState,
  | 'dictionary'
  | 'periods'
  | 'adminLevel'
  | 'isCumulative'
  | 'selectedPeriods'
  | 'geoMode'
  | 'rawRows'
  | 'dataKeys'
  | 'groupingMode'
  | 'scaleStatsToRange'
  | 'timelineStartKey'
  | 'timelineEndKey'
  | 'numClasses'
>

/** Compute breaks for a given scope using the same period slicing rules as syncStats */
export function computeScopedBreaks(
  state: ScopedBreaksStateSlice,
  targetScope: Scope
): ScopedBreaksResult {
  const {
    dictionary,
    periods,
    adminLevel,
    isCumulative,
    selectedPeriods,
    geoMode,
    rawRows,
    dataKeys,
    groupingMode,
    scaleStatsToRange,
    timelineStartKey,
    timelineEndKey,
    numClasses,
  } = state

  const hasDict = Object.keys(dictionary).length > 0
  const hasCoords = geoMode === 'coordinate' && rawRows.length > 0
  if (!periods.length || (!hasDict && !hasCoords)) {
    return { breaks: [], min: 0, max: 0 }
  }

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

  if (periodsToCalculate.length === 0) {
    return { breaks: [], min: 0, max: 0 }
  }

  const cacheRoot = (geoMode === 'coordinate' ? rawRows : dictionary) as object
  const periodSig =
    selectedPeriods && selectedPeriods.size > 0
      ? `sel:${Array.from(selectedPeriods).sort().join(',')}`
      : scaleStatsToRange
        ? `rng:${timelineStartKey ?? ''}:${timelineEndKey ?? ''}`
        : isCumulative
          ? `cum:${timelineStartKey ?? ''}`
          : 'all'
  const periodsMeta = `${periods.length}:${periods[0]?.key ?? ''}:${periods[periods.length - 1]?.key ?? ''}`
  const keysMeta = `${dataKeys.date}:${dataKeys.value}:${dataKeys.lat}:${dataKeys.lng}:${dataKeys.province}:${dataKeys.district}:${dataKeys.subdistrict}:${dataKeys.color}`
  const cacheKey = `${periodsMeta}|${adminLevel}|${isCumulative ? 1 : 0}|${periodSig}|${geoMode}|${groupingMode}|${numClasses}|${keysMeta}|rv${registry.version}|${getScopeSignature(targetScope)}`

  let cacheMap = scopedBreaksCache.get(cacheRoot)
  if (cacheMap) {
    const hit = cacheMap.get(cacheKey)
    if (hit) return hit
  } else {
    cacheMap = new Map()
    scopedBreaksCache.set(cacheRoot, cacheMap)
  }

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

  const computed: ScopedBreaksResult =
    !results || results.allValues.length === 0
      ? { breaks: [], min: 0, max: 0 }
      : {
          breaks: calcBreaks(results.allValues, numClasses),
          min: results.min,
          max: results.max,
        }

  if (cacheMap.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cacheMap.keys().next().value
    if (firstKey !== undefined) cacheMap.delete(firstKey)
  }
  cacheMap.set(cacheKey, computed)
  return computed
}

export type ExportMapBreaksInput = ScopedBreaksStateSlice &
  Pick<AppState, 'globalBreaks' | 'isBreaksCustomized' | 'scope' | 'canvasWidgets' | 'widgetConfigs'> & {
    canvasSettings: Pick<AppState['canvasSettings'], 'colorScaleMode'>
  }

/** Resolve active color scale breaks for a map renderer (Explorer or Export Map Widget) */
export function resolveExportMapBreaks(
  state: ExportMapBreaksInput,
  mapWidgetId?: string | null,
  isExportMode: boolean = true
): number[] {
  if (!isExportMode) return state.globalBreaks

  const mode = state.canvasSettings.colorScaleMode ?? 'shared-canvas'
  if (mode === 'per-map') {
    const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map')
    const targetId = mapWidgetId ?? mapWidgets[0]?.id ?? null
    const cfg = targetId ? (state.widgetConfigs[targetId] as MapWidgetConfig | undefined) : undefined
    const targetScope = cfg?.customScope ?? state.scope
    const res = computeScopedBreaks(state, targetScope)
    return res.breaks.length > 0 ? res.breaks : state.globalBreaks
  }

  if (state.isBreaksCustomized) {
    return state.globalBreaks
  }

  const unionScope = getExportUnionScope(state.canvasWidgets, state.widgetConfigs, state.scope)
  const res = computeScopedBreaks(state, unionScope)
  return res.breaks.length > 0 ? res.breaks : state.globalBreaks
}

export interface ResolvedLegendBreaksInfo {
  breaks: number[]
  mode: 'shared-canvas' | 'per-map'
  linkedMapId: string | null
  scopes: Scope[]
  effectiveScope: Scope
}

/** Resolve breaks & bound map/scopes metadata for a specific Legend widget */
export function resolveLegendWidgetBreaks(
  state: ExportMapBreaksInput,
  legendWidgetId: string
): ResolvedLegendBreaksInfo {
  const mode: 'shared-canvas' | 'per-map' = state.canvasSettings.colorScaleMode ?? 'shared-canvas'
  const mapWidgets = state.canvasWidgets.filter(w => w.type === 'map')
  const legendCfg = state.widgetConfigs[legendWidgetId] as LegendWidgetConfig | undefined

  if (mode === 'per-map') {
    const requestedId = legendCfg?.linkedMapId
    const matched = requestedId ? mapWidgets.find(w => w.id === requestedId) : undefined
    const targetMap = matched ?? mapWidgets[0] ?? null
    const linkedMapId = targetMap?.id ?? null
    const mapCfg = linkedMapId ? (state.widgetConfigs[linkedMapId] as MapWidgetConfig | undefined) : undefined
    const targetScope = mapCfg?.customScope ?? state.scope
    const breaks = resolveExportMapBreaks(state, linkedMapId, true)
    return { breaks, mode, linkedMapId, scopes: [targetScope], effectiveScope: targetScope }
  }

  const scopes =
    mapWidgets.length > 0
      ? mapWidgets.map(w => (state.widgetConfigs[w.id] as MapWidgetConfig | undefined)?.customScope ?? state.scope)
      : [state.scope]
  const effectiveScope = getExportUnionScope(state.canvasWidgets, state.widgetConfigs, state.scope)
  const breaks = resolveExportMapBreaks(state, null, true)
  return { breaks, mode, linkedMapId: null, scopes, effectiveScope }
}

export type LegendBandsInput = ExportMapBreaksInput &
  Pick<
    AppState,
    | 'breaksStart'
    | 'palette'
    | 'customColors'
    | 'colorMode'
    | 'pointStyle'
    | 'pointCategoryVisual'
    | 'pointCategoryStyles'
    | 'ingestionMode'
  > &
  Partial<
    Pick<
      AppState,
      | 'pointColor'
      | 'pointColorStrategy'
      | 'kdeKernel'
      | 'kdeBandwidthMode'
      | 'kdeBandwidthKm'
      | 'kdeScaleMode'
      | 'kdeWeighted'
      | 'language'
    >
  >

/** Resolve full LegendBandItem[] for a specific Legend widget in Export Canvas */
export function resolveLegendWidgetBands(
  state: LegendBandsInput,
  legendWidgetId: string
): LegendBandItem[] {
  const { breaks, effectiveScope } = resolveLegendWidgetBreaks(state, legendWidgetId)
  return computeActiveLegendBands({
    globalBreaks: breaks,
    breaksStart: state.breaksStart,
    palette: state.palette,
    customColors: state.customColors,
    geoMode: state.geoMode,
    colorMode: state.colorMode,
    pointStyle: state.pointStyle,
    pointColor: state.pointColor,
    pointColorStrategy: state.pointColorStrategy,
    kdeKernel: state.kdeKernel,
    kdeBandwidthMode: state.kdeBandwidthMode,
    kdeBandwidthKm: state.kdeBandwidthKm,
    kdeScaleMode: state.kdeScaleMode,
    kdeWeighted: state.kdeWeighted,
    scope: effectiveScope,
    scaleScope: effectiveScope,
    adminLevel: state.adminLevel,
    language: state.language,
    pointCategoryVisual: state.pointCategoryVisual,
    pointCategoryStyles: state.pointCategoryStyles,
    rawRows: state.rawRows,
    dataKeys: state.dataKeys,
    periods: state.periods,
    ingestionMode: state.ingestionMode,
  })
}
