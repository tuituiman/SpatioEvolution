import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockLoadAllDatasets = vi.fn()
const mockLoadAllUIState = vi.fn()
const mockSaveUIState = vi.fn(() => Promise.resolve())

vi.mock('../data/persistence', () => ({
  saveDataset: vi.fn(() => Promise.resolve()),
  saveDatasetWithStatus: vi.fn(() => Promise.resolve(true)),
  loadAllDatasets: (...args: any[]) => mockLoadAllDatasets(...args),
  loadAllUIState: (...args: any[]) => mockLoadAllUIState(...args),
  saveUIState: (...args: any[]) => mockSaveUIState(...args),
  clearAllPersistence: vi.fn(() => Promise.resolve()),
  clearAllDatasets: vi.fn(() => Promise.resolve()),
  estimateStorageUsage: vi.fn(() => Promise.resolve(0)),
  deleteDataset: vi.fn(() => Promise.resolve()),
}))

vi.mock('../data/aggregator', () => ({
  calculateGlobalStats: vi.fn(() => ({
    allValues: [5, 10],
    max: 10,
    min: 5,
    mean: 7.5,
    median: 5,
    p25: 5,
    p75: 10,
    count: 2,
    sum: 15,
    peak: { value: 10, location: 'Bangkok', date: '2026-W01' },
  })),
  buildDictionary: vi.fn(async () => ({
    dictionary: { '2026-W01': { '10': { _total: 10, districts: {} } } },
    periods: [{ key: '2026-W01', label: 'W01', date: new Date('2026-01-05') }],
  })),
  buildStaticDictionary: vi.fn(async () => ({
    dictionary: { '__static__': { '10': { _total: 5, districts: {} } } },
    periods: [{ key: '__static__', label: 'All', date: new Date('2026-01-01') }],
  })),
  buildWideDictionary: vi.fn(async () => ({
    dictionary: { W01: { '10': { _total: 10, districts: {} } } },
    periods: [{ key: 'W01', label: 'W01', date: new Date('2026-01-05') }],
  })),
  clearCumulativeCache: vi.fn(),
}))

vi.mock('../data/healthZones', () => ({
  clearScopeCheckCache: vi.fn(),
}))

import { useAppStore } from '../store/useAppStore'
import { calculateGlobalStats } from '../data/aggregator'
import { getPeriodLabel, getWeekRange } from '../data/dateParser'

describe('useAppStore dataset switching and geoMode reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      datasets: [],
      activeDatasetId: null,
      rawRows: [],
      dictionary: {},
      periods: [],
      selectedPeriods: new Set(['old-p1', 'old-p2']),
      lastClickedPeriod: 'old-p2',
      timelineStartKey: 'old-p1',
      timelineEndKey: 'old-p2',
      isPlaying: true,
      selectedLabelId: '10',
      labelCallouts: {
        '10': { id: '10', areaName: 'Bangkok', value: 5, dx: 12, dy: 8, isCustomized: true, style: {} },
      },
      geoMode: 'coordinate',
      globalStats: null,
      globalBreaks: [],
    })
  })

  it('clears stale timeline/selection/callout state and sets geoMode to admin for admin datasets', async () => {
    mockLoadAllDatasets.mockResolvedValue([
      {
        id: 'ds-admin',
        fileName: 'admin.xlsx',
        rowCount: 1,
        keys: { date: 'date', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: 'cases', color: '' },
        ingestionMode: 'admin_dynamic',
        loadedAt: new Date('2026-02-01'),
        rows: [{ date: '2026-01-05', prov: 'กรุงเทพมหานคร', cases: 10 }],
      },
    ])
    mockLoadAllUIState.mockResolvedValue({ geoMode: 'coordinate', groupingMode: 'weekly' })

    await useAppStore.getState().loadDatasetById('ds-admin')

    const state = useAppStore.getState()
    expect(state.activeDatasetId).toBe('ds-admin')
    expect(state.geoMode).toBe('admin')
    expect(state.selectedPeriods.size).toBe(0)
    expect(state.lastClickedPeriod).toBeNull()
    expect(state.timelineStartKey).toBeNull()
    expect(state.timelineEndKey).toBeNull()
    expect(state.isPlaying).toBe(false)
    expect(state.selectedLabelId).toBeNull()
    expect(state.labelCallouts).toEqual({})
    expect(state.globalStats).not.toBeNull()
    expect(mockSaveUIState).toHaveBeenCalledWith('geoMode', 'admin')
  })

  it('switches geoMode to coordinate when loading a coord_* dataset with lat/lng', async () => {
    useAppStore.setState({ geoMode: 'admin' })
    mockLoadAllDatasets.mockResolvedValue([
      {
        id: 'ds-coord',
        fileName: 'coord.csv',
        rowCount: 1,
        keys: { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: '' },
        ingestionMode: 'coord_static',
        loadedAt: new Date('2026-02-02'),
        rows: [{ lat: 13.75, lng: 100.5, val: 5 }],
      },
    ])
    mockLoadAllUIState.mockResolvedValue({ geoMode: 'admin' })

    await useAppStore.getState().loadDatasetById('ds-coord')

    const state = useAppStore.getState()
    expect(state.geoMode).toBe('coordinate')
    expect(mockSaveUIState).toHaveBeenCalledWith('geoMode', 'coordinate')
  })

  it('hydrateFromDB falls back geoMode to admin if saved geoMode is coordinate but dataset has no lat/lng', async () => {
    mockLoadAllUIState.mockResolvedValue({ geoMode: 'coordinate', activeDatasetId: 'ds-admin' })
    mockLoadAllDatasets.mockResolvedValue([
      {
        id: 'ds-admin',
        fileName: 'admin.xlsx',
        rowCount: 1,
        keys: { date: '', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: 'cases', color: '' },
        ingestionMode: 'admin_static',
        loadedAt: new Date('2026-02-01'),
        rows: [{ prov: 'กรุงเทพมหานคร', cases: 5 }],
      },
    ])

    await useAppStore.getState().hydrateFromDB()

    expect(useAppStore.getState().geoMode).toBe('admin')
  })

  it('setLanguage updates period labels, default exportTitle, and triggers syncStats', () => {
    useAppStore.setState({
      language: 'th',
      yearFormat: 'ce',
      groupingMode: 'monthly',
      ingestionMode: 'admin_dynamic',
      exportTitle: 'สรุปสถานการณ์การระบาดสะสม',
      selectedPeriods: new Set<string>(),
      dataKeys: { date: 'date', province: 'prov', district: '', subdistrict: '', lat: '', lng: '', value: 'cases', color: '' },
      dictionary: { '2026-01': { '10': { _total: 5, districts: {} } } },
      periods: [{ key: '2026-01', label: 'มกราคม 2026', date: new Date(2026, 0, 1) }],
    })

    useAppStore.getState().setLanguage('en')

    const state = useAppStore.getState()
    expect(state.language).toBe('en')
    expect(state.periods[0].label).toBe('January 2026')
    expect(state.exportTitle).toBe('Cumulative Outbreak Summary')
    expect(getPeriodLabel(new Date(2026, 0, 5), 'daily', 'ce', 'en')).toBe('5 January 2026')
    expect(getWeekRange(new Date(2026, 0, 7), 'iso', 'en')).toBe('5 Jan - 11 Jan')
    expect(calculateGlobalStats).toHaveBeenCalled()
  })
})
