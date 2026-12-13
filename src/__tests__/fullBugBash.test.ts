import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'

const mockLoadAllDatasets = vi.fn()
const mockDeleteDataset = vi.fn(() => Promise.resolve())
const mockLoadAllUIState = vi.fn(() => Promise.resolve({}))
const mockSaveUIState = vi.fn(() => Promise.resolve())

vi.mock('../data/persistence', () => ({
  saveDataset: vi.fn(() => Promise.resolve()),
  saveDatasetWithStatus: vi.fn(() => Promise.resolve(true)),
  loadAllDatasets: (...args: any[]) => mockLoadAllDatasets(...args),
  loadAllUIState: () => mockLoadAllUIState(),
  saveUIState: (...args: any[]) => mockSaveUIState(...args),
  clearAllPersistence: vi.fn(() => Promise.resolve()),
  clearAllDatasets: vi.fn(() => Promise.resolve()),
  estimateStorageUsage: vi.fn(() => Promise.resolve(0)),
  deleteDataset: (...args: any[]) => mockDeleteDataset(...args),
}))

import { repairMojibake } from '../data/thaiNormalizer'
import { detectEncoding } from '../data/encoding'
import { parseDate, getPeriodLabel } from '../data/dateParser'
import { locationResolver } from '../data/locationResolver'
import { getDecimalPlaces } from '../map/mapController'
import { quantizeTransparentGifFrame } from '../core/offlineEncoder'
import { selectVideoMimeType } from '../core/mapExporter'
import { computeActiveLegendBands } from '../utils/legendHelpers'
import { useAppStore } from '../store/useAppStore'

const toMojibake = (thai: string): string => {
  const utf8 = new TextEncoder().encode(thai)
  return Array.from(utf8, b => (b >= 0xa0 ? String.fromCharCode(0x0e00 + (b - 0xa0)) : String.fromCharCode(b))).join('')
}

const SYNTHETIC_MASTER = {
  p: { '50': 'เชียงใหม่', '55': 'น่าน', '63': 'ตาก' },
  a: { '5001': ['เมืองเชียงใหม่', '50'] as [string, string] },
  t: {},
}

describe('Full System Bug Bash Regressions', () => {
  beforeAll(() => {
    // Queue an EN district name BEFORE locationResolver is initialized to test queue + flush
    locationResolver.addEnglishName('5001', 'Mueang Chiang Mai')
    const internal = locationResolver as unknown as {
      _processData: (data: typeof SYNTHETIC_MASTER) => void
    }
    internal._processData(SYNTHETIC_MASTER)
  })

  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      datasets: [],
      activeDatasetId: null,
      rawRows: [],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: '', lng: '', value: '', color: '' },
      dictionary: {},
      periods: [],
      currentStep: 0,
      groupingMode: 'weekly',
      geoMode: 'admin',
      isPlaying: false,
      isBreaksCustomized: false,
      timelineStartKey: null,
      timelineEndKey: null,
      selectedPeriods: new Set<string>(),
      lastClickedPeriod: null,
      colorMode: 'value',
      pointCategoryVisual: 'both',
      pointCategoryStyles: {},
    })
  })

  it('repairMojibake repairs Thai places containing รบ/รต bigrams such as เพชรบุรี and เฉลิมพระเกียรติ', () => {
    const names = ['เพชรบุรี', 'เพชรบูรณ์', 'เฉลิมพระเกียรติ', 'ครบุรี', 'บรบือ']
    for (const name of names) {
      expect(repairMojibake(toMojibake(name))).toBe(name)
    }
  })

  it('detectEncoding rejects overlong/surrogate UTF-8 and identifies TIS-620 words (เขต, แดง, แบบ) as windows-874', () => {
    expect(detectEncoding(new Uint8Array([0xc0, 0xaf]))).toBe('windows-874')
    expect(detectEncoding(new Uint8Array([0xed, 0xa0, 0x80]))).toBe('windows-874')
    expect(detectEncoding(new Uint8Array([0xf5, 0x80, 0x80, 0x80]))).toBe('windows-874')

    // TIS-620 bytes for เขต / แดง / แบบ mimic valid non-Thai 3-byte UTF-8 sequences
    expect(detectEncoding(new Uint8Array([0xe0, 0xa2, 0xb5]))).toBe('windows-874')
    expect(detectEncoding(new Uint8Array([0xe1, 0xb4, 0xa7]))).toBe('windows-874')
    expect(detectEncoding(new Uint8Array([0xe1, 0xba, 0xba]))).toBe('windows-874')

    expect(detectEncoding(new TextEncoder().encode('เชียงใหม่'))).toBe('utf-8')
  })

  it('dateParser parses Thai datetime strings, near-midnight Excel floats, fractional string serials, and Thai CE yearly labels', () => {
    const dt = parseDate('15/01/2567 14:30:00')
    expect(dt).not.toBeNull()
    expect(dt!.getFullYear()).toBe(2024)
    expect(dt!.getMonth()).toBe(0)
    expect(dt!.getDate()).toBe(15)

    // 45306.9999537 represents 2024-01-16 00:00:00 minus ~4 seconds float noise; minute-rounding avoids off-by-1 day
    const nearMidnight = parseDate(45306.9999537)
    expect(nearMidnight).not.toBeNull()
    expect(nearMidnight!.getFullYear()).toBe(2024)
    expect(nearMidnight!.getMonth()).toBe(0)
    expect(nearMidnight!.getDate()).toBe(16)

    const strSerial = parseDate('45306.5')
    expect(strSerial).not.toBeNull()
    expect(strSerial!.getDate()).toBe(15)

    expect(getPeriodLabel(new Date(2024, 5, 1), 'yearly', 'ce', 'th')).toBe('ปี ค.ศ. 2024')
  })

  it('locationResolver flushes queued EN names and rejects NaN / Finance / Stakeholder false positives', () => {
    expect(locationResolver.getByCode('5001')?.aNameEn).toBe('Mueang Chiang Mai')
    expect(locationResolver.resolve('Chiang Mai', 'mueangchiangmai', '')?.aCode).toBe('5001')

    expect(locationResolver.resolve('NaN', '', '')).toBeNull()
    expect(locationResolver.resolve('Finance', '', '')).toBeNull()
    expect(locationResolver.resolve('Stakeholder', '', '')).toBeNull()
    expect(locationResolver.resolve('Nan Province', '', '')?.pCode).toBe('55')
  })

  it('getDecimalPlaces handles scientific notation and clamps <= 20', () => {
    expect(getDecimalPlaces(1e-7)).toBe(7)
    expect(getDecimalPlaces(1.5e21)).toBe(0)
    expect(getDecimalPlaces(1e-25)).toBe(20)
    expect(getDecimalPlaces(Number.NaN)).toBe(0)
  })

  it('quantizeTransparentGifFrame preserves opaque #000000 at index > 0 and puts transparent pixels at index 0', () => {
    // 2x2 image: [transparent, opaque black, opaque blue, transparent]
    const rgba = new Uint8Array([
      0, 0, 0, 0,
      0, 0, 0, 255,
      59, 130, 246, 255,
      0, 0, 0, 50,
    ])
    const res = quantizeTransparentGifFrame(rgba, 2, 2)
    expect(res.hasTransparency).toBe(true)
    expect(res.transparentIndex).toBe(0)
    expect(res.index[0]).toBe(0)
    expect(res.index[3]).toBe(0)
    expect(res.index[1]).toBeGreaterThan(0)
    expect(res.index[2]).toBeGreaterThan(0)
    expect(res.palette[res.index[1]]).toEqual([0, 0, 0])
  })

  it('selectVideoMimeType forces WebM when preferredFormat is webm even if opaque and MP4 is supported', () => {
    const allSupported = () => true
    const res = selectVideoMimeType(false, 'webm', allSupported)
    expect(res.filenameExtension).toBe('webm')
    expect(res.mimeType).toBe('video/webm;codecs=vp9')
  })

  it('computeActiveLegendBands keeps coordinate categories synced with numeric bands', () => {
    const bands = computeActiveLegendBands({
      globalBreaks: [10, 50],
      breaksStart: 1,
      palette: 'YlOrRd',
      customColors: [],
      geoMode: 'coordinate',
      colorMode: 'value',
      pointStyle: 'cluster',
      pointCategoryVisual: 'shape',
      pointCategoryStyles: {},
      rawRows: [
        { lat: 18.7, lng: 98.9, val: 12, cat: 'Clinic' },
        { lat: 18.8, lng: 99.0, val: 45, cat: 'Hospital' },
      ],
      dataKeys: { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: 'val', color: 'cat' },
      periods: [{ key: '__static__', label: 'All' }],
      ingestionMode: 'coord_static',
    })
    expect(bands.length).toBe(5) // 2 categories + 3 numeric ranges (1–10, 11–50, > 50)
    expect(bands[0].label).toBe('Clinic')
    expect(bands[1].label).toBe('Hospital')
    expect(bands[2].label).toContain('1')
  })

  it('useAppStore: loadDatasetById uses live groupingMode, coord_static ignores year col, deleteDatasetById resets state cleanly', async () => {
    mockLoadAllUIState.mockResolvedValue({ groupingMode: 'weekly' })
    mockLoadAllDatasets.mockResolvedValue([
      {
        id: 'ds-coord-static',
        fileName: 'static_pts.csv',
        rowCount: 1,
        keys: { date: '', province: '', district: '', subdistrict: '', lat: 'lat', lng: 'lng', value: '', color: 'cat' },
        ingestionMode: 'coord_static',
        loadedAt: new Date('2026-01-01'),
        // Year-like extra column '2024' must NOT make static coordinate mode treat dataset as numeric wide series
        rows: [{ lat: 18.78, lng: 98.98, cat: 'Station A', '2024': 99 }],
      },
      {
        id: 'ds-admin-dynamic',
        fileName: 'dyn.csv',
        rowCount: 1,
        keys: { date: 'd', province: 'p', district: '', subdistrict: '', lat: '', lng: '', value: 'v', color: '' },
        ingestionMode: 'admin_dynamic',
        loadedAt: new Date('2026-01-02'),
        rows: [{ d: '2026-01-15', p: 'เชียงใหม่', v: 7 }],
      },
    ])

    // 1. Live groupingMode ('monthly') wins over stale DB 'weekly'
    useAppStore.setState({ groupingMode: 'monthly' })
    await useAppStore.getState().loadDatasetById('ds-admin-dynamic')
    expect(useAppStore.getState().periods[0]?.key).toBe('2026-01')

    // 2. Static coordinate with unmapped year column keeps custom category coloring
    await useAppStore.getState().loadDatasetById('ds-coord-static')
    expect(useAppStore.getState().colorMode).toBe('custom')

    // 3. Deleting last remaining dataset resets timeline/playback/breaks/dataKeys
    useAppStore.setState({
      datasets: [useAppStore.getState().datasets[0]],
      isPlaying: true,
      isBreaksCustomized: true,
      timelineStartKey: 'k1',
      timelineEndKey: 'k2',
    })
    await useAppStore.getState().deleteDatasetById('ds-coord-static')
    const afterDelete = useAppStore.getState()
    expect(afterDelete.activeDatasetId).toBeNull()
    expect(afterDelete.isPlaying).toBe(false)
    expect(afterDelete.isBreaksCustomized).toBe(false)
    expect(afterDelete.timelineStartKey).toBeNull()
    expect(afterDelete.timelineEndKey).toBeNull()
    expect(afterDelete.dataKeys.lat).toBe('')
  })
})
