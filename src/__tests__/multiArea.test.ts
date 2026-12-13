import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../data/locationResolver', () => ({
  locationResolver: {
    init: vi.fn(async () => {}),
    isReady: vi.fn(() => true),
    resolve: vi.fn((p: string, a?: string, t?: string) => {
      if (p.includes('เชียงใหม่')) {
        if (a && a.includes('เมือง')) {
          return { pCode: '50', aCode: '5001', tCode: t ? '500101' : '', pName: 'เชียงใหม่', aName: 'เมืองเชียงใหม่', tName: t || '' }
        }
        return { pCode: '50', aCode: '', tCode: '', pName: 'เชียงใหม่', aName: '', tName: '' }
      }
      if (p.includes('สงขลา')) {
        if (a && a.includes('หาดใหญ่')) {
          return { pCode: '90', aCode: '9011', tCode: '', pName: 'สงขลา', aName: 'หาดใหญ่', tName: '' }
        }
        return { pCode: '90', aCode: '', tCode: '', pName: 'สงขลา', aName: '', tName: '' }
      }
      if (p.includes('กรุงเทพ')) {
        return { pCode: '10', aCode: '', tCode: '', pName: 'กรุงเทพมหานคร', aName: '', tName: '' }
      }
      return null
    }),
    getByCode: vi.fn((code: string) => {
      if (code === '50') return { pCode: '50', aCode: '', tCode: '', pName: 'เชียงใหม่', pNameEn: 'Chiang Mai', aName: '', tName: '' }
      if (code === '5001') return { pCode: '50', aCode: '5001', tCode: '', pName: 'เชียงใหม่', aName: 'เมืองเชียงใหม่', tName: '' }
      if (code === '90') return { pCode: '90', aCode: '', tCode: '', pName: 'สงขลา', pNameEn: 'Songkhla', aName: '', tName: '' }
      if (code === '9011') return { pCode: '90', aCode: '9011', tCode: '', pName: 'สงขลา', aName: 'หาดใหญ่', tName: '' }
      if (code === '10') return { pCode: '10', aCode: '', tCode: '', pName: 'กรุงเทพมหานคร', pNameEn: 'Bangkok', aName: '', tName: '' }
      return null
    }),
  },
}))

vi.mock('../data/healthZones', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/healthZones')>()
  return {
    ...actual,
    isPointInScope: vi.fn((lat: number, _lng: number, scope: import('../types').Scope) => {
      const items = scope.areas && scope.areas.length > 0 ? scope.areas : [scope]
      return items.some(item => {
        if (item.province === 'all' && item.region === 'all') return true
        // Synthetic lat bands: Chiang Mai ~ 18.x, Bangkok ~ 13.x, Hat Yai ~ 7.x
        if (item.province.includes('เชียงใหม่')) return lat >= 18 && lat < 19.5
        if (item.province.includes('กรุงเทพ')) return lat >= 13 && lat < 14
        if (item.province.includes('สงขลา')) return lat >= 6.5 && lat < 7.5
        return false
      })
    }),
  }
})

import {
  AREA_COMPARE_PALETTE,
  makeScopeItemId,
  getActiveScopeItems,
  scopeItemToScope,
  formatScopeItemLabel,
  getNextScopeColor,
} from '../utils/scopeHelpers'
import { getScopeFilters, isInScope } from '../map/layerUtils'
import { calculateGlobalStats, calculatePerAreaSummaries } from '../data/aggregator'
import { getActiveCoordinatesSlice } from '../map/pointLayer'
import { buildLegendBands, calcBreaks } from '../map/mapController'
import { useAppStore } from '../store/useAppStore'
import type { DateDictionary, Scope } from '../types'

describe('Multi-Area Scope Engine & Actions', () => {
  beforeEach(() => {
    useAppStore.setState({
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      dictionary: {},
      periods: [],
      currentStep: 0,
      isCumulative: false,
      geoMode: 'admin',
      adminLevel: 'district',
      language: 'th',
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] },
      epiCompareMode: 'combined',
      isCompareModalOpen: false,
      compareModalMode: 'time',
    })
  })

  it('scopeHelpers formats labels, converts ScopeItem, and avoids active color collisions', () => {
    const cm = { region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all' }
    const id = makeScopeItemId(cm)
    expect(id).toBe('prov:เชียงใหม่')

    const legacyScope: Scope = { region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all' }
    const active = getActiveScopeItems(legacyScope)
    expect(active).toHaveLength(1)
    expect(active[0].province).toBe('เชียงใหม่')
    expect(active[0].color).toBe(AREA_COMPARE_PALETTE[0])

    expect(formatScopeItemLabel(active[0], 'th')).toContain('เชียงใหม่')
    expect(formatScopeItemLabel({ ...cm, district: 'เมืองเชียงใหม่', id, color: '#000' }, 'en')).toContain(
      'เมืองเชียงใหม่'
    )

    const nextColor = getNextScopeColor([active[0]])
    expect(nextColor).toBe(AREA_COMPARE_PALETTE[1])

    const single = scopeItemToScope(active[0])
    expect(single.areas).toBeUndefined()
    expect(single.province).toBe('เชียงใหม่')
  })

  it('getScopeFilters and isInScope support cross-level & cross-province unions', () => {
    const scope: Scope = {
      region: 'all',
      province: 'all',
      district: 'all',
      subdistrict: 'all',
      areas: [
        {
          id: 'all|เชียงใหม่|all|all',
          region: 'all',
          province: 'เชียงใหม่',
          district: 'all',
          subdistrict: 'all',
          color: AREA_COMPARE_PALETTE[0],
        },
        {
          id: 'all|สงขลา|หาดใหญ่|all',
          region: 'all',
          province: 'สงขลา',
          district: 'หาดใหญ่',
          subdistrict: 'all',
          color: AREA_COMPARE_PALETTE[1],
        },
      ],
    }

    const filters = getScopeFilters(scope)
    expect(filters.rules).toHaveLength(2)

    // Entire Chiang Mai province (all districts)
    expect(isInScope('50', '5001', filters)).toBe(true)
    expect(isInScope('50', '5002', filters)).toBe(true)
    // Only Hat Yai (9011) in Songkhla passes, not other districts (9001)
    expect(isInScope('90', '9011', filters)).toBe(true)
    expect(isInScope('90', '9001', filters)).toBe(false)
    // Unselected Bangkok does not pass
    expect(isInScope('10', '1001', filters)).toBe(false)
  })

  it('calculateGlobalStats deduplicates overlapping multi-area scopes and calculatePerAreaSummaries reports each area accurately', () => {
    const dictionary: DateDictionary = {
      '2025-W01': {
        '50': {
          _total: 30,
          districts: {
            '5001': { _total: 20, subdistricts: {} },
            '5002': { _total: 10, subdistricts: {} },
          },
        },
        '90': {
          _total: 25,
          districts: {
            '9011': { _total: 15, subdistricts: {} },
            '9001': { _total: 10, subdistricts: {} },
          },
        },
      },
      '2025-W02': {
        '50': {
          _total: 40,
          districts: {
            '5001': { _total: 25, subdistricts: {} },
            '5002': { _total: 15, subdistricts: {} },
          },
        },
        '90': {
          _total: 12,
          districts: {
            '9011': { _total: 12, subdistricts: {} },
          },
        },
      },
    }

    const periods = [
      { key: '2025-W01', label: 'W1', date: new Date('2025-01-05') },
      { key: '2025-W02', label: 'W2', date: new Date('2025-01-12') },
    ]

    // Overlapping selection: Chiang Mai (province) + Mueang Chiang Mai (district) + Hat Yai (district)
    const overlappingScope: Scope = {
      region: 'all',
      province: 'all',
      district: 'all',
      subdistrict: 'all',
      areas: [
        { id: 'cm', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#4f46e5' },
        { id: 'cm-mueang', region: 'all', province: 'เชียงใหม่', district: 'เมืองเชียงใหม่', subdistrict: 'all', color: '#10b981' },
        { id: 'hy', region: 'all', province: 'สงขลา', district: 'หาดใหญ่', subdistrict: 'all', color: '#f59e0b' },
      ],
    }

    const combinedStats = calculateGlobalStats(dictionary, periods, 'district', overlappingScope, false)
    // Chiang Mai (20+10+25+15 = 70, NOT double-counting 5001!) + Hat Yai (15+12 = 27) = 97
    expect(combinedStats.sum).toBe(97)
    expect(combinedStats.max).toBe(25)

    const summaries = calculatePerAreaSummaries(dictionary, periods, 'district', overlappingScope.areas!, false)
    expect(summaries).toHaveLength(3)
    expect(summaries[0].sum).toBe(70)
    expect(summaries[1].sum).toBe(45)
    expect(summaries[2].sum).toBe(27)
  })

  it('useAppStore manages multi-area actions, setScope backward-compat, epiCompareMode, and compare modal mode', () => {
    const store = useAppStore.getState()

    store.addScopeArea({ region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all' })
    store.addScopeArea({ region: 'all', province: 'สงขลา', district: 'หาดใหญ่', subdistrict: 'all' })
    // Adding duplicate area should not create duplicate entry
    store.addScopeArea({ region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all' })

    let state = useAppStore.getState()
    expect(state.scope.areas).toHaveLength(2)
    expect(state.scope.areas?.[0].color).not.toBe(state.scope.areas?.[1].color)

    // Removing first area promotes remaining area to primary legacy fields
    store.removeScopeArea(state.scope.areas![0].id)
    state = useAppStore.getState()
    expect(state.scope.areas).toHaveLength(1)
    expect(state.scope.province).toBe('สงขลา')
    expect(state.scope.district).toBe('หาดใหญ่')

    store.setEpiCompareMode('compare')
    expect(useAppStore.getState().epiCompareMode).toBe('compare')

    store.openCompareModal('areas')
    state = useAppStore.getState()
    expect(state.isCompareModalOpen).toBe(true)
    expect(state.compareModalMode).toBe('areas')

    store.closeCompareModal()
    expect(useAppStore.getState().isCompareModalOpen).toBe(false)

    store.clearScopeAreas()
    state = useAppStore.getState()
    expect(state.scope.areas).toEqual([])
    expect(state.scope.province).toBe('all')
    expect(state.scope.region).toBe('all')
  })

  it('getActiveCoordinatesSlice respects overrideScope independently of store scope', () => {
    useAppStore.setState({
      geoMode: 'coordinate',
      ingestionMode: 'coord_static',
      periods: [{ key: '__static__', label: 'Static', date: new Date() }],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'cases', color: '' },
      rawRows: [
        { lat: 18.79, lng: 98.98, cases: 12 }, // Chiang Mai band
        { lat: 13.75, lng: 100.5, cases: 30 }, // Bangkok band
        { lat: 7.0, lng: 100.47, cases: 8 },   // Songkhla band
      ],
      scope: { region: 'all', province: 'กรุงเทพมหานคร', district: 'all', subdistrict: 'all' },
    })

    // Default uses store scope (Bangkok -> 1 point)
    const bkkPts = getActiveCoordinatesSlice(['__static__'])
    expect(bkkPts).toHaveLength(1)
    expect(bkkPts[0].value).toBe(30)

    // overrideScope for Chiang Mai returns Chiang Mai point even though global scope is Bangkok
    const cmPts = getActiveCoordinatesSlice(['__static__'], {
      region: 'all',
      province: 'เชียงใหม่',
      district: 'all',
      subdistrict: 'all',
    })
    expect(cmPts).toHaveLength(1)
    expect(cmPts[0].value).toBe(12)
  })

  it('buildLegendBands eliminates redundant X-X ranges, clamps inverted starts, and preserves decimals', () => {
    const colors = ['#a', '#b', '#c', '#d', '#e']
    // Case 1: first break equals breaksStart -> single value '1' instead of '1–1'
    const bands = buildLegendBands([1, 4, 7, 10], 1, colors)
    expect(bands.map(b => b.label)).toEqual(['1', '2–4', '5–7', '8–10', '>10'])

    // Case 2: breaksStart > first break (e.g. small per-area values with global breaksStart=5) -> clamped to '2', never '5–2'
    const clamped = buildLegendBands([2, 5, 8], 5, colors)
    expect(clamped.map(b => b.label)).toEqual(['2', '3–5', '6–8', '>8'])

    // Case 3: decimals formatted with uniform precision
    const decimalBands = buildLegendBands([0.5, 1.5], 0, colors)
    expect(decimalBands.map(b => b.label)).toEqual(['0.0–0.5', '0.6–1.5', '>1.5'])
  })

  it('all-periods shared vs per-area breaks remain stable regardless of single low-count period', () => {
    const dictionary: DateDictionary = {
      '2025-W01': {
        '50': { _total: 1, districts: { '5001': { _total: 1, subdistricts: {} } } },
        '10': { _total: 2, districts: { '1001': { _total: 2, subdistricts: {} } } },
      },
      '2025-W02': {
        '50': { _total: 120, districts: { '5001': { _total: 80, subdistricts: {} }, '5002': { _total: 40, subdistricts: {} } } },
        '10': { _total: 15, districts: { '1001': { _total: 15, subdistricts: {} } } },
      },
    }
    const periods = [
      { key: '2025-W01', label: 'W1', date: new Date('2025-01-05') },
      { key: '2025-W02', label: 'W2', date: new Date('2025-01-12') },
    ]
    const unionScope: Scope = {
      region: 'all',
      province: 'all',
      district: 'all',
      subdistrict: 'all',
      areas: [
        { id: 'cm', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#4f46e5' },
        { id: 'bkk', region: 'all', province: 'กรุงเทพมหานคร', district: 'all', subdistrict: 'all', color: '#10b981' },
      ],
    }

    const sharedStats = calculateGlobalStats(dictionary, periods, 'district', unionScope, false)
    const sharedBreaks = calcBreaks(sharedStats.allValues, 4)
    expect(sharedBreaks[sharedBreaks.length - 1]).toBeGreaterThanOrEqual(40)

    const bkkOnly = calculateGlobalStats(
      dictionary,
      periods,
      'district',
      { region: 'all', province: 'กรุงเทพมหานคร', district: 'all', subdistrict: 'all' },
      false
    )
    const bkkBreaks = calcBreaks(bkkOnly.allValues, 4)
    expect(bkkBreaks[bkkBreaks.length - 1]).toBeLessThan(sharedBreaks[sharedBreaks.length - 1])
  })
})
