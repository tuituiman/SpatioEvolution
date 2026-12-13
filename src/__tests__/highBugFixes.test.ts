import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { locationResolver, PROVINCE_EN_BY_CODE } from '../data/locationResolver'
import { getScopeFilters, isInScope } from '../map/layerUtils'
import { calculateGlobalStats } from '../data/aggregator'
import { useAppStore } from '../store/useAppStore'
import { preThresholdGifRgba, normalizeTransparentGifPalette } from '../core/offlineEncoder'
import type { DateDictionary, PeriodBucket, Scope } from '../types'

const SYNTHETIC_MASTER = {
  p: { '50': 'เชียงใหม่', '77': 'ประจวบคีรีขันธ์' },
  a: {
    '5001': ['เมืองเชียงใหม่', '50'] as [string, string],
    '5002': ['จอมทอง', '50'] as [string, string],
  },
  t: {
    '500101': ['ศรีภูมิ', '5001'] as [string, string],
    '500102': ['สุเทพ', '5001'] as [string, string],
    '500201': ['บ้านหลวง', '5002'] as [string, string],
  },
}

describe('High Priority Bug Fix Regressions', () => {
  beforeAll(() => {
    // Seed real LocationResolver without mocking so EN fallback & scope resolver run end-to-end
    const resolverInternal = locationResolver as unknown as {
      _processData: (data: typeof SYNTHETIC_MASTER) => void
    }
    resolverInternal._processData(SYNTHETIC_MASTER)
  })

  beforeEach(() => {
    useAppStore.setState({
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      dictionary: {},
      periods: [],
      currentStep: 0,
      isCumulative: false,
      selectedPeriods: new Set<string>(),
      geoMode: 'admin',
      adminLevel: 'district',
      language: 'th',
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] },
      globalStats: null,
    })
  })

  it('PROVINCE_EN_BY_CODE and LocationResolver resolve English province names without external GeoJSON', () => {
    expect(Object.keys(PROVINCE_EN_BY_CODE).length).toBe(77)
    expect(PROVINCE_EN_BY_CODE['50']).toBe('Chiang Mai')
    expect(PROVINCE_EN_BY_CODE['77']).toBe('Prachuap Khiri Khan')

    expect(locationResolver.resolve('Chiang Mai')?.pCode).toBe('50')
    expect(locationResolver.resolve('chiangmai')?.pCode).toBe('50')
    expect(locationResolver.resolve('Prachuap Khiri Khan')?.pCode).toBe('77')
    expect(locationResolver.getByCode('50')?.pNameEn).toBe('Chiang Mai')
  })

  it('getScopeFilters rejects unresolved district/subdistrict and treats whole-country item as unconstrained', () => {
    const unresolvedDist = getScopeFilters({
      region: 'all',
      province: 'เชียงใหม่',
      district: 'อำเภอไม่มีจริง',
      subdistrict: 'all',
    })
    expect(isInScope('50', '5001', unresolvedDist)).toBe(false)

    const unresolvedSub = getScopeFilters({
      region: 'all',
      province: 'เชียงใหม่',
      district: 'เมืองเชียงใหม่',
      subdistrict: 'ตำบลไม่มีจริง',
    })
    expect(isInScope('50', '5001', unresolvedSub, '500101')).toBe(false)

    const wholeCountryInMulti = getScopeFilters({
      region: 'all',
      province: 'เชียงใหม่',
      district: 'all',
      subdistrict: 'all',
      areas: [
        { id: 'p:50', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#3b82f6' },
        { id: 'all', region: 'all', province: 'all', district: 'all', subdistrict: 'all', color: '#ef4444' },
      ],
    })
    expect(wholeCountryInMulti.rules).toBeNull()
    expect(wholeCountryInMulti.scopePCodes).toBeNull()
  })

  it('calculateGlobalStats preserves co-located long-format non-cumulative coordinate categories', () => {
    const scope: Scope = { region: 'all', province: 'all', district: 'all', subdistrict: 'all' }
    const rows = [
      { lat: 18.7883, lng: 98.9853, d: '2026-01-01', v: 10, c: 'Rain' },
      { lat: 18.7883, lng: 98.9853, d: '2026-01-01', v: 25, c: 'Storm' },
    ]
    const stats = calculateGlobalStats(
      {} as DateDictionary,
      [{ key: '2026-01-01', label: '2026-01-01' }],
      'province',
      scope,
      false,
      'coordinate',
      rows,
      { date: 'd', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'v', color: 'c' },
      'daily'
    )
    expect(stats.count).toBe(2)
    expect(stats.max).toBe(25)
    expect(stats.min).toBe(10)
    expect(stats.allValues.reduce((a, b) => a + b, 0)).toBe(35)
  })

  it('calculateGlobalStats supports cross-level drill-down sums when scope goes deeper than adminLevel', () => {
    const dictionary: DateDictionary = {
      '2026-01-01': {
        '50': {
          _total: 50,
          districts: {
            '5001': {
              _total: 20,
              subdistricts: {
                '500101': 12,
                '500102': 8,
              },
            },
            '5002': {
              _total: 30,
              subdistricts: {
                '500201': 30,
              },
            },
          },
        },
      },
    }

    const distScope: Scope = {
      region: 'all',
      province: 'เชียงใหม่',
      district: 'เมืองเชียงใหม่',
      subdistrict: 'สุเทพ',
    }
    const periods: PeriodBucket[] = [{ key: '2026-01-01', label: '2026-01-01' }]

    const provStats = calculateGlobalStats(dictionary, periods, 'province', distScope, false)
    expect(provStats.count).toBe(1)
    expect(provStats.max).toBe(8)
    expect(provStats.allValues).toEqual([8])

    const distStats = calculateGlobalStats(dictionary, periods, 'district', distScope, false)
    expect(distStats.count).toBe(1)
    expect(distStats.max).toBe(8)
  })

  it('useAppStore guards addScopeArea("all") and syncStats reflects multi-period selection & clears stale stats', () => {
    const dictionary: DateDictionary = {
      '2026-W01': { '50': { _total: 4, districts: {} } },
      '2026-W02': { '50': { _total: 9, districts: {} } },
    }
    useAppStore.setState({
      geoMode: 'admin',
      adminLevel: 'province',
      dictionary,
      periods: [
        { key: '2026-W01', label: '2026-W01' },
        { key: '2026-W02', label: '2026-W02' },
      ],
      selectedPeriods: new Set(['2026-W01', '2026-W02']),
      isCumulative: false,
      globalStats: {
        count: 99,
        max: 999,
        min: 999,
        mean: 999,
        median: 999,
        p25: 999,
        p75: 999,
        peak: { location: 'X', value: 999, date: '2026-W01' },
      },
    })

    const store = useAppStore.getState()
    store.addScopeArea({ region: 'all', province: 'all', district: 'all', subdistrict: 'all' })
    expect(useAppStore.getState().scope.areas ?? []).toHaveLength(0)

    store.syncStats()
    expect(useAppStore.getState().globalStats?.max).toBe(13)

    useAppStore.setState({ periods: [], selectedPeriods: new Set() })
    store.syncStats()
    expect(useAppStore.getState().globalStats).toBeNull()
  })

  it('preThresholdGifRgba and normalizeTransparentGifPalette enforce index-0 binary alpha', () => {
    const rgba = new Uint8Array([
      10, 20, 30, 50,
      200, 100, 50, 200,
    ])
    preThresholdGifRgba(rgba)
    expect(Array.from(rgba)).toEqual([
      0, 0, 0, 0,
      200, 100, 50, 255,
    ])

    const palette = [
      [200, 100, 50, 255],
      [0, 0, 0, 0],
    ]
    const index = new Uint8Array([0, 1, 1, 0])
    const res = normalizeTransparentGifPalette(palette, index)
    expect(res).toEqual({ hasTransparency: true, transparentIndex: 0 })
    expect(palette[0][3]).toBe(0)
    expect(palette[1][3]).toBe(255)
    expect(Array.from(index)).toEqual([1, 0, 0, 1])
  })
})
