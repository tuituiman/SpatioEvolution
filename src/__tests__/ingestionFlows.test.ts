import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../data/locationResolver', () => ({
  locationResolver: {
    init: vi.fn(async () => {}),
    resolve: vi.fn((p: string) => {
      if (p.includes('เชียงใหม่')) {
        return { pCode: '50', aCode: '', tCode: '', pName: 'เชียงใหม่', aName: '', tName: '' }
      }
      if (p.includes('กรุงเทพ')) {
        return { pCode: '10', aCode: '', tCode: '', pName: 'กรุงเทพมหานคร', aName: '', tName: '' }
      }
      return null
    }),
    getByCode: vi.fn(() => null),
  },
}))

vi.mock('../map/mapController', () => ({
  PANES: { BUBBLE: { name: 'bubblePane', z: 450 } },
  COLOR_PALETTES: { YlOrRd: ['#fed976', '#fc4e2a'] },
  getMap: vi.fn(() => null),
  getColor: vi.fn(() => '#fc4e2a'),
  calcBreaks: vi.fn(() => [1, 5, 10]),
  ensureGeoLevelLoaded: vi.fn(async () => {}),
}))

vi.mock('../data/healthZones', () => ({
  getProvincesInZone: vi.fn(() => []),
  isPointInScope: vi.fn(() => true),
  resolveLocationByCoordinates: vi.fn(() => null),
  clearScopeCheckCache: vi.fn(),
}))

import { parseWideTimeHeader, isValidWideTimeHeader } from '../data/dateParser'
import { buildStaticDictionary, buildWideDictionary, makeTooltip, STATIC_KEY } from '../data/aggregator'
import { getActiveCoordinatesSlice, buildPointCategoryColorMap, isExplicitCssColor } from '../map/pointLayer'
import { useAppStore } from '../store/useAppStore'

describe('parseWideTimeHeader & isValidWideTimeHeader', () => {
  it('accepts ISO, Thai, Month, Week, and parenthesized week headers', () => {
    const p1 = parseWideTimeHeader('2026-05-01')
    expect(p1).not.toBeNull()
    expect(p1?.date.getFullYear()).toBe(2026)

    const p2 = parseWideTimeHeader('2025-05-01 (W18)')
    expect(p2).not.toBeNull()
    expect(p2?.date.getFullYear()).toBe(2025)
    expect(p2?.date.getMonth()).toBe(4)

    expect(isValidWideTimeHeader('01/05/2569')).toBe(true)
    expect(isValidWideTimeHeader('2026-W01')).toBe(true)
    expect(isValidWideTimeHeader('W05')).toBe(true)
    expect(isValidWideTimeHeader('2026-03')).toBe(true)
  })

  it('rejects extraneous non-time columns such as Station 1, หมายเหตุ, ID', () => {
    expect(isValidWideTimeHeader('Station 1')).toBe(false)
    expect(isValidWideTimeHeader('หมายเหตุ')).toBe(false)
    expect(isValidWideTimeHeader('อำเภอ')).toBe(false)
    expect(isValidWideTimeHeader('ID')).toBe(false)
    expect(isValidWideTimeHeader('Zone 2')).toBe(false)
  })
})

describe('buildStaticDictionary & makeTooltip color-only behavior', () => {
  it('stores 0 total for color-only static mode and hides value in tooltip', async () => {
    const rows = [
      { prov: 'เชียงใหม่', color: '#EF4444' },
      { prov: 'กรุงเทพมหานคร', color: '#22C55E' },
    ]
    const keys = { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: '', color: 'color' }
    const { dictionary } = await buildStaticDictionary(rows, keys)

    expect(dictionary[STATIC_KEY]['50']._total).toBe(0)
    expect(dictionary[STATIC_KEY]['50'].color).toBe('#EF4444')
    expect(dictionary[STATIC_KEY]['10']._total).toBe(0)
    expect(dictionary[STATIC_KEY]['10'].color).toBe('#22C55E')

    const tooltip = makeTooltip('เชียงใหม่', '', '', 0, 'province', true)
    expect(tooltip).toContain('จ.เชียงใหม่')
    expect(tooltip).not.toContain('Value:')
  })

  it('counts 1 per row in static mode when neither value nor color is provided', async () => {
    const rows = [{ prov: 'เชียงใหม่' }, { prov: 'เชียงใหม่' }]
    const keys = { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' }
    const { dictionary } = await buildStaticDictionary(rows, keys)

    expect(dictionary[STATIC_KEY]['50']._total).toBe(2)
  })
})

describe('buildWideDictionary extraneous column filtering', () => {
  it('drops non-time columns automatically while preserving valid date/week columns', async () => {
    const rows = [
      { prov: 'เชียงใหม่', note: 'Station 1', '2025-05-01 (W18)': 12, '2025-05-08 (W19)': 18 },
    ]
    const keys = { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' }
    const { periods, dictionary } = await buildWideDictionary(rows, keys, ['note', '2025-05-01 (W18)', '2025-05-08 (W19)'])

    expect(periods.map(p => p.key)).toEqual(['2025-05-01 (W18)', '2025-05-08 (W19)'])
    expect(periods[0].date.getFullYear()).toBe(2025)
    expect(dictionary['2025-05-01 (W18)']['50']._total).toBe(12)
  })
})

describe('pointLayer coordinate slicing & category colors', () => {
  beforeEach(() => {
    useAppStore.setState({
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      periods: [],
      currentStep: 0,
      isCumulative: false,
      selectedPeriods: new Set(),
      groupingMode: 'weekly',
      ingestionMode: 'coord_static',
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all' },
      language: 'th',
    })
  })

  it('keeps coord_static points with categories and no value column', () => {
    useAppStore.setState({
      rawRows: [
        { lat: 18.79, lng: 98.98, name: 'จุด A', gender: 'ชาย' },
        { lat: 18.80, lng: 98.99, name: 'จุด B', gender: 'หญิง' },
      ],
      dataKeys: { date: '', province: 'name', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: 'gender' },
      periods: [{ key: STATIC_KEY, label: 'ข้อมูลทั้งหมด', date: new Date() }],
      ingestionMode: 'coord_static',
    })

    const slice = getActiveCoordinatesSlice()
    expect(slice).toHaveLength(2)
    expect(slice[0].category).toBe('ชาย')
    expect(slice[1].category).toBe('หญิง')

    const catMap = buildPointCategoryColorMap(slice.map(s => s.color))
    expect(catMap.get('ชาย')).not.toBe(catMap.get('หญิง'))
    expect(isExplicitCssColor('#EF4444')).toBe(true)
    expect(isExplicitCssColor('ชาย')).toBe(false)
  })

  it('ignores non-time columns in coord_dynamic wide matrix', () => {
    useAppStore.setState({
      rawRows: [
        { lat: 18.79, lng: 98.98, station: 'Station 1', W01: 5, W02: 9 },
      ],
      dataKeys: { date: '', province: 'station', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: '' },
      periods: [
        { key: 'W01', label: 'W01', date: new Date('2026-01-05') },
        { key: 'W02', label: 'W02', date: new Date('2026-01-12') },
      ],
      currentStep: 1,
      ingestionMode: 'coord_dynamic',
    })

    const slice = getActiveCoordinatesSlice()
    expect(slice).toHaveLength(1)
    expect(slice[0].value).toBe(9)
  })

  it('treats empty/non-numeric value in coord_dynamic long mode as 0 instead of 1', () => {
    useAppStore.setState({
      rawRows: [
        { dt: '2026-01-05', lat: 18.79, lng: 98.98, val: '' },
        { dt: '2026-01-05', lat: 18.80, lng: 98.99, val: '7' },
      ],
      dataKeys: { date: 'dt', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: '' },
      periods: [{ key: '2026-W02', label: '2026-W02', date: new Date('2026-01-05') }],
      currentStep: 0,
      groupingMode: 'weekly',
      ingestionMode: 'coord_dynamic',
    })

    const slice = getActiveCoordinatesSlice()
    expect(slice).toHaveLength(1)
    expect(slice[0].value).toBe(7)
  })
})
