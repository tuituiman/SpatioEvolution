import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import {
  buildDictionary,
  buildCumulativeSlice,
  clearCumulativeCache,
  getLocKeys,
  getDictValue,
} from '../data/aggregator'
import { generatePeriods, parseDate } from '../data/dateParser'
import { locationResolver } from '../data/locationResolver'
import { findProvinceInProps, formatAdminName } from '../data/thaiNormalizer'
import { calcBreaks, getColor } from '../map/mapController'
import { resolveLabelCollisions } from '../utils/labelCollision'
import { applyLabelLimitFilter } from '../utils/labelFilter'
import { resolveChartAreas } from '../utils/scopeHelpers'
import { useAppStore } from '../store/useAppStore'
import { en } from '../locales/en'
import { th } from '../locales/th'
import type { DateDictionary, PeriodBucket, Scope } from '../types'

const MASTER_FIXTURE = {
  p: {
    '14': 'พระนครศรีอยุธยา',
    '46': 'กาฬสินธุ์',
    '50': 'เชียงใหม่',
  },
  a: {
    '1401': ['พระนครศรีอยุธยา', '14'] as [string, string],
    '4601': ['เมืองกาฬสินธุ์', '46'] as [string, string],
    '5001': ['เมืองเชียงใหม่', '50'] as [string, string],
    '5002': ['จอมทอง', '50'] as [string, string],
  },
  t: {
    '500101': ['ศรีภูมิ', '5001'] as [string, string],
    '500102': ['พระสิงห์', '5001'] as [string, string],
  },
}

describe('System Bug Audit & Performance Optimizations Regressions', () => {
  beforeAll(() => {
    const internal = locationResolver as unknown as {
      _processData: (data: typeof MASTER_FIXTURE) => void
    }
    internal._processData(MASTER_FIXTURE)
  })

  beforeEach(() => {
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
      adminLevel: 'province',
      numClasses: 5,
      globalBreaks: [1, 5, 10, 50],
      isBreaksCustomized: false,
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] },
      globalStats: null,
      scaleStatsToRange: false,
    })
  })

  describe('aggregator fixes', () => {
    it('clamps negative values when aggregating explicit-color rows', async () => {
      const { dictionary } = await buildDictionary(
        [
          { date: '2025-01-01', province: 'เชียงใหม่', color: '#ef4444', cases: 10 },
          { date: '2025-01-01', province: 'เชียงใหม่', color: '#3b82f6', cases: -4 },
        ],
        {
          date: 'date',
          province: 'province',
          district: '',
          subdistrict: '',
          lat: '',
          lng: '',
          value: 'cases',
          color: 'color',
        },
        'daily'
      )

      const val = getDictValue(dictionary, '2025-01-01', 'เชียงใหม่', '', '', 'province', '50')
      expect(val).toBe(10)
    })

    it('composes 2-digit subdistrict T_code with pCode + aCode in getLocKeys', () => {
      const keys = getLocKeys(
        {
          P_code: '50',
          A_code: '01',
          T_code: '2',
          P_name_t: 'เชียงใหม่',
          A_name_t: 'เมืองเชียงใหม่',
          T_name_t: 'พระสิงห์',
        },
        'subdistrict'
      )
      expect(keys.pCode).toBe('50')
      expect(keys.aCode).toBe('5001')
      expect(keys.tCode).toBe('500102')
    })

    it('computes accurate cumulative slices across forward, backward, and startIndex changes', () => {
      const periods: PeriodBucket[] = [
        { key: '2025-01', label: 'Jan 2025', date: new Date('2025-01-01') },
        { key: '2025-02', label: 'Feb 2025', date: new Date('2025-02-01') },
        { key: '2025-03', label: 'Mar 2025', date: new Date('2025-03-01') },
      ]
      const dict: DateDictionary = {
        '2025-01': {
          '50': { _total: 5, districts: { '5001': { _total: 5, subdistricts: {} } } },
        },
        '2025-02': {
          '50': { _total: 7, districts: { '5001': { _total: 7, subdistricts: {} } } },
        },
        '2025-03': {
          '50': { _total: 3, districts: { '5001': { _total: 3, subdistricts: {} } } },
        },
      }

      const step2From0 = buildCumulativeSlice(dict, periods, 2, 0)
      expect(step2From0.__cumulative__?.['50']?._total).toBe(15)
      expect(step2From0.__cumulative__?.['50']?.districts['5001']?._total).toBe(15)

      // Non-contiguous startIndex jump must invalidate/bypass stale start=0 cache
      const step2From1 = buildCumulativeSlice(dict, periods, 2, 1)
      expect(step2From1.__cumulative__?.['50']?._total).toBe(10)

      // Backward step from start=0
      const step0From0 = buildCumulativeSlice(dict, periods, 0, 0)
      expect(step0From0.__cumulative__?.['50']?._total).toBe(5)
    })
  })

  describe('dateParser & thaiNormalizer & locationResolver', () => {
    it('generatePeriods returns [] when startDate > endDate and guards fractional non-serial numbers', () => {
      expect(generatePeriods(new Date('2025-05-01'), new Date('2025-01-01'), 'monthly', 'en', 'CE')).toEqual([])

      // Fractional numbers below Excel threshold must NOT coerce to bare years 1900 / 2500
      expect(parseDate(1900.5)).toBeNull()
      expect(parseDate(2500.5)).toBeNull()
      // Integer years & valid Excel serials > 20000 still parse cleanly
      expect(parseDate(2025)?.getFullYear()).toBe(2025)
      expect(parseDate(45000.5)).not.toBeNull()
    })

    it('locationResolver resolves 4/6-digit codes in province field and handles Mueang aliases', () => {
      const fromDistCode = locationResolver.resolve('5002', '', '')
      expect(fromDistCode?.pCode).toBe('50')
      expect(fromDistCode?.aCode).toBe('5002')

      const fromSubCode = locationResolver.resolve('500101', '', '')
      expect(fromSubCode?.pCode).toBe('50')
      expect(fromSubCode?.aCode).toBe('5001')
      expect(fromSubCode?.tCode).toBe('500101')

      expect(locationResolver.resolve('กาฬสินธุ์', 'เมืองกาฬสินธุ์', '')?.aCode).toBe('4601')
      expect(locationResolver.resolve('พระนครศรีอยุธยา', 'เมืองพระนครศรีอยุธยา', '')?.aCode).toBe('1401')
    })

    it('thaiNormalizer prioritizes province keys in findProvinceInProps and strips เขต/แขวง in formatAdminName', () => {
      const prov = findProvinceInProps({
        description: 'เดินทางมาจากเชียงใหม่',
        province_name: 'ภูเก็ต',
      })
      expect(prov).toBe('ภูเก็ต')

      expect(formatAdminName('เขตบางรัก', 'a')).toBe('อ.บางรัก')
      expect(formatAdminName('แขวงสีลม', 't')).toBe('ต.สีลม')
    })
  })

  describe('mapController, labelCollision, labelFilter & scopeHelpers', () => {
    it('calcBreaks handles numClasses <= 1 and scientific-notation decimals, getColor guards NaN/Infinity', () => {
      expect(calcBreaks([1, 2, 3], 1)).toEqual([])
      expect(calcBreaks([1, 2, 3], 0)).toEqual([])

      const sci = calcBreaks([1e-7, 2e-7, 3e-7], 5)
      expect(sci.length).toBe(4)
      sci.forEach(v => expect(Number.isFinite(v)).toBe(true))

      expect(getColor(Number.NaN, [1, 5, 10], 'YlOrRd')).toBe('transparent')
      expect(getColor(Number.POSITIVE_INFINITY, [1, 5, 10], 'YlOrRd')).toBe('transparent')
    })

    it('resolveLabelCollisions separates overlapping labels and respects manual locks', () => {
      const res = resolveLabelCollisions(
        [
          { id: 'deep-high', cx: 200, cy: 200, width: 70, height: 24, manualDx: 0, manualDy: 0, isUpper: false, val: 500 },
          { id: 'deep-low', cx: 205, cy: 202, width: 70, height: 24, manualDx: 0, manualDy: 0, isUpper: false, val: 10 },
          { id: 'upper-locked', cx: 200, cy: 200, width: 80, height: 24, manualDx: 15, manualDy: -10, isUpper: true, val: 0 },
        ],
        { enabled: true, containerWidth: 600, containerHeight: 500 }
      )

      // Locked label retains exact manual offset
      expect(res.get('upper-locked')).toEqual({
        dx: 15,
        dy: -10,
        autoShifted: false,
        showAutoLeader: false,
      })

      // Lower-value deepest label shifts away from centroid collision
      const lowPos = res.get('deep-low')!
      expect(lowPos.dx !== 0 || lowPos.dy !== 0).toBe(true)
      expect(lowPos.autoShifted).toBe(true)
    })

    it('applyLabelLimitFilter handles region:<id> items in perArea multi-scope mode', () => {
      const multiScope: Scope = {
        region: 'all',
        province: 'all',
        district: 'all',
        subdistrict: 'all',
        areas: [
          { id: 'r1', region: '1', province: 'all', district: 'all', subdistrict: 'all', color: '#ef4444' },
          { id: 'r13', region: '13', province: 'all', district: 'all', subdistrict: 'all', color: '#3b82f6' },
        ],
      }

      const filtered = applyLabelLimitFilter(
        [
          { id: 'region:1', val: 120 },
          { id: 'region:13', val: 85 },
          { id: 'region:2', val: 999 },
        ],
        {
          limit: 'top-5',
          threshold: 0,
          scope: multiScope,
          geoMode: 'admin',
          perArea: true,
        }
      )

      const ids = filtered.map(it => it.id)
      expect(ids).toContain('region:1')
      expect(ids).toContain('region:13')
      expect(ids).not.toContain('region:2')
    })

    it('resolveChartAreas deduplicates colliding scope colors across map widgets', () => {
      const globalScope: Scope = { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] }
      const { areas, autoMulti } = resolveChartAreas({
        dataSourceMode: 'auto-canvas',
        globalScope,
        canvasWidgets: [
          { id: 'map-1', type: 'map', x: 0, y: 0, w: 50, h: 100, zIndex: 1 },
          { id: 'map-2', type: 'map', x: 50, y: 0, w: 50, h: 100, zIndex: 1 },
        ],
        widgetConfigs: {
          'map-1': {
            customScope: {
              region: '1',
              province: 'all',
              district: 'all',
              subdistrict: 'all',
              areas: [{ id: 'a1', region: '1', province: 'all', district: 'all', subdistrict: 'all', color: '#ef4444' }],
            },
          },
          'map-2': {
            customScope: {
              region: '2',
              province: 'all',
              district: 'all',
              subdistrict: 'all',
              areas: [{ id: 'a2', region: '2', province: 'all', district: 'all', subdistrict: 'all', color: '#ef4444' }],
            },
          },
        },
        isExportPreview: true,
      })

      expect(autoMulti).toBe(true)
      expect(areas).toHaveLength(2)
      expect(areas[0].color).not.toBe(areas[1].color)
    })
  })

  describe('useAppStore guards', () => {
    it('setNumClasses preserves custom breaks (without calling syncStats) when isBreaksCustomized is true', () => {
      useAppStore.setState({
        periods: [{ key: '2025-01', label: 'Jan 2025', date: new Date('2025-01-01') }],
        dictionary: { '2025-01': { '50': { _total: 42, districts: {} } } },
        globalBreaks: [5, 25, 100],
        isBreaksCustomized: true,
        globalStats: null,
      })

      useAppStore.getState().setNumClasses(7)
      expect(useAppStore.getState().numClasses).toBe(7)
      expect(useAppStore.getState().isBreaksCustomized).toBe(true)
      expect(useAppStore.getState().globalBreaks).toEqual([5, 25, 100, 175, 250, 325])
      // Skipped syncStats() so globalStats remains untouched
      expect(useAppStore.getState().globalStats).toBeNull()
    })

    it('syncs scoped range stats safely when timelineStartKey > timelineEndKey', () => {
      const periods: PeriodBucket[] = [
        { key: '2025-01', label: 'Jan 2025', date: new Date('2025-01-01') },
        { key: '2025-02', label: 'Feb 2025', date: new Date('2025-02-01') },
        { key: '2025-03', label: 'Mar 2025', date: new Date('2025-03-01') },
      ]
      const dictionary: DateDictionary = {
        '2025-01': { '50': { _total: 10, districts: {} } },
        '2025-02': { '50': { _total: 20, districts: {} } },
        '2025-03': { '50': { _total: 30, districts: {} } },
      }
      useAppStore.setState({
        periods,
        dictionary,
        scaleStatsToRange: true,
        timelineStartKey: '2025-03',
        timelineEndKey: '2025-01',
        currentStep: 0,
      })

      useAppStore.getState().syncStats()
      const gs = useAppStore.getState().globalStats
      expect(gs).not.toBeNull()
      // Normalized range includes 2025-01..2025-03 so max single-period _total is 30
      expect(gs!.max).toBe(30)
      expect(gs!.sum).toBe(60)
    })
  })

  describe('locale parity (EN & TH)', () => {
    it('maintains identical keys, placeholders, non-empty translations, and clean EN strings', () => {
      const enKeys = Object.keys(en).sort()
      const thKeys = Object.keys(th).sort()
      expect(enKeys).toEqual(thKeys)

      const extractPlaceholders = (s: string) =>
        [...new Set(s.match(/\{[a-zA-Z0-9_]+\}/g) ?? [])].sort()

      for (const k of enKeys as Array<keyof typeof en>) {
        const ev = en[k]
        const tv = th[k]
        expect(ev.trim().length, `Empty EN string for key: ${k}`).toBeGreaterThan(0)
        expect(tv.trim().length, `Empty TH string for key: ${k}`).toBeGreaterThan(0)
        expect(extractPlaceholders(ev), `Placeholder mismatch for key: ${k}`).toEqual(extractPlaceholders(tv))
        if (k !== 'lang_th') {
          expect(/[\u0E00-\u0E7F]/.test(ev), `Thai character leaked into EN key: ${k}`).toBe(false)
        }
      }
    })
  })
})
