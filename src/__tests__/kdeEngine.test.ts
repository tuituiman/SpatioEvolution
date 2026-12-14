import { describe, it, expect, beforeEach } from 'vitest'
import {
  buildKdeColorLut,
  clearKdeCache,
  computeKdeGlobalStats,
  computeKdeGrid,
  computeSilvermanBandwidthKm,
  formatKdeDensity,
  getContrastingStroke,
} from '../map/kdeEngine'
import { resolveCoordinatePointColor, type PointCategoryEntry, type PointRecord } from '../map/pointLayer'
import { useAppStore } from '../store/useAppStore'

describe('2D KDE Heatmap Engine & Coordinate Point Styling', () => {
  beforeEach(() => {
    clearKdeCache()
  })

  it('computeSilvermanBandwidthKm returns sensible fallback for single point and scales with spatial spread', () => {
    expect(computeSilvermanBandwidthKm([{ lat: 13.75, lng: 100.5, weight: 1 }])).toBe(5)

    const tightCluster = [
      { lat: 13.750, lng: 100.500, weight: 1 },
      { lat: 13.755, lng: 100.505, weight: 1 },
      { lat: 13.760, lng: 100.502, weight: 1 },
      { lat: 13.752, lng: 100.508, weight: 1 },
    ]
    const wideCluster = [
      { lat: 13.5, lng: 100.2, weight: 1 },
      { lat: 14.0, lng: 100.8, weight: 1 },
      { lat: 14.3, lng: 100.4, weight: 1 },
      { lat: 13.2, lng: 100.9, weight: 1 },
    ]
    const hTight = computeSilvermanBandwidthKm(tightCluster)
    const hWide = computeSilvermanBandwidthKm(wideCluster)
    expect(hTight).toBeGreaterThanOrEqual(0.5)
    expect(hWide).toBeGreaterThan(hTight)
    expect(hWide).toBeLessThanOrEqual(50)
  })

  it('computeKdeGrid evaluates normalized 2D Quartic & Gaussian kernels with linear weight scaling', () => {
    const base = computeKdeGrid({
      points: [{ lat: 13.75, lng: 100.5, weight: 1 }],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: true,
      gridMaxDim: 64,
    })
    expect(base).not.toBeNull()
    expect(base!.bandwidthKm).toBe(5)
    // Quartic peak at distance 0 is 3 / (pi * h^2) = 3 / (pi * 25) ~= 0.038197
    expect(base!.maxDensity).toBeGreaterThan(0.034)
    expect(base!.maxDensity).toBeLessThanOrEqual(0.039)

    // Corners of padded domain (1.05 * h) must strictly equal 0 for Quartic compact support
    expect(base!.grid[0]).toBe(0)
    expect(base!.grid[base!.grid.length - 1]).toBe(0)

    const weighted5x = computeKdeGrid({
      points: [{ lat: 13.75, lng: 100.5, weight: 5 }],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: true,
      gridMaxDim: 64,
    })
    expect(weighted5x!.maxDensity).toBeCloseTo(base!.maxDensity * 5, 4)

    const unweighted = computeKdeGrid({
      points: [{ lat: 13.75, lng: 100.5, weight: 5 }],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: false,
      gridMaxDim: 64,
    })
    expect(unweighted!.maxDensity).toBeCloseTo(base!.maxDensity, 5)

    const gaussian = computeKdeGrid({
      points: [{ lat: 13.75, lng: 100.5, weight: 1 }],
      kernel: 'gaussian',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: true,
      gridMaxDim: 64,
    })
    // Gaussian peak at distance 0 is 1 / (2 * pi * h^2) ~= 0.006366
    expect(gaussian!.maxDensity).toBeGreaterThan(0.0055)
    expect(gaussian!.maxDensity).toBeLessThanOrEqual(0.0065)
  })

  it('computeKdeGlobalStats finds global max across timeline slices and caches results', () => {
    const stats = computeKdeGlobalStats({
      cacheKey: 'test-series',
      periodSlices: [
        [{ lat: 13.75, lng: 100.5, weight: 2 }],
        [{ lat: 13.75, lng: 100.5, weight: 10 }],
        [{ lat: 13.75, lng: 100.5, weight: 4 }],
      ],
      kernel: 'quartic',
      bandwidthMode: 'manual',
      bandwidthKm: 5,
      weighted: true,
      isCumulative: false,
      startIdx: 0,
    })
    expect(stats.globalBandwidthKm).toBe(5)
    // Peak frame has weight 10 at h=5 -> 10 * 3 / (pi * 25) ~= 0.382
    expect(stats.globalMaxDensity).toBeGreaterThan(0.32)
    expect(stats.globalMaxDensity).toBeLessThan(0.4)
  })

  it('buildKdeColorLut feathers background alpha and formatKdeDensity formats cleanly', () => {
    const lut = buildKdeColorLut(['#00ff00', '#ff0000'], 0.8)
    expect(lut[3]).toBe(0)
    expect(lut[255 * 4]).toBe(255)
    expect(lut[255 * 4 + 3]).toBe(Math.round(0.8 * 255))
    expect(formatKdeDensity(0)).toBe('0')
    expect(formatKdeDensity(0.456)).toBe('0.46')
    expect(formatKdeDensity(3.45)).toBe('3.5')
    expect(getContrastingStroke('#ffffff')).toBe('#0f172a')
    expect(getContrastingStroke('#0f172a')).toBe('#ffffff')
  })

  it('resolveCoordinatePointColor preserves breaks in value mode and supports single custom color', () => {
    const catMap = new Map<string, PointCategoryEntry>([
      ['A', { label: 'A', color: '#22c55e', shape: 'square' }],
    ])
    const pt: PointRecord = { lat: 13.75, lng: 100.5, value: 25, label: 'P1' }

    const byVal = resolveCoordinatePointColor(pt, {
      colorMode: 'value',
      pointColorStrategy: 'value',
      pointColor: '#ec4899',
      pointCategoryVisual: 'both',
      categoryMap: catMap,
      hasNumericVal: true,
      breaks: [1, 10, 50, 100],
      palette: 'YlOrRd',
    })
    const single = resolveCoordinatePointColor(pt, {
      colorMode: 'value',
      pointColorStrategy: 'single',
      pointColor: '#ec4899',
      pointCategoryVisual: 'both',
      categoryMap: catMap,
      hasNumericVal: true,
      breaks: [1, 10, 50, 100],
      palette: 'YlOrRd',
    })
    expect(byVal).not.toBe('#ec4899')
    expect(single).toBe('#ec4899')

    // Explicit CSS color & category color still take precedence
    const explicit = resolveCoordinatePointColor(
      { ...pt, color: '#a855f7' },
      {
        colorMode: 'custom',
        pointColorStrategy: 'single',
        pointColor: '#ec4899',
        pointCategoryVisual: 'both',
        categoryMap: catMap,
        hasNumericVal: true,
        breaks: [1, 10, 50, 100],
        palette: 'YlOrRd',
      }
    )
    expect(explicit).toBe('#a855f7')
  })

  it('useAppStore initializes KDE/color defaults safely and clamps bandwidth, opacity, and 10km buffer', () => {
    const s = useAppStore.getState()
    expect(s.kdeKernel).toBe('quartic')
    expect(s.kdeBandwidthMode).toBe('auto')
    expect(s.kdeScaleMode).toBe('global')
    expect(s.kdeClipToScope).toBe(false)
    expect(s.kdeShowPoints).toBe(true)
    expect(s.pointColorStrategy).toBe('value')

    s.setPointRadiusBuffer(10000)
    expect(useAppStore.getState().pointRadiusBuffer).toBe(10000)

    s.setKdeBandwidthKm(120)
    expect(useAppStore.getState().kdeBandwidthKm).toBe(50)
    s.setKdeOpacity(0.01)
    expect(useAppStore.getState().kdeOpacity).toBe(0.2)
  })
})
