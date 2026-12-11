import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../data/locationResolver', () => ({
  locationResolver: {
    init: vi.fn(async () => {}),
    resolve: vi.fn((p: string) => {
      if (p.includes('เชียงใหม่')) {
        return { pCode: '50', aCode: '5001', tCode: '', pName: 'เชียงใหม่', aName: 'เมืองเชียงใหม่', tName: '' }
      }
      return null
    }),
    getByCode: vi.fn(() => null),
  },
}))

vi.mock('../data/healthZones', () => ({
  getProvincesInZone: vi.fn(() => []),
  isPointInScope: vi.fn(() => true),
  resolveLocationByCoordinates: vi.fn(() => ({
    pCode: '50',
    aCode: '5001',
    tCode: '500101',
    pName: 'เชียงใหม่',
    aName: 'เมืองเชียงใหม่',
    tName: 'ศรีภูมิ',
  })),
  clearScopeCheckCache: vi.fn(),
}))

vi.mock('../map/mapController', () => ({
  PANES: { BUBBLE: { name: 'bubblePane', z: 450 } },
  COLOR_PALETTES: { YlOrRd: ['#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c'] },
  getMap: vi.fn(() => null),
  getColor: vi.fn(() => '#fc4e2a'),
  calcBreaks: vi.fn((vals: number[]) => {
    if (vals.length === 0) return []
    const sorted = [...vals].sort((a, b) => a - b)
    return [sorted[0], sorted[sorted.length - 1]]
  }),
  ensureGeoLevelLoaded: vi.fn(async () => {}),
}))

import { drawShapeOnCanvas, getShapeSvgPath, POINT_SHAPES } from '../map/pointShapes'
import { getPointCategoryEntries, hasNumericPointValues, POINT_CATEGORY_PALETTE } from '../map/pointLayer'
import { buildStaticDictionary, calculateGlobalStats, STATIC_KEY } from '../data/aggregator'
import { useAppStore } from '../store/useAppStore'

describe('pointShapes Canvas & SVG helpers', () => {
  it('draws all 6 shapes on CanvasRenderingContext2D and generates non-empty SVG paths', () => {
    for (const shape of POINT_SHAPES) {
      const calls: string[] = []
      const ctx = {
        beginPath: () => calls.push('beginPath'),
        arc: () => calls.push('arc'),
        rect: () => calls.push('rect'),
        moveTo: () => calls.push('moveTo'),
        lineTo: () => calls.push('lineTo'),
        closePath: () => calls.push('closePath'),
      } as unknown as CanvasRenderingContext2D

      drawShapeOnCanvas(ctx, 100, 100, 8, shape)
      expect(calls[0]).toBe('beginPath')
      expect(calls.length).toBeGreaterThan(1)

      const path = getShapeSvgPath(10, 10, 7, shape)
      expect(path.startsWith('M')).toBe(true)
      expect(path.length).toBeGreaterThan(5)
    }
  })
})

describe('getPointCategoryEntries & overrides', () => {
  it('auto-assigns rotating colors & 6 shapes (wrapping shapes after 6) and honors user overrides', () => {
    const rows = [
      { cat: 'Cat-1' },
      { cat: 'Cat-2' },
      { cat: 'Cat-3' },
      { cat: 'Cat-4' },
      { cat: 'Cat-5' },
      { cat: 'Cat-6' },
      { cat: 'Cat-7' },
      { cat: '#FF0000' }, // explicit hex should not become category entry
    ]
    const keys = { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: 'cat' }
    const entries = getPointCategoryEntries(rows, keys, {
      'Cat-2': { color: '#112233', shape: 'star' },
    })

    expect(entries).toHaveLength(7)
    expect(entries[0]).toEqual({ label: 'Cat-1', color: POINT_CATEGORY_PALETTE[0], shape: 'circle' })
    expect(entries[1]).toEqual({ label: 'Cat-2', color: '#112233', shape: 'star' })
    expect(entries[6]).toEqual({ label: 'Cat-7', color: POINT_CATEGORY_PALETTE[6], shape: 'circle' })
  })
})

describe('calculateGlobalStats in coordinate mode', () => {
  it('computes per-point stats (not summed by area) for Static, Dynamic Long, and Wide Matrix', () => {
    const keysStatic = { date: '', province: 'name', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'rain', color: '' }
    const staticRows = [
      { name: 'St1', lat: 18.79, lng: 98.98, rain: 10 },
      { name: 'St2', lat: 18.80, lng: 98.99, rain: 40 },
    ]
    const staticPeriods = [{ key: STATIC_KEY, label: 'All', date: new Date('2026-01-01') }]
    const staticStats = calculateGlobalStats({}, staticPeriods, 'district', { region: 'all', province: 'all', district: 'all' }, false, 'coordinate', staticRows, keysStatic, 'weekly')
    expect(staticStats.allValues).toEqual([10, 40])
    expect(staticStats.max).toBe(40)
    expect(staticStats.min).toBe(10)

    const keysLong = { date: 'dt', province: 'name', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'rain', color: '' }
    const longRows = [
      { dt: '2026-01-05', name: 'St1', lat: 18.79, lng: 98.98, rain: 12 },
      { dt: '2026-01-05', name: 'St2', lat: 18.80, lng: 98.99, rain: 28 },
    ]
    const longPeriods = [{ key: '2026-W02', label: '2026-W02', date: new Date('2026-01-05') }]
    const longStats = calculateGlobalStats({}, longPeriods, 'district', { region: 'all', province: 'all', district: 'all' }, false, 'coordinate', longRows, keysLong, 'weekly')
    expect(longStats.allValues).toEqual([12, 28])
    expect(longStats.max).toBe(28)

    const keysWide = { date: '', province: 'name', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: '' }
    const wideRows = [
      { name: 'St1', lat: 18.79, lng: 98.98, W01: 5, W02: 15 },
      { name: 'St2', lat: 18.80, lng: 98.99, W01: 20, W02: 30 },
    ]
    const widePeriods = [
      { key: 'W01', label: 'W01', date: new Date('2026-01-05') },
      { key: 'W02', label: 'W02', date: new Date('2026-01-12') },
    ]
    const wideStats = calculateGlobalStats({}, widePeriods, 'district', { region: 'all', province: 'all', district: 'all' }, false, 'coordinate', wideRows, keysWide, 'weekly')
    expect(wideStats.allValues).toEqual([5, 15, 20, 30])
    expect(wideStats.max).toBe(30)

    const wideCumStats = calculateGlobalStats({}, widePeriods, 'district', { region: 'all', province: 'all', district: 'all' }, true, 'coordinate', wideRows, keysWide, 'weekly')
    expect(wideCumStats.allValues).toEqual([20, 50])
    expect(wideCumStats.max).toBe(50)
  })
})

describe('coordinate-to-admin point counting & hasNumericPointValues', () => {
  beforeEach(() => {
    useAppStore.setState({
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      dictionary: {},
      periods: [],
      geoMode: 'coordinate',
      colorMode: 'custom',
      adminLevel: 'district',
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all' },
      isCumulative: false,
      selectedPeriods: new Set(),
      globalBreaks: [],
      isBreaksCustomized: false,
    })
  })

  it('counts 1 per point in buildStaticDictionary for coord_static with non-CSS category, and keeps admin_static color-only at 0', async () => {
    const coordRows = [
      { lat: 18.79, lng: 98.98, cat: 'ชาย' },
      { lat: 18.80, lng: 98.99, cat: 'หญิง' },
    ]
    const coordKeys = { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: 'cat' }
    const coordRes = await buildStaticDictionary(coordRows, coordKeys)
    expect(coordRes.dictionary[STATIC_KEY]['50']._total).toBe(2)
    expect(coordRes.dictionary[STATIC_KEY]['50'].color).toBeUndefined()

    const adminRows = [{ prov: 'เชียงใหม่', col: '#EF4444' }]
    const adminKeys = { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: '', color: 'col' }
    const adminRes = await buildStaticDictionary(adminRows, adminKeys)
    expect(adminRes.dictionary[STATIC_KEY]['50']._total).toBe(0)
    expect(adminRes.dictionary[STATIC_KEY]['50'].color).toBe('#EF4444')
  })

  it('setGeoMode("admin") switches non-CSS custom colorMode back to value and recalculates area breaks', async () => {
    const rows = [
      { lat: 18.79, lng: 98.98, cat: 'ชาย' },
      { lat: 18.80, lng: 98.99, cat: 'หญิง' },
    ]
    const keys = { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: 'cat' }
    const { dictionary, periods } = await buildStaticDictionary(rows, keys)

    useAppStore.setState({
      rawRows: rows,
      dataKeys: keys,
      dictionary,
      periods,
      geoMode: 'coordinate',
      colorMode: 'custom',
      adminLevel: 'district',
    })

    useAppStore.getState().setGeoMode('admin')

    const state = useAppStore.getState()
    expect(state.geoMode).toBe('admin')
    expect(state.colorMode).toBe('value')
    expect(state.globalStats?.sum).toBe(2)
    expect(state.globalBreaks.length).toBeGreaterThan(0)
  })

  it('hasNumericPointValues returns true for Wide Matrix coordinate datasets even when dataKeys.value is empty', () => {
    const result = hasNumericPointValues({
      rawRows: [{ lat: 18.79, lng: 98.98, W01: 10, W02: 20 }],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: '' },
      periods: [
        { key: 'W01', label: 'W01', date: new Date('2026-01-05') },
        { key: 'W02', label: 'W02', date: new Date('2026-01-12') },
      ],
      ingestionMode: 'coord_dynamic',
    })
    expect(result).toBe(true)
  })
})
