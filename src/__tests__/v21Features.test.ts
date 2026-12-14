import { describe, it, expect, beforeEach } from 'vitest'
import { applyLabelLimitFilter } from '../utils/labelFilter'
import { resolveLabelCollisions, estimateLabelBox } from '../utils/labelCollision'
import { getBorderLevelStyles } from '../map/borderLayer'
import {
  MAX_EXPORT_MAPS,
  MAX_EXPORT_CHARTS,
  MAX_EXPORT_LEGENDS,
  MAX_EXPORT_TITLES,
  useAppStore,
  type MapWidgetConfig,
  type ChartWidgetConfig,
  type LegendWidgetConfig,
  type TitleWidgetConfig,
} from '../store/useAppStore'
import { resolveChartAreas } from '../utils/scopeHelpers'
import { resolveExportMapBreaks, resolveLegendWidgetBands } from '../utils/exportScaleEngine'
import { locationResolver } from '../data/locationResolver'
import { th } from '../locales/th'
import { en } from '../locales/en'
import type { DateDictionary, Scope } from '../types'

describe('SpatioEvolution v2.1 Features', () => {
  beforeEach(() => {
    useAppStore.setState({
      scope: { region: 'all', province: 'all', district: 'all', subdistrict: 'all', areas: [] },
      canvasWidgets: [],
      widgetConfigs: {},
      selectedWidgetId: null,
      mapLabelTopPerArea: true,
      mapLabelAvoidOverlap: true,
    })
  })

  describe('applyLabelLimitFilter (per-area Top-N & modes)', () => {
    const items = [
      // Province 50 (Chiang Mai — in Region 1)
      { id: '5001', val: 100, pCode: '50', aCode: '5001', tCode: '' },
      { id: '5002', val: 80, pCode: '50', aCode: '5002', tCode: '' },
      { id: '5003', val: 60, pCode: '50', aCode: '5003', tCode: '' },
      { id: '5004', val: 0, pCode: '50', aCode: '5004', tCode: '' },
      // Province 51 (Lamphun — also in Region 1)
      { id: '5101', val: 15, pCode: '51', aCode: '5101', tCode: '' },
      { id: '5102', val: 10, pCode: '51', aCode: '5102', tCode: '' },
      { id: '5103', val: 0, pCode: '51', aCode: '5103', tCode: '' },
    ]

    // Use two provinces with > 5 items total, testing Top-5 per area vs combined
    const multiProvItems = [
      { id: '5001', val: 100, pCode: '50', aCode: '5001', tCode: '' },
      { id: '5002', val: 90, pCode: '50', aCode: '5002', tCode: '' },
      { id: '5003', val: 80, pCode: '50', aCode: '5003', tCode: '' },
      { id: '5004', val: 70, pCode: '50', aCode: '5004', tCode: '' },
      { id: '5005', val: 60, pCode: '50', aCode: '5005', tCode: '' },
      { id: '5006', val: 50, pCode: '50', aCode: '5006', tCode: '' },
      { id: '5101', val: 12, pCode: '51', aCode: '5101', tCode: '' },
      { id: '5102', val: 8, pCode: '51', aCode: '5102', tCode: '' },
      { id: '5103', val: 0, pCode: '51', aCode: '5103', tCode: '' },
    ]

    const twoProvScope: Scope = {
      region: 'all',
      province: 'all',
      district: 'all',
      subdistrict: 'all',
      areas: [
        { id: 'prov:เชียงใหม่', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#3b82f6' },
        { id: 'prov:ลำพูน', region: 'all', province: 'ลำพูน', district: 'all', subdistrict: 'all', color: '#ef4444' },
      ],
    }

    it('takes top-5 separately per selected area when perArea=true and skips val<=0', () => {
      const result = applyLabelLimitFilter(multiProvItems, {
        limit: 'top-5',
        threshold: 1,
        scope: twoProvScope,
        geoMode: 'admin',
        perArea: true,
      })
      const ids = result.map(r => r.id)
      // Chiang Mai contributes top 5 (5001..5005, excluding 5006)
      expect(ids).toEqual(['5001', '5002', '5003', '5004', '5005', '5101', '5102'])
      // Zero-value area 5103 is excluded
      expect(ids).not.toContain('5103')
      expect(ids).not.toContain('5006')
    })

    it('ranks globally across combined areas when perArea=false', () => {
      const result = applyLabelLimitFilter(multiProvItems, {
        limit: 'top-5',
        threshold: 1,
        scope: twoProvScope,
        geoMode: 'admin',
        perArea: false,
      })
      expect(result.map(r => r.id)).toEqual(['5001', '5002', '5003', '5004', '5005'])
    })

    it('deduplicates overlapping scopes (Region 1 + Chiang Mai)', () => {
      const overlapScope: Scope = {
        region: 'all',
        province: 'all',
        district: 'all',
        subdistrict: 'all',
        areas: [
          { id: 'region:1', region: '1', province: 'all', district: 'all', subdistrict: 'all', color: '#3b82f6' },
          { id: 'prov:เชียงใหม่', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#ef4444' },
        ],
      }
      const result = applyLabelLimitFilter(items, {
        limit: 'top-5',
        threshold: 1,
        scope: overlapScope,
        geoMode: 'admin',
        perArea: true,
      })
      const ids = result.map(r => r.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).toEqual(['5001', '5002', '5003', '5101', '5102'])
    })

    it('handles single-area scope, threshold, and all filters cleanly', () => {
      const singleScope: Scope = { region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', areas: [] }
      expect(
        applyLabelLimitFilter(multiProvItems, { limit: 'top-5', threshold: 1, scope: singleScope, geoMode: 'admin', perArea: true }).map(r => r.id)
      ).toEqual(['5001', '5002', '5003', '5004', '5005'])

      expect(
        applyLabelLimitFilter(multiProvItems, { limit: 'threshold', threshold: 80, scope: twoProvScope, geoMode: 'admin', perArea: true }).map(r => r.id)
      ).toEqual(['5001', '5002', '5003'])

      expect(
        applyLabelLimitFilter(multiProvItems, { limit: 'all', threshold: 80, scope: twoProvScope, geoMode: 'admin', perArea: true })
      ).toHaveLength(multiProvItems.length)
    })

    it('excludes val <= 0 even in single-area and combined Top-N modes (no 0-value Top 5 fillers)', () => {
      const singleWithZeros = [
        { id: '5501', val: 1, pCode: '55', aCode: '5501', tCode: '' },
        { id: '5502', val: 0, pCode: '55', aCode: '5502', tCode: '' },
        { id: '5503', val: 0, pCode: '55', aCode: '5503', tCode: '' },
        { id: '5504', val: 0, pCode: '55', aCode: '5504', tCode: '' },
      ]
      const nanScope: Scope = { region: 'all', province: 'น่าน', district: 'all', subdistrict: 'all', areas: [] }
      expect(
        applyLabelLimitFilter(singleWithZeros, { limit: 'top-5', threshold: 1, scope: nanScope, geoMode: 'admin', perArea: true }).map(r => r.id)
      ).toEqual(['5501'])
      expect(
        applyLabelLimitFilter(singleWithZeros, { limit: 'top-5', threshold: 1, scope: nanScope, geoMode: 'admin', perArea: false }).map(r => r.id)
      ).toEqual(['5501'])
    })
  })

  describe('getBorderLevelStyles parity', () => {
    it('returns bottom-to-top crisp border styles across admin levels for dark and white bg', () => {
      expect(getBorderLevelStyles('province', false)).toEqual([
        { level: 'province', color: '#ffffff', weight: 1.5, opacity: 0.85 },
      ])
      expect(getBorderLevelStyles('district', false)).toEqual([
        { level: 'district', color: '#cbd5e1', weight: 0.8, opacity: 0.75 },
        { level: 'province', color: '#ffffff', weight: 1.8, opacity: 1.0 },
      ])
      expect(getBorderLevelStyles('subdistrict', true)).toEqual([
        { level: 'subdistrict', color: '#64748b', weight: 0.5, opacity: 0.75 },
        { level: 'district', color: '#334155', weight: 1.2, opacity: 0.85 },
        { level: 'province', color: '#0f172a', weight: 2.0, opacity: 1.0 },
      ])
    })
  })

  describe('resolveLabelCollisions automatic overlap avoidance', () => {
    it('keeps non-overlapping labels at (0, 0)', () => {
      const box = estimateLabelBox('เวียงแหง (6)', 10)
      const map = resolveLabelCollisions(
        [
          { id: 'd1', cx: 100, cy: 80, width: box.width, height: box.height, manualDx: 0, manualDy: 0, isUpper: false, val: 6 },
          { id: 'd2', cx: 220, cy: 240, width: box.width, height: box.height, manualDx: 0, manualDy: 0, isUpper: false, val: 2 },
        ],
        { enabled: true, containerWidth: 400, containerHeight: 400, scale: 1 }
      )
      expect(map.get('d1')).toEqual({ dx: 0, dy: 0, autoShifted: false, showAutoLeader: false })
      expect(map.get('d2')).toEqual({ dx: 0, dy: 0, autoShifted: false, showAutoLeader: false })
    })

    it('shifts overlapping upper province title away from peak district label without leader line', () => {
      const distBox = estimateLabelBox('เมืองเชียงใหม่ (2)', 10)
      const provBox = estimateLabelBox('เชียงใหม่', 13)
      const map = resolveLabelCollisions(
        [
          { id: 'prov', cx: 180, cy: 220, width: provBox.width, height: provBox.height, manualDx: 0, manualDy: 0, isUpper: true, val: 10 },
          { id: '5001', cx: 180, cy: 218, width: distBox.width, height: distBox.height, manualDx: 0, manualDy: 0, isUpper: false, val: 2 },
        ],
        { enabled: true, containerWidth: 400, containerHeight: 450, scale: 1 }
      )
      const distRes = map.get('5001')!
      const provRes = map.get('prov')!
      expect(distRes.dx).toBe(0)
      expect(distRes.dy).toBe(0)
      expect(provRes.autoShifted).toBe(true)
      expect(Math.hypot(provRes.dx, provRes.dy)).toBeGreaterThan(15)
      expect(provRes.showAutoLeader).toBe(false)
    })

    it('keeps higher-value district at centroid, shifts lower-value district with leader line, and respects manual drag locks', () => {
      const box = estimateLabelBox('แม่ออน (1)', 10)
      const map = resolveLabelCollisions(
        [
          { id: 'locked', cx: 200, cy: 200, width: box.width, height: box.height, manualDx: 15, manualDy: -10, isUpper: false, val: 1 },
          { id: 'high', cx: 215, cy: 190, width: box.width, height: box.height, manualDx: 0, manualDy: 0, isUpper: false, val: 8 },
          { id: 'low', cx: 215, cy: 192, width: box.width, height: box.height, manualDx: 0, manualDy: 0, isUpper: false, val: 1 },
        ],
        { enabled: true, containerWidth: 500, containerHeight: 500, scale: 1 }
      )
      expect(map.get('locked')).toEqual({ dx: 15, dy: -10, autoShifted: false, showAutoLeader: false })
      expect(map.get('high')!.autoShifted).toBe(true)
      expect(map.get('low')!.autoShifted).toBe(true)
      expect(map.get('low')!.showAutoLeader).toBe(true)

      const disabled = resolveLabelCollisions(
        [
          { id: 'a', cx: 100, cy: 100, width: box.width, height: box.height, manualDx: 0, manualDy: 0, isUpper: false, val: 5 },
          { id: 'b', cx: 100, cy: 100, width: box.width, height: box.height, manualDx: 0, manualDy: 0, isUpper: false, val: 2 },
        ],
        { enabled: false, containerWidth: 400, containerHeight: 400, scale: 1 }
      )
      expect(disabled.get('a')).toEqual({ dx: 0, dy: 0, autoShifted: false, showAutoLeader: false })
      expect(disabled.get('b')).toEqual({ dx: 0, dy: 0, autoShifted: false, showAutoLeader: false })
    })
  })

  describe('useAppStore multi-map widgets, showBaseMap, mapLabelTopPerArea & mapLabelAvoidOverlap', () => {
    it('defaults mapLabelTopPerArea and mapLabelAvoidOverlap to true and toggles cleanly', () => {
      expect(useAppStore.getState().mapLabelTopPerArea).toBe(true)
      expect(useAppStore.getState().mapLabelAvoidOverlap).toBe(true)
      useAppStore.getState().setMapLabelTopPerArea(false)
      useAppStore.getState().setMapLabelAvoidOverlap(false)
      expect(useAppStore.getState().mapLabelTopPerArea).toBe(false)
      expect(useAppStore.getState().mapLabelAvoidOverlap).toBe(false)
    })

    it('supports independent showBaseMap override per map widget', () => {
      useAppStore.getState().addCanvasWidget('map')
      useAppStore.getState().addCanvasWidget('map')
      const [map1, map2] = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')
      useAppStore.getState().setWidgetConfig(map2.id, { showBaseMap: false })
      expect((useAppStore.getState().widgetConfigs[map1.id] as MapWidgetConfig).showBaseMap).toBeUndefined()
      expect((useAppStore.getState().widgetConfigs[map2.id] as MapWidgetConfig).showBaseMap).toBe(false)
    })

    it('adds up to MAX_EXPORT_MAPS map widgets with unique IDs and refuses extra beyond cap', () => {
      for (let i = 0; i < MAX_EXPORT_MAPS + 2; i++) {
        useAppStore.getState().addCanvasWidget('map')
      }
      const maps = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')
      expect(maps).toHaveLength(MAX_EXPORT_MAPS)
      expect(new Set(maps.map(m => m.id)).size).toBe(MAX_EXPORT_MAPS)
    })

    it('stores independent customScope per map widget without mutating global scope', () => {
      const globalScope: Scope = { region: '1', province: 'all', district: 'all', subdistrict: 'all', areas: [] }
      useAppStore.setState({ scope: globalScope })
      useAppStore.getState().addCanvasWidget('map')
      useAppStore.getState().addCanvasWidget('map')
      const [map1, map2] = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')

      const customScope2: Scope = { region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all' }
      useAppStore.getState().setWidgetConfig(map2.id, { customScope: customScope2 })

      const cfg1 = useAppStore.getState().widgetConfigs[map1.id] as MapWidgetConfig
      const cfg2 = useAppStore.getState().widgetConfigs[map2.id] as MapWidgetConfig
      expect(cfg1.customScope).toBeUndefined()
      expect(cfg2.customScope).toEqual(customScope2)
      expect(useAppStore.getState().scope).toEqual(globalScope)
    })

    it('enforces multi-widget caps (4 maps, 4 charts, 4 legends, 6 titles), initializes 2nd+ title custom text, and auto-links 2nd+ chart to matching map', () => {
      expect(MAX_EXPORT_MAPS).toBe(4)
      expect(MAX_EXPORT_CHARTS).toBe(4)
      expect(MAX_EXPORT_LEGENDS).toBe(4)
      expect(MAX_EXPORT_TITLES).toBe(6)

      for (let i = 0; i < MAX_EXPORT_TITLES + 2; i++) {
        useAppStore.getState().addCanvasWidget('title')
      }
      const titles = useAppStore.getState().canvasWidgets.filter(w => w.type === 'title')
      expect(titles).toHaveLength(MAX_EXPORT_TITLES)
      expect((useAppStore.getState().widgetConfigs[titles[0].id] as TitleWidgetConfig).customTitle).toBeUndefined()
      expect((useAppStore.getState().widgetConfigs[titles[1].id] as TitleWidgetConfig).customTitle).toBeTruthy()

      for (let i = 0; i < MAX_EXPORT_LEGENDS + 2; i++) {
        useAppStore.getState().addCanvasWidget('legend')
      }
      expect(useAppStore.getState().canvasWidgets.filter(w => w.type === 'legend')).toHaveLength(MAX_EXPORT_LEGENDS)

      useAppStore.getState().addCanvasWidget('map')
      useAppStore.getState().addCanvasWidget('map')
      const maps = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')

      for (let i = 0; i < MAX_EXPORT_CHARTS + 2; i++) {
        useAppStore.getState().addCanvasWidget('chart')
      }
      const charts = useAppStore.getState().canvasWidgets.filter(w => w.type === 'chart')
      expect(charts).toHaveLength(MAX_EXPORT_CHARTS)
      const chart2Cfg = useAppStore.getState().widgetConfigs[charts[1].id] as ChartWidgetConfig
      expect(chart2Cfg.dataSourceMode).toBe('linked-map')
      expect(chart2Cfg.linkedMapId).toBe(maps[1].id)
    })

    it('applies map settings atomically across all map widgets via applyMapSettingsToAll', () => {
      useAppStore.setState({
        canvasSettings: {
          ...useAppStore.getState().canvasSettings,
          transparentBg: true,
        },
      })
      useAppStore.getState().addCanvasWidget('map')
      useAppStore.getState().addCanvasWidget('map')
      const maps = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')

      useAppStore.getState().applyMapSettingsToAll({
        showBaseMap: true,
        showLabelCallouts: true,
        borderRadius: 16,
        boxShadow: false,
      })

      for (const m of maps) {
        const cfg = useAppStore.getState().widgetConfigs[m.id] as MapWidgetConfig
        expect(cfg.showBaseMap).toBe(true)
        expect(cfg.showLabelCallouts).toBe(true)
        expect(cfg.borderRadius).toBe(16)
        expect(cfg.boxShadow).toBe(false)
      }
      expect(useAppStore.getState().canvasSettings.transparentBg).toBe(false)

      // Toggling transparentBg should preserve global showBaseMap & widget overrides, and sync false across all maps
      useAppStore.getState().setCanvasSettings({ transparentBg: true })
      expect(useAppStore.getState().showBaseMap).toBe(true)
      expect((useAppStore.getState().widgetConfigs[maps[1].id] as MapWidgetConfig).showBaseMap).toBe(true)
      useAppStore.getState().setCanvasSettings({ transparentBg: false })
      expect(useAppStore.getState().showBaseMap).toBe(true)

      useAppStore.getState().applyMapSettingsToAll({ showBaseMap: false })
      for (const m of maps) {
        expect((useAppStore.getState().widgetConfigs[m.id] as MapWidgetConfig).showBaseMap).toBe(false)
      }
      expect(useAppStore.getState().showBaseMap).toBe(false)
    })

    it('resolves chart areas for auto-canvas, linked-map, custom-areas, and global modes', () => {
      const globalScope: Scope = {
        region: 'all',
        province: 'เชียงใหม่',
        district: 'all',
        subdistrict: 'all',
        areas: [{ id: 'prov:เชียงใหม่', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#3b82f6' }],
      }
      const nanScope: Scope = {
        region: 'all',
        province: 'น่าน',
        district: 'all',
        subdistrict: 'all',
        areas: [{ id: 'prov:น่าน', region: 'all', province: 'น่าน', district: 'all', subdistrict: 'all', color: '#ef4444' }],
      }
      const canvasWidgets = [
        { id: 'map-1', type: 'map' },
        { id: 'map-2', type: 'map' },
      ]
      const widgetConfigs = {
        'map-1': { type: 'map' },
        'map-2': { type: 'map', customScope: nanScope },
      }

      const autoRes = resolveChartAreas({
        dataSourceMode: 'auto-canvas',
        globalScope,
        canvasWidgets,
        widgetConfigs,
        isExportPreview: true,
      })
      expect(autoRes.areas.map(a => a.province)).toEqual(['เชียงใหม่', 'น่าน'])
      expect(autoRes.autoMulti).toBe(true)

      const linkedRes = resolveChartAreas({
        dataSourceMode: 'linked-map',
        linkedMapId: 'map-2',
        globalScope,
        canvasWidgets,
        widgetConfigs,
        isExportPreview: true,
      })
      expect(linkedRes.areas.map(a => a.province)).toEqual(['น่าน'])

      const customRes = resolveChartAreas({
        dataSourceMode: 'custom-areas',
        customAreas: [{ id: 'region:1', region: '1', province: 'all', district: 'all', subdistrict: 'all', color: '#10b981' }],
        globalScope,
        canvasWidgets,
        widgetConfigs,
        isExportPreview: true,
      })
      expect(customRes.areas).toHaveLength(1)
      expect(customRes.areas[0].region).toBe('1')

      const globalRes = resolveChartAreas({
        dataSourceMode: 'global',
        globalScope,
        canvasWidgets,
        widgetConfigs,
        isExportPreview: true,
      })
      expect(globalRes.areas.map(a => a.province)).toEqual(['เชียงใหม่'])
    })

    it('recalculates shared globalBreaks from union scope of all export map widgets', () => {
      ;(locationResolver as unknown as {
        _processData: (d: { p: Record<string, string>; a: Record<string, [string, string]>; t: Record<string, [string, string]> }) => void
      })._processData({ p: { '50': 'เชียงใหม่', '55': 'น่าน' }, a: {}, t: {} })

      const dictionary: DateDictionary = {
        '2024-W01': {
          '50': { _total: 12, districts: {} },
          '55': { _total: 95, districts: {} },
        },
      }
      useAppStore.setState({
        geoMode: 'admin',
        adminLevel: 'province',
        dictionary,
        periods: [{ key: '2024-W01', label: '2024-W01' }],
        isCumulative: false,
        selectedPeriods: new Set<string>(),
        isBreaksCustomized: true,
        numClasses: 5,
        globalBreaks: [1, 2, 3, 4, 5],
        scope: {
          region: 'all',
          province: 'เชียงใหม่',
          district: 'all',
          subdistrict: 'all',
          areas: [{ id: 'prov:เชียงใหม่', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#3b82f6' }],
        },
      })
      useAppStore.getState().addCanvasWidget('map')
      useAppStore.getState().addCanvasWidget('map')
      const maps = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')
      useAppStore.getState().setWidgetConfig(maps[1].id, {
        customScope: {
          region: 'all',
          province: 'น่าน',
          district: 'all',
          subdistrict: 'all',
          areas: [{ id: 'prov:น่าน', region: 'all', province: 'น่าน', district: 'all', subdistrict: 'all', color: '#ef4444' }],
        },
      })

      useAppStore.getState().recalculateBreaksFromExportMaps()
      const stateAfter = useAppStore.getState()
      expect(stateAfter.isBreaksCustomized).toBe(false)
      expect(stateAfter.globalStats?.max).toBe(95)
      expect(stateAfter.globalBreaks.length).toBeGreaterThan(0)
      expect(stateAfter.globalBreaks[stateAfter.globalBreaks.length - 1]).toBeGreaterThan(12)
    })

    it('auto-resolves shared union breaks without mutating Explorer globalBreaks and supports independent per-map legends via generatePerMapLegends', () => {
      ;(locationResolver as unknown as {
        _processData: (d: { p: Record<string, string>; a: Record<string, [string, string]>; t: Record<string, [string, string]> }) => void
      })._processData({ p: { '50': 'เชียงใหม่', '55': 'น่าน' }, a: {}, t: {} })

      const dictionary: DateDictionary = {
        '2024-W01': {
          '50': { _total: 12, districts: {} },
          '55': { _total: 500, districts: {} },
        },
      }
      useAppStore.setState(s => ({
        geoMode: 'admin',
        adminLevel: 'province',
        dictionary,
        periods: [{ key: '2024-W01', label: '2024-W01' }],
        isCumulative: false,
        selectedPeriods: new Set<string>(),
        isBreaksCustomized: false,
        numClasses: 5,
        globalBreaks: [1, 3, 6, 9, 12],
        canvasSettings: { ...s.canvasSettings, colorScaleMode: 'shared-canvas' },
        scope: {
          region: 'all',
          province: 'เชียงใหม่',
          district: 'all',
          subdistrict: 'all',
          areas: [{ id: 'prov:เชียงใหม่', region: 'all', province: 'เชียงใหม่', district: 'all', subdistrict: 'all', color: '#3b82f6' }],
        },
      }))

      useAppStore.getState().addCanvasWidget('map')
      useAppStore.getState().addCanvasWidget('map')
      const maps = useAppStore.getState().canvasWidgets.filter(w => w.type === 'map')
      useAppStore.getState().setWidgetConfig(maps[1].id, {
        customScope: {
          region: 'all',
          province: 'น่าน',
          district: 'all',
          subdistrict: 'all',
          areas: [{ id: 'prov:น่าน', region: 'all', province: 'น่าน', district: 'all', subdistrict: 'all', color: '#ef4444' }],
        },
      })

      // 1. Shared Canvas auto-union mode computes across Map #1 (12) + Map #2 (500) without overwriting Explorer's globalBreaks
      const sharedMap1Breaks = resolveExportMapBreaks(useAppStore.getState(), maps[0].id, true)
      const sharedMap2Breaks = resolveExportMapBreaks(useAppStore.getState(), maps[1].id, true)
      expect(sharedMap1Breaks).toEqual(sharedMap2Breaks)
      expect(sharedMap1Breaks[sharedMap1Breaks.length - 1]).toBeGreaterThan(12)
      expect(useAppStore.getState().globalBreaks).toEqual([1, 3, 6, 9, 12])

      // When user manually customized breaks in Sidebar, Shared Canvas respects it
      useAppStore.setState({ isBreaksCustomized: true, globalBreaks: [10, 20, 30, 40, 50] })
      expect(resolveExportMapBreaks(useAppStore.getState(), maps[0].id, true)).toEqual([10, 20, 30, 40, 50])

      // 2. Per-Map mode generates linked Legend per Map with distinct bands
      useAppStore.setState({ isBreaksCustomized: false })
      useAppStore.getState().generatePerMapLegends()
      const stateAfterGen = useAppStore.getState()
      expect(stateAfterGen.canvasSettings.colorScaleMode).toBe('per-map')

      const legends = stateAfterGen.canvasWidgets.filter(w => w.type === 'legend')
      expect(legends).toHaveLength(2)
      expect((stateAfterGen.widgetConfigs[legends[0].id] as LegendWidgetConfig).linkedMapId).toBe(maps[0].id)
      expect((stateAfterGen.widgetConfigs[legends[1].id] as LegendWidgetConfig).linkedMapId).toBe(maps[1].id)

      const perMap1Breaks = resolveExportMapBreaks(stateAfterGen, maps[0].id, true)
      const perMap2Breaks = resolveExportMapBreaks(stateAfterGen, maps[1].id, true)
      expect(perMap2Breaks[perMap2Breaks.length - 1]).toBeGreaterThan(perMap1Breaks[perMap1Breaks.length - 1])

      const bands1 = resolveLegendWidgetBands(stateAfterGen, legends[0].id)
      const bands2 = resolveLegendWidgetBands(stateAfterGen, legends[1].id)
      expect(bands1.map(b => b.label)).not.toEqual(bands2.map(b => b.label))
    })
  })

  describe('i18n parity & version 2.1', () => {
    it('keeps identical key sets in th and en locales and displays version 2.1', () => {
      const thKeys = Object.keys(th).sort()
      const enKeys = Object.keys(en).sort()
      expect(enKeys).toEqual(thKeys)
      expect(th.about_desc1).toContain('2.1')
      expect(en.about_desc1).toContain('2.1')
    })
  })
})
