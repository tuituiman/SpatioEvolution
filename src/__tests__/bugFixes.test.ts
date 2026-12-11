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
    getByCode: vi.fn((code: string) => {
      if (code === '50') return { pCode: '50', aCode: '', tCode: '', pName: 'เชียงใหม่', pNameEn: 'Chiang Mai', aName: '', tName: '' }
      if (code === '10') return { pCode: '10', aCode: '', tCode: '', pName: 'กรุงเทพมหานคร', pNameEn: 'Bangkok', aName: '', tName: '' }
      return null
    }),
  },
}))

vi.mock('../data/healthZones', () => ({
  getProvincesInZone: vi.fn(() => []),
  isPointInScope: vi.fn(() => true),
  resolveLocationByCoordinates: vi.fn(() => null),
  clearScopeCheckCache: vi.fn(),
}))

import { repairMojibake } from '../data/thaiNormalizer'
import { detectEncoding } from '../data/encoding'
import { parseDate, parseWideTimeHeader } from '../data/dateParser'
import {
  buildStaticDictionary,
  buildWideDictionary,
  buildCumulativeSlice,
  calculateGlobalStats,
  STATIC_KEY,
} from '../data/aggregator'
import { getActiveCoordinatesSlice } from '../map/pointLayer'
import { getNextStartValue } from '../map/mapController'
import { calculateArrayStats, calculateGlobalBreaks } from '../data/statsEngine'
import { useAppStore } from '../store/useAppStore'

describe('Stage 1–3 Bug Fix Regressions', () => {
  beforeEach(() => {
    useAppStore.setState({
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      dictionary: {},
      periods: [],
      currentStep: 0,
      timelineStartKey: null,
      timelineEndKey: null,
      isCumulative: false,
      isPlaying: false,
      selectedPeriods: new Set<string>(),
      lastClickedPeriod: null,
      groupingMode: 'weekly',
      ingestionMode: 'admin_dynamic',
      geoMode: 'admin',
      adminLevel: 'province',
      language: 'th',
      yearFormat: 'be',
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all' },
    })
  })

  it('repairMojibake uses fatal UTF-8 and preserves valid Thai without replacement characters', () => {
    const intact = 'โรงพยาบาลมหาราชนครเชียงใหม่'
    expect(repairMojibake(intact)).toBe(intact)
    const bogus = 'เธxyz_not_valid_utf8'
    expect(repairMojibake(bogus)).toBe(bogus)
    expect(repairMojibake(bogus)).not.toContain('\uFFFD')
  })

  it('detectEncoding rejects truncated UTF-8 sequence at EOF as windows-874', () => {
    // 0xE0 starts a 3-byte UTF-8 sequence, truncated at EOF (2 bytes total)
    const truncated = new Uint8Array([0x41, 0xE0, 0xB8])
    expect(detectEncoding(truncated)).toBe('windows-874')
  })

  it('parseDate parses ISO timestamps with BE/CE years, rejects invalid compact rollover & out-of-range weeks, and restricts native fallback', () => {
    const beIso = parseDate('2569-05-15T10:30:00')
    expect(beIso).not.toBeNull()
    expect(beIso!.getFullYear()).toBe(2026)
    expect(beIso!.getMonth()).toBe(4)
    expect(beIso!.getDate()).toBe(15)

    // Invalid compact calendar date (Feb 30) must return null rather than rolling over to March
    expect(parseDate('20260230')).toBeNull()

    // Ambiguous pure numeric string without month name must return null
    expect(parseDate('12-34')).toBeNull()
    // Valid English native month string still parses
    const nat = parseDate('May 15, 2026')
    expect(nat).not.toBeNull()
    expect(nat!.getFullYear()).toBe(2026)

    // Week bounds: W00 and W54 invalid, W53 valid
    expect(parseDate('2026-W00')).toBeNull()
    expect(parseDate('2026-W54')).toBeNull()
    expect(parseDate('2026-W53')).not.toBeNull()
  })

  it('parseWideTimeHeader classifies daily, parenthesized weekly, monthly, yearly, and raw week headers accurately', () => {
    expect(parseWideTimeHeader('2026-05-01')?.labelMode).toBe('daily')
    expect(parseWideTimeHeader('2025-05-01 (W18)')?.labelMode).toBe('weekly')
    expect(parseWideTimeHeader('2026-03')?.labelMode).toBe('monthly')
    expect(parseWideTimeHeader('2026')?.labelMode).toBe('yearly')
    expect(parseWideTimeHeader('W05')?.labelMode).toBe('raw')
  })

  it('buildStaticDictionary counts 1 in Admin mode when custom color column is empty or non-CSS category', async () => {
    const rows = [
      { prov: 'เชียงใหม่', cat: 'เสี่ยงสูง' },
      { prov: 'กรุงเทพมหานคร', cat: '' },
    ]
    const keys = { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: '', color: 'cat' }
    const { dictionary } = await buildStaticDictionary(rows, keys)
    expect(dictionary[STATIC_KEY]['50']._total).toBe(1)
    expect(dictionary[STATIC_KEY]['10']._total).toBe(1)
  })

  it('buildCumulativeSlice honors startIndex and avoids cache collision for distinct period slices', () => {
    const periods = [
      { key: '2026-01', label: 'Jan', date: new Date('2026-01-01') },
      { key: '2026-02', label: 'Feb', date: new Date('2026-02-01') },
      { key: '2026-03', label: 'Mar', date: new Date('2026-03-01') },
    ]
    const dict = {
      '2026-01': { '50': { _total: 10, districts: {} } },
      '2026-02': { '50': { _total: 20, districts: {} } },
      '2026-03': { '50': { _total: 30, districts: {} } },
    }

    const fromFeb = buildCumulativeSlice(dict, periods, 2, 1).__cumulative__
    expect(fromFeb['50']._total).toBe(50)

    const altPeriods = [
      { key: '2026-01', label: 'Jan', date: new Date('2026-01-01') },
      { key: '2026-02', label: 'Feb', date: new Date('2026-02-01') },
      { key: '2026-04', label: 'Apr', date: new Date('2026-04-01') },
    ]
    const altDict = {
      '2026-01': { '50': { _total: 10, districts: {} } },
      '2026-02': { '50': { _total: 99, districts: {} } },
      '2026-04': { '50': { _total: 1, districts: {} } },
    }
    const sliceA = buildCumulativeSlice(dict, [periods[0], periods[2]], 1, 0).__cumulative__
    const reordered = [altPeriods[0], { ...periods[1], key: '2026-04' }]
    const sliceB = buildCumulativeSlice(dict, reordered, 1, 0).__cumulative__
    const altFull = buildCumulativeSlice(altDict, altPeriods, 2, 0).__cumulative__

    expect(sliceA['50']._total).toBe(40)
    expect(sliceB['50']._total).toBe(10)
    expect(altFull['50']._total).toBe(110)
  })

  it('calculateGlobalStats excludes unresolved code 99, interpolates quantiles, and aggregates duplicate Wide coordinate stations', () => {
    const periods = [{ key: 'p1', label: 'P1', date: new Date('2026-01-01') }]
    const adminDict = {
      p1: {
        '10': { _total: 10, districts: {} },
        '50': { _total: 20, districts: {} },
        '52': { _total: 30, districts: {} },
        '53': { _total: 40, districts: {} },
        '99': { _total: 999, districts: {} },
      },
    }
    const adminStats = calculateGlobalStats(
      adminDict,
      periods,
      'province',
      { region: 'all', province: 'all', district: 'all' },
      false,
      'admin'
    )
    expect(adminStats.max).toBe(40)
    expect(adminStats.count).toBe(4)
    expect(adminStats.median).toBe(25)
    expect(adminStats.p25).toBe(17.5)
    expect(adminStats.p75).toBe(32.5)

    // Wide coordinate mode with duplicate station coordinates should sum per station
    const wideRows = [
      { lat: 18.79, lng: 98.98, name: 'St1-a', '2026-01': 5 },
      { lat: 18.79, lng: 98.98, name: 'St1-b', '2026-01': 7 },
    ]
    const widePeriods = [{ key: '2026-01', label: 'Jan 2026', date: new Date('2026-01-01') }]
    const coordKeys = { date: '', province: 'name', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: '' }
    const wideStats = calculateGlobalStats({}, widePeriods, 'province', { region: 'all', province: 'all', district: 'all' }, false, 'coordinate', wideRows, coordKeys, 'monthly')
    expect(wideStats.allValues).toEqual([12])
    expect(wideStats.max).toBe(12)
  })

  it('getActiveCoordinatesSlice respects timelineStartKey in cumulative mode and aggregates duplicate moving points', () => {
    const periods = [
      { key: '2026-01', label: 'Jan', date: new Date('2026-01-01') },
      { key: '2026-02', label: 'Feb', date: new Date('2026-02-01') },
      { key: '2026-03', label: 'Mar', date: new Date('2026-03-01') },
    ]
    useAppStore.setState({
      geoMode: 'coordinate',
      ingestionMode: 'coord_dynamic',
      groupingMode: 'monthly',
      periods,
      currentStep: 2,
      isCumulative: true,
      timelineStartKey: '2026-02',
      dataKeys: { date: 'dt', province: 'name', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: 'grp' },
      rawRows: [
        { dt: '2026-01-10', lat: 18.79, lng: 98.98, name: 'P1', val: 100, grp: 'A' },
        { dt: '2026-02-10', lat: 18.79, lng: 98.98, name: 'P1', val: 5, grp: 'A' },
        { dt: '2026-03-10', lat: 18.79, lng: 98.98, name: 'P1', val: 8, grp: 'A' },
        { dt: '2026-03-10', lat: 18.79, lng: 98.98, name: 'P1', val: 3, grp: 'B' },
      ],
    })
    const slice = getActiveCoordinatesSlice()
    expect(slice).toHaveLength(2)
    expect(slice.find(p => p.category === 'A')?.value).toBe(13)
    expect(slice.find(p => p.category === 'B')?.value).toBe(3)
  })

  it('getNextStartValue handles scientific notation safely', () => {
    expect(getNextStartValue(10)).toBe(11)
    expect(getNextStartValue(1.25)).toBe(1.26)
    expect(getNextStartValue(1e-7)).toBeCloseTo(2e-7, 12)
    expect(Number.isFinite(getNextStartValue(1e21))).toBe(true)
  })

  it('statsEngine filters non-finite numbers and uses fractional padding for small ranges', () => {
    const stats = calculateArrayStats([NaN, Infinity, 2, 4, -Infinity])
    expect(stats.min).toBe(2)
    expect(stats.max).toBe(4)
    expect(stats.mean).toBe(3)

    const smallBreaks = calculateGlobalBreaks([0.1, 0.2])
    expect(smallBreaks).toHaveLength(5)
    expect(smallBreaks[4]).toBeLessThan(2)
  })

  it('useAppStore resets selection on setPeriods, guards empty periods, and relabels Wide Matrix dated periods on language/yearFormat switch', async () => {
    const store = useAppStore.getState()

    // Empty periods safety
    store.setTimelineStartKey('missing')
    store.nextStep()
    store.prevStep()
    expect(useAppStore.getState().currentStep).toBe(0)

    // Wide Matrix relabeling
    const wideRows = [{ prov: 'เชียงใหม่', '2026-03': 10 }]
    const wideKeys = { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' }
    const { dictionary, periods } = await buildWideDictionary(wideRows, wideKeys, ['2026-03'])

    useAppStore.setState({
      selectedPeriods: new Set(['x']),
      lastClickedPeriod: 'x',
      isPlaying: true,
      ingestionMode: 'admin_dynamic',
      dataKeys: wideKeys,
      dictionary,
    })
    store.setPeriods(periods)
    expect(useAppStore.getState().selectedPeriods.size).toBe(0)
    expect(useAppStore.getState().isPlaying).toBe(false)

    store.setYearFormat('ce')
    store.setLanguage('en')
    const relabeled = useAppStore.getState().periods[0].label
    expect(relabeled).toContain('2026')
    expect(relabeled).toContain('March')
  })
})
