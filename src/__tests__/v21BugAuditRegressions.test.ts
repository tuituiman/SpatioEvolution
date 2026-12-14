import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'

const { uiStoreMap } = vi.hoisted(() => ({
  uiStoreMap: new Map<string, unknown>(),
}))

vi.mock('../data/db', () => ({
  db: {
    datasets: {
      put: vi.fn().mockResolvedValue(undefined),
      toArray: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(undefined),
      bulkDelete: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    uiState: {
      put: vi.fn().mockImplementation(async (entry: { key: string; value: unknown }) => {
        uiStoreMap.set(entry.key, entry.value)
      }),
      get: vi.fn().mockImplementation(async (key: string) =>
        uiStoreMap.has(key) ? { key, value: uiStoreMap.get(key) } : null
      ),
      toArray: vi.fn().mockImplementation(async () =>
        Array.from(uiStoreMap.entries()).map(([key, value]) => ({ key, value }))
      ),
      clear: vi.fn().mockImplementation(async () => {
        uiStoreMap.clear()
      }),
    },
  },
}))

import {
  clearKdeCache,
  computeKdeGlobalStats,
  computeKdeGrid,
  computeSilvermanBandwidthKm,
} from '../map/kdeEngine'
import { getActiveCoordinatesSlice, getCoordinateKdeSurface, resolveCoordinatePointColor, type PointRecord } from '../map/pointLayer'
import { buildLegendBands, calcBreaks } from '../map/mapController'
import { parseToKey, parseWideTimeHeader } from '../data/dateParser'
import { buildDictionary, clearCumulativeCache } from '../data/aggregator'
import { locationResolver } from '../data/locationResolver'
import { quantizeTransparentGifFrame } from '../core/offlineEncoder'
import { computeActiveLegendBands } from '../utils/legendHelpers'
import { resolveLegendWidgetBands } from '../utils/exportScaleEngine'
import { resolveChartAreas } from '../utils/scopeHelpers'
import { useAppStore } from '../store/useAppStore'

const MASTER_FIXTURE = {
  p: {
    '52': 'ลำปาง',
    '50': 'เชียงใหม่',
  },
  a: {
    '5201': ['เมืองลำปาง', '52'] as [string, string],
    '5213': ['เมืองปาน', '52'] as [string, string],
    '5001': ['เมืองเชียงใหม่', '50'] as [string, string],
  },
  t: {
    '500101': ['ศรีภูมิ', '5001'] as [string, string],
  },
}

describe('v2.1 Full System Bug Audit Regressions', () => {
  beforeAll(() => {
    const internal = locationResolver as unknown as {
      _processData: (data: typeof MASTER_FIXTURE) => void
    }
    internal._processData(MASTER_FIXTURE)
    locationResolver.addEnglishName('52', 'Lampang')
    locationResolver.addEnglishName('5201', 'Mueang Lampang')
    locationResolver.addEnglishName('5213', 'Mueang Pan')
  })

  beforeEach(() => {
    uiStoreMap.clear()
    clearKdeCache()
    clearCumulativeCache()
    useAppStore.setState({
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      dictionary: {},
      periods: [],
      currentStep: 0,
      isCumulative: false,
      selectedPeriods: new Set<string>(),
      timelineStartKey: null,
      timelineEndKey: null,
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
      canvasWidgets: [],
      widgetConfigs: {},
    })
  })

  it('KDE nationwide small bandwidth (h=1..5km over 14° span) never drops points to zero', () => {
    // North Thailand (Chiang Rai ~20.0) to South Thailand (Songkhla ~6.5)
    const nationwide = [
      { lat: 20.0, lng: 99.8, weight: 5 },
      { lat: 6.5, lng: 100.5, weight: 8 },
    ]
    const grid = computeKdeGrid({
      points: nationwide,
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 1.5,
      weighted: true,
      gridMaxDim: 160,
    })
    expect(grid).not.toBeNull()
    expect(grid!.maxDensity).toBeGreaterThan(0)

    const gStats = computeKdeGlobalStats({
      cacheKey: 'nationwide-small-h',
      periodSlices: [nationwide],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 1.5,
      weighted: true,
      isCumulative: false,
      startIdx: 0,
    })
    expect(gStats.globalMaxDensity).toBeGreaterThan(0)
  })

  it('KDE unweighted cumulative mode deduplicates repeated coordinates and uses lazy slices on cache hit', () => {
    const ptSlice = [{ lat: 13.75, lng: 100.5, weight: 1 }]
    const onePeriod = computeKdeGlobalStats({
      cacheKey: 'cum-dedup-1',
      periodSlices: [ptSlice],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      isCumulative: true,
      startIdx: 0,
    })
    const fivePeriods = computeKdeGlobalStats({
      cacheKey: 'cum-dedup-5',
      periodSlices: [ptSlice, ptSlice, ptSlice, ptSlice, ptSlice],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      isCumulative: true,
      startIdx: 0,
    })
    expect(fivePeriods.globalMaxDensity).toBeCloseTo(onePeriod.globalMaxDensity, 5)

    let buildCount = 0
    const lazySlice = () => {
      buildCount += 1
      return [ptSlice]
    }
    computeKdeGlobalStats({
      cacheKey: 'lazy-cache-test',
      periodCount: 1,
      periodSlices: lazySlice,
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      isCumulative: false,
      startIdx: 0,
    })
    computeKdeGlobalStats({
      cacheKey: 'lazy-cache-test',
      periodCount: 1,
      periodSlices: lazySlice,
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      isCumulative: false,
      startIdx: 0,
    })
    expect(buildCount).toBe(1)
  })

  it('KDE rejects swapped/out-of-range coordinates without inverted bounds or weight coercion', () => {
    const swapped = computeKdeGrid({
      points: [{ lat: 100.5, lng: 13.75, weight: 3 }],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: true,
    })
    expect(swapped).toBeNull()

    const bwZeroWeight = computeSilvermanBandwidthKm([
      { lat: 13.75, lng: 100.5, weight: 0 },
      { lat: 14.0, lng: 101.0, weight: 2 },
    ])
    // Only 1 valid positive-weight point remains -> fallback 5 km
    expect(bwZeroWeight).toBe(5)
  })

  it('quantizeTransparentGifFrame handles sparse opaque pixels cleanly when scratchOpaque is larger', () => {
    const width = 4
    const height = 4
    const rgba = new Uint8Array(width * height * 4)
    // Paint only 2 opaque pixels (red & green); leave 14 transparent
    rgba[0] = 255; rgba[1] = 0; rgba[2] = 0; rgba[3] = 255
    rgba[4] = 0; rgba[5] = 255; rgba[6] = 0; rgba[7] = 255

    const scratchOpaque = new Uint8Array(width * height * 4)
    scratchOpaque.fill(123) // simulate stale bytes from previous larger frame
    const scratchIndex = new Uint8Array(width * height)

    const out = quantizeTransparentGifFrame(rgba, width, height, scratchOpaque, scratchIndex)
    expect(out.hasTransparency).toBe(true)
    expect(out.transparentIndex).toBe(0)
    expect(out.index[0]).toBeGreaterThan(0)
    expect(out.index[1]).toBeGreaterThan(0)
    expect(out.index[2]).toBe(0)
    // Palette must only contain colors from the 2 opaque pixels (red/green), not stale (123,123,123)
    const hasStaleGray = out.palette.slice(1).some(([r, g, b]) => Math.abs(r - 123) < 16 && Math.abs(g - 123) < 16 && Math.abs(b - 123) < 16)
    expect(hasStaleGray).toBe(false)
  })

  it('dateParser DDC 7-day _tryWeekStr parses 2569-W01 without +1 week shift while keeping ISO intact', () => {
    expect(parseToKey('2569-W01', 'weekly_epi')).toBe('2569-W01')
    expect(parseToKey('2569-W52', 'weekly_epi')).toBe('2569-W52')
    const wide = parseWideTimeHeader('2569-W01', 'weekly_epi')
    expect(wide).not.toBeNull()
    expect(wide!.date.getFullYear()).toBe(2025)
    expect(wide!.date.getMonth()).toBe(11) // Dec
    expect(wide!.date.getDate()).toBe(28)

    expect(parseToKey('2026-W01', 'weekly')).toBe('2026-W01')
  })

  it('resolveCoordinatePointColor ignores CSV hex when colorMode === "value" and applies it in "custom"', () => {
    const pt: PointRecord = { lat: 13.75, lng: 100.5, value: 42, color: '#ff00ff' }
    const catMap = new Map()
    const inValueMode = resolveCoordinatePointColor(pt, {
      colorMode: 'value',
      pointColorStrategy: 'value',
      pointColor: '#3b82f6',
      pointCategoryVisual: 'both',
      categoryMap: catMap,
      hasNumericVal: true,
      breaks: [1, 10, 50, 100],
      palette: 'YlOrRd',
    })
    expect(inValueMode).not.toBe('#ff00ff')

    const inCustomMode = resolveCoordinatePointColor(pt, {
      colorMode: 'custom',
      pointColorStrategy: 'value',
      pointColor: '#3b82f6',
      pointCategoryVisual: 'both',
      categoryMap: catMap,
      hasNumericVal: true,
      breaks: [1, 10, 50, 100],
      palette: 'YlOrRd',
    })
    expect(inCustomMode).toBe('#ff00ff')
  })

  it('buildLegendBands preserves mixed integer/decimal intervals and calcBreaks filters Infinity & sub-1e-15', () => {
    const bands = buildLegendBands([0.5, 1, 1.5, 2], 0.1, ['#1', '#2', '#3', '#4', '#5'])
    expect(bands.map(b => b.label)).toEqual(['0.1–0.5', '0.6–1.0', '1.1–1.5', '1.6–2.0', '>2.0'])

    const infBreaks = calcBreaks([1, Infinity, 5, 10], 4)
    expect(infBreaks.every(Number.isFinite)).toBe(true)

    const tinyBreaks = calcBreaks([1e-16, 1e-16], 4)
    expect(tinyBreaks).toHaveLength(3)
    expect(tinyBreaks[1]).toBeGreaterThan(tinyBreaks[0])
    expect(tinyBreaks[2]).toBeGreaterThan(tinyBreaks[1])
  })

  it('aggregator rejects "Infinity" values and locationResolver avoids misattributing Mueang Pan to Mueang Lampang', async () => {
    const res = await buildDictionary(
      [
        { d: '2026-01-10', p: 'Lampang', v: 'Infinity' },
        { d: '2026-01-10', p: 'Lampang', v: '7' },
      ],
      { date: 'd', province: 'p', value: 'v', district: '', subdistrict: '', lat: '', lng: '', color: '' },
      'daily'
    )
    expect(res.dictionary['2026-01-10']['52']._total).toBe(7)

    // Mueang Pan with unrecognized suffix should NOT fall back to capital Mueang Lampang (5201)
    expect(locationResolver.resolve('Lampang', 'Mueang Pan Area', '')?.aCode).not.toBe('5201')
    expect(locationResolver.resolve('Lampang', 'Mueang', '')?.aCode).toBe('5201')
  })

  it('useAppStore persists/hydrates KDE+buffer state, clamps buffer, keeps hex custom color, and rebinds deleted map widgets', async () => {
    const s = useAppStore.getState()
    s.setPointStyle('heatmap')
    s.setPointColor('#10b981')
    s.setPointColorStrategy('single')
    s.setKdeKernel('gaussian')
    s.setKdeBandwidthMode('manual')
    s.setKdeBandwidthKm(14.5)
    s.setKdeScaleMode('per-frame')
    s.setKdeWeighted(false)
    s.setKdeClipToScope(true)
    s.setKdeOpacity(0.55)
    s.setKdeShowPoints(false)
    s.setKdePointColor('#111827')
    s.setPointRadiusBuffer(10000)

    await Promise.resolve()
    // Reset in-memory values, then hydrateFromDB and confirm restoration
    useAppStore.setState({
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
    })
    await useAppStore.getState().hydrateFromDB()
    const hydrated = useAppStore.getState()
    expect(hydrated.pointStyle).toBe('heatmap')
    expect(hydrated.pointColor).toBe('#10b981')
    expect(hydrated.pointColorStrategy).toBe('single')
    expect(hydrated.kdeKernel).toBe('gaussian')
    expect(hydrated.kdeBandwidthMode).toBe('manual')
    expect(hydrated.kdeBandwidthKm).toBe(14.5)
    expect(hydrated.kdeScaleMode).toBe('per-frame')
    expect(hydrated.kdeWeighted).toBe(false)
    expect(hydrated.kdeClipToScope).toBe(true)
    expect(hydrated.kdeOpacity).toBe(0.55)
    expect(hydrated.kdeShowPoints).toBe(false)
    expect(hydrated.kdePointColor).toBe('#111827')
    expect(hydrated.pointRadiusBuffer).toBe(10000)

    // Buffer clamping
    hydrated.setPointRadiusBuffer(-5)
    expect(useAppStore.getState().pointRadiusBuffer).toBe(0)
    hydrated.setPointRadiusBuffer(50000)
    expect(useAppStore.getState().pointRadiusBuffer).toBe(10000)
    hydrated.setPointRadiusBuffer(Number.NaN)
    expect(useAppStore.getState().pointRadiusBuffer).toBe(0)

    // setNumClasses preserves scientific notation
    useAppStore.setState({ isBreaksCustomized: true, globalBreaks: [1e-7, 2e-7], numClasses: 3 })
    useAppStore.getState().setNumClasses(5)
    const expBreaks = useAppStore.getState().globalBreaks
    expect(expBreaks).toHaveLength(4)
    expect(expBreaks[2]).toBeGreaterThan(expBreaks[1])
    expect(expBreaks[3]).toBeGreaterThan(expBreaks[2])

    // setGeoMode('coordinate') preserves colorMode='custom' when hex colors + numeric value present
    useAppStore.setState({
      rawRows: [{ lat: 13.75, lng: 100.5, val: 5, col: '#ff0000' }],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: 'col' },
      ingestionMode: 'coord_static',
      colorMode: 'value',
    })
    useAppStore.getState().setGeoMode('coordinate')
    expect(useAppStore.getState().colorMode).toBe('custom')

    // deleteCanvasWidget rebinds stale linkedMapId and resolveChartAreas falls back cleanly
    useAppStore.setState({
      canvasWidgets: [
        { id: 'map-1', type: 'map', x: 0, y: 0, w: 50, h: 50, zIndex: 1 },
        { id: 'map-2', type: 'map', x: 50, y: 0, w: 50, h: 50, zIndex: 1 },
        { id: 'chart-1', type: 'chart', x: 0, y: 50, w: 50, h: 40, zIndex: 2 },
      ],
      widgetConfigs: {
        'map-1': { customScope: { region: 'all', province: '52', district: 'all', subdistrict: 'all', areas: [] } },
        'map-2': { customScope: { region: 'all', province: '50', district: 'all', subdistrict: 'all', areas: [] } },
        'chart-1': { dataSourceMode: 'linked-map', linkedMapId: 'map-1' },
      },
    })
    useAppStore.getState().deleteCanvasWidget('map-1')
    expect(useAppStore.getState().widgetConfigs['chart-1']?.linkedMapId).toBe('map-2')

    const chartAreas = resolveChartAreas({
      dataSourceMode: 'linked-map',
      linkedMapId: 'deleted-map',
      globalScope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] },
      canvasWidgets: [{ id: 'map-2', type: 'map' }],
      widgetConfigs: { 'map-2': { customScope: { region: 'all', province: '50', district: 'all', subdistrict: 'all', areas: [] } } },
      isExportPreview: true,
    })
    expect(chartAreas.areas[0]?.province).toBe('50')

    // clearAllData resets coordinate/KDE/buffer state cleanly
    await useAppStore.getState().clearAllData()
    const cleared = useAppStore.getState()
    expect(cleared.geoMode).toBe('admin')
    expect(cleared.pointStyle).toBe('cluster')
    expect(cleared.pointColor).toBe('#3b82f6')
    expect(cleared.pointColorStrategy).toBe('value')
    expect(cleared.pointRadiusBuffer).toBe(0)
  })

  it('computeActiveLegendBands uses pointColor for shape+single and shared-canvas KDE legend includes Map 2 points', () => {
    const rawRows = [
      { d: '2026-01-10', lat: 13.75, lng: 100.5, val: 10, cat: 'Type A' },
    ]
    const dataKeys = { date: 'd', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: 'cat' }
    const periods = [{ key: '2026-01-10', label: '10 Jan 2026', date: new Date(2026, 0, 10) }]

    const shapeSingle = computeActiveLegendBands({
      globalBreaks: [1, 5, 10],
      breaksStart: 1,
      palette: 'YlOrRd',
      customColors: [],
      geoMode: 'coordinate',
      colorMode: 'value',
      pointStyle: 'cluster',
      pointColorStrategy: 'single',
      pointColor: '#ec4899',
      pointCategoryVisual: 'shape',
      pointCategoryStyles: {},
      rawRows,
      dataKeys,
      periods,
      ingestionMode: 'coord_dynamic',
    })
    expect(shapeSingle).toHaveLength(1)
    expect(shapeSingle[0].color).toBe('#ec4899')

    // shared-canvas export legend: Map 1 filtered (empty), Map 2 nationwide (has points)
    useAppStore.setState({ rawRows, dataKeys, periods, ingestionMode: 'coord_dynamic', groupingMode: 'daily', currentStep: 0 })
    const kdeSharedBands = resolveLegendWidgetBands(
      {
        canvasSettings: { colorScaleMode: 'shared-canvas' },
        canvasWidgets: [
          { id: 'map-1', type: 'map', x: 0, y: 0, w: 50, h: 50, zIndex: 1 },
          { id: 'map-2', type: 'map', x: 50, y: 0, w: 50, h: 50, zIndex: 1 },
          { id: 'leg-1', type: 'legend', x: 0, y: 50, w: 20, h: 20, zIndex: 2 },
        ],
        widgetConfigs: {
          'map-1': { customScope: { region: 'all', province: '50', district: 'all', subdistrict: 'all', areas: [] } },
          'map-2': { customScope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] } },
        },
        globalBreaks: [],
        isBreaksCustomized: false,
        scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] },
        dictionary: {},
        rawRows,
        periods,
        adminLevel: 'province',
        geoMode: 'coordinate',
        isCumulative: false,
        selectedPeriods: new Set(),
        timelineStartKey: null,
        timelineEndKey: null,
        numClasses: 5,
        scaleStatsToRange: false,
        dataKeys,
        groupingMode: 'daily',
        breaksStart: 1,
        palette: 'YlOrRd',
        customColors: [],
        colorMode: 'value',
        pointStyle: 'heatmap',
        pointCategoryVisual: 'both',
        pointCategoryStyles: {},
        ingestionMode: 'coord_dynamic',
        kdeKernel: 'quartic',
        kdeBandwidthMode: 'manual',
        kdeBandwidthKm: 5,
        kdeScaleMode: 'global',
        kdeWeighted: true,
        language: 'en',
      },
      'leg-1'
    )
    expect(kdeSharedBands.length).toBeGreaterThanOrEqual(3)
    expect(kdeSharedBands[0].label).toContain('cases/km²')
  })

  it('KDE splatH > h normalizes integral with splatHSq (no >100x inflation) and preserves distinct-category multiplicity', () => {
    // 2 points ~1500 km apart with h=1.5 km -> grid cells ~10 km -> splatH >> h.
    // Normalized single-point peak must remain strictly <= 3 / (pi * h^2) (~0.424), never > 1.
    const nationwide = [
      { lat: 20.0, lng: 99.8, weight: 1 },
      { lat: 6.5, lng: 100.5, weight: 1 },
    ]
    const grid = computeKdeGrid({
      points: nationwide,
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 1.5,
      weighted: true,
      gridMaxDim: 160,
    })
    expect(grid).not.toBeNull()
    expect(grid!.maxDensity).toBeGreaterThan(0)
    expect(grid!.maxDensity).toBeLessThan(0.05)

    // Unweighted single slice vs multi-period distinct categories at same coordinate:
    const singleSliceStats = computeKdeGlobalStats({
      cacheKey: 'cat-mult-1',
      periodSlices: [[
        { lat: 13.75, lng: 100.5, weight: 1, key: '13.75000,100.50000|CatA' },
        { lat: 13.75, lng: 100.5, weight: 1, key: '13.75000,100.50000|CatB' },
      ]],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      isCumulative: false,
      startIdx: 0,
    })
    const twoSliceStats = computeKdeGlobalStats({
      cacheKey: 'cat-mult-2',
      periodSlices: [
        [
          { lat: 13.75, lng: 100.5, weight: 1, key: '13.75000,100.50000|CatA' },
          { lat: 13.75, lng: 100.5, weight: 1, key: '13.75000,100.50000|CatB' },
        ],
        [
          { lat: 13.75, lng: 100.5, weight: 1, key: '13.75000,100.50000|CatA' },
        ],
      ],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      isCumulative: true,
      startIdx: 0,
    })
    // Peak should remain 2x single-point density across cumulative slices (CatA + CatB without 3x inflation)
    expect(twoSliceStats.globalMaxDensity).toBeCloseTo(singleSliceStats.globalMaxDensity, 5)
  })

  it('getCoordinateKdeSurface handles multi-select summed global max and overridePeriodKeys with startIdx safely', () => {
    const rawRows = [
      { d: '2026-01-10', lat: 13.75, lng: 100.5, val: 5 },
      { d: '2026-01-11', lat: 13.75, lng: 100.5, val: 10 },
      { d: '2026-01-12', lat: 13.75, lng: 100.5, val: 20 },
    ]
    const dataKeys = { date: 'd', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: '' }
    const periods = [
      { key: '2026-01-10', label: '10 Jan', date: new Date(2026, 0, 10) },
      { key: '2026-01-11', label: '11 Jan', date: new Date(2026, 0, 11) },
      { key: '2026-01-12', label: '12 Jan', date: new Date(2026, 0, 12) },
    ]
    useAppStore.setState({
      rawRows,
      dataKeys,
      periods,
      ingestionMode: 'coord_dynamic',
      groupingMode: 'daily',
      currentStep: 0,
      isCumulative: false,
      selectedPeriods: new Set(['2026-01-10', '2026-01-11']),
      timelineStartKey: '2026-01-12',
    })

    const multiSlice = getActiveCoordinatesSlice()
    const multiOut = getCoordinateKdeSurface(multiSlice, {
      hasNumericVal: true,
      palette: 'YlOrRd',
      kdeKernel: 'quartic',
      kdeBandwidthMode: 'manual',
      kdeBandwidthKm: 5,
      kdeScaleMode: 'global',
      kdeWeighted: true,
      kdeOpacity: 0.75,
      skipRender: true,
    })
    // Summed weight = 5 + 10 = 15 at h=5 -> 15 * 3 / (pi * 25) ~= 0.573 (not single-frame 10 ~= 0.382)
    expect(multiOut.scaleMax).toBeGreaterThan(0.5)

    // overridePeriodKeys with 2 periods & startIdx=0 keeps peak period (val=20) even if timelineStartKey differs
    const p1Slice = getActiveCoordinatesSlice(['2026-01-10'])
    const overrideOut = getCoordinateKdeSurface(p1Slice, {
      hasNumericVal: true,
      palette: 'YlOrRd',
      kdeKernel: 'quartic',
      kdeBandwidthMode: 'manual',
      kdeBandwidthKm: 5,
      kdeScaleMode: 'global',
      kdeWeighted: true,
      kdeOpacity: 0.75,
      overridePeriodKeys: ['2026-01-10', '2026-01-12'],
      startIdx: 0,
      isCumulative: false,
      skipRender: true,
    })
    // Peak is val=20 at h=5 -> 20 * 3 / (pi * 25) ~= 0.764
    expect(overrideOut.scaleMax).toBeGreaterThan(0.68)
  })
})
