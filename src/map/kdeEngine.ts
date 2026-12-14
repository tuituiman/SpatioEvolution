import type { GeoFeature } from '../data/registry'

export type KdeKernel = 'quartic' | 'gaussian'
export type KdeBandwidthMode = 'auto' | 'manual'
export type KdeScaleMode = 'global' | 'per-frame'

export interface KdePoint {
  lat: number
  lng: number
  weight: number
}

export interface KdeComputeParams {
  points: KdePoint[]
  kernel: KdeKernel
  bandwidthMode: KdeBandwidthMode
  bandwidthKm: number
  weighted: boolean
  gridMaxDim?: number
  fixedBandwidthKm?: number
}

export interface KdeGridResult {
  bounds: [[number, number], [number, number]]
  width: number
  height: number
  grid: Float32Array
  maxDensity: number
  bandwidthKm: number
  kernel: KdeKernel
  weighted: boolean
}

export interface KdeRenderOptions {
  paletteColors: string[]
  opacity: number
  scaleMax?: number
  clipFeatures?: GeoFeature[]
}

export interface KdeSurfaceResult extends KdeGridResult {
  scaleMax: number
  canvas: HTMLCanvasElement | null
  dataUrl: string | null
}

export interface KdeGlobalStats {
  globalBandwidthKm: number
  globalMaxDensity: number
}

const KM_PER_DEG_LAT = 111.32
const MAX_MERC_LAT = 85
const MIN_BANDWIDTH_KM = 0.5
const MAX_BANDWIDTH_KM = 50
const DEFAULT_PALETTE = ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026']

export function latToMercY(lat: number): number {
  const clamped = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat))
  return Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360))
}

export function mercYToLat(y: number): number {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI)
}

function clampBandwidthKm(h: number): number {
  if (!Number.isFinite(h)) return 5
  return Math.round(Math.max(MIN_BANDWIDTH_KM, Math.min(MAX_BANDWIDTH_KM, h)) * 100) / 100
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim()
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ]
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ]
  }
  return [239, 68, 68]
}

/** Pick crisp contrasting stroke for overlay coordinate dots */
export function getContrastingStroke(hex: string): string {
  const [r, g, b] = parseHexRgb(hex)
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.65 ? '#0f172a' : '#ffffff'
}

/** Format KDE density value for map/legend readability */
export function formatKdeDensity(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0'
  if (val < 0.001) return val.toExponential(1)
  if (val < 0.01) return val.toFixed(3)
  if (val < 1) return val.toFixed(2)
  if (val < 10) return val.toFixed(1)
  return Math.round(val).toLocaleString()
}

/**
 * Silverman's rule of thumb in 2D metric km (outlier-robust with median distance)
 */
export function computeSilvermanBandwidthKm(points: KdePoint[]): number {
  if (points.length <= 1) return 5

  let sumW = 0
  let sumLatW = 0
  let sumLngW = 0
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]
    const w = pt.weight > 0 && Number.isFinite(pt.weight) ? pt.weight : 1
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue
    sumW += w
    sumLatW += pt.lat * w
    sumLngW += pt.lng * w
  }
  if (sumW <= 0) return 5

  const refLat = sumLatW / sumW
  const refLng = sumLngW / sumW
  const kmPerDegLng = KM_PER_DEG_LAT * Math.max(0.1, Math.cos((refLat * Math.PI) / 180))

  const xs: number[] = []
  const ys: number[] = []
  const ws: number[] = []
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue
    const w = pt.weight > 0 && Number.isFinite(pt.weight) ? pt.weight : 1
    xs.push((pt.lng - refLng) * kmPerDegLng)
    ys.push((pt.lat - refLat) * KM_PER_DEG_LAT)
    ws.push(w)
  }

  const n = xs.length
  if (n <= 1) return 5

  let meanDistSq = 0
  for (let i = 0; i < n; i++) {
    meanDistSq += ws[i] * (xs[i] * xs[i] + ys[i] * ys[i])
  }
  const ds = Math.sqrt(meanDistSq / sumW)

  const sortedX = xs.slice().sort((a, b) => a - b)
  const sortedY = ys.slice().sort((a, b) => a - b)
  const mid = Math.floor(n / 2)
  const medX = n % 2 === 1 ? sortedX[mid] : (sortedX[mid - 1] + sortedX[mid]) / 2
  const medY = n % 2 === 1 ? sortedY[mid] : (sortedY[mid - 1] + sortedY[mid]) / 2

  const dists = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    dists[i] = Math.hypot(xs[i] - medX, ys[i] - medY)
  }
  dists.sort()
  const dm = n % 2 === 1 ? dists[mid] : (dists[mid - 1] + dists[mid]) / 2

  const sd = dm > 0 ? Math.min(ds, Math.sqrt(1 / Math.LN2) * dm) : ds
  if (!Number.isFinite(sd) || sd <= 1e-6) return 2.5

  const h = 0.9 * sd * Math.pow(n, -0.2)
  return clampBandwidthKm(h)
}

/**
 * Compute 2D Kernel Density Estimation on a Mercator-aligned grid using metric distances (km).
 * Density values represent weighted cases (or point counts) per square kilometer.
 */
export function computeKdeGrid(params: KdeComputeParams): KdeGridResult | null {
  const valid: KdePoint[] = []
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity

  for (let i = 0; i < params.points.length; i++) {
    const pt = params.points[i]
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue
    const w = params.weighted ? pt.weight : 1
    if (!Number.isFinite(w) || w <= 0) continue
    valid.push({ lat: pt.lat, lng: pt.lng, weight: w })
    if (pt.lat < minLat) minLat = pt.lat
    if (pt.lat > maxLat) maxLat = pt.lat
    if (pt.lng < minLng) minLng = pt.lng
    if (pt.lng > maxLng) maxLng = pt.lng
  }

  if (valid.length === 0) return null

  const h =
    params.fixedBandwidthKm !== undefined
      ? clampBandwidthKm(params.fixedBandwidthKm)
      : params.bandwidthMode === 'manual'
        ? clampBandwidthKm(params.bandwidthKm)
        : computeSilvermanBandwidthKm(valid)

  const supportKm = params.kernel === 'quartic' ? h : 3 * h
  const padKm = supportKm * 1.05
  const padLat = padKm / KM_PER_DEG_LAT
  const avgLat = (minLat + maxLat) * 0.5
  const padLng = padKm / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos((avgLat * Math.PI) / 180)))

  const south = Math.max(-MAX_MERC_LAT, minLat - padLat)
  const north = Math.min(MAX_MERC_LAT, maxLat + padLat)
  const west = Math.max(-180, minLng - padLng)
  const east = Math.min(180, maxLng + padLng)

  const mercTop = latToMercY(north)
  const mercBottom = latToMercY(south)
  const mercSpanY = Math.max(1e-7, mercTop - mercBottom)
  const lngSpanDeg = Math.max(1e-5, east - west)
  const lngSpanRad = (lngSpanDeg * Math.PI) / 180

  const maxDim = Math.max(24, Math.min(320, params.gridMaxDim ?? 160))
  const width =
    lngSpanRad >= mercSpanY
      ? maxDim
      : Math.max(24, Math.round(maxDim * (lngSpanRad / mercSpanY)))
  const height =
    mercSpanY >= lngSpanRad
      ? maxDim
      : Math.max(24, Math.round(maxDim * (mercSpanY / lngSpanRad)))

  const grid = new Float32Array(width * height)

  const rowKmY = new Float64Array(height)
  const rowKmPerDegLng = new Float64Array(height)
  for (let r = 0; r < height; r++) {
    const lat = mercYToLat(mercTop - ((r + 0.5) / height) * mercSpanY)
    rowKmY[r] = lat * KM_PER_DEG_LAT
    rowKmPerDegLng[r] = KM_PER_DEG_LAT * Math.max(0.1, Math.cos((lat * Math.PI) / 180))
  }

  const colLng = new Float64Array(width)
  for (let c = 0; c < width; c++) {
    colLng[c] = west + ((c + 0.5) / width) * lngSpanDeg
  }

  const hSq = h * h
  const invHSq = 1 / hSq
  const supportLatDeg = supportKm / KM_PER_DEG_LAT
  const isQuartic = params.kernel === 'quartic'
  const normFactor = isQuartic ? 3 / (Math.PI * hSq) : 1 / (2 * Math.PI * hSq)

  let maxDensity = 0
  for (let i = 0; i < valid.length; i++) {
    const pt = valid[i]
    const w = pt.weight
    const ptKmY = pt.lat * KM_PER_DEG_LAT
    const cosAtPt = Math.max(0.1, Math.cos((pt.lat * Math.PI) / 180))
    const ptSupportLngDeg = supportKm / (KM_PER_DEG_LAT * cosAtPt)

    const mTop = latToMercY(Math.min(north, pt.lat + supportLatDeg))
    const mBot = latToMercY(Math.max(south, pt.lat - supportLatDeg))
    const rMin = Math.max(0, Math.floor(((mercTop - mTop) / mercSpanY) * height))
    const rMax = Math.min(height - 1, Math.ceil(((mercTop - mBot) / mercSpanY) * height))
    const cMin = Math.max(0, Math.floor(((pt.lng - ptSupportLngDeg - west) / lngSpanDeg) * width))
    const cMax = Math.min(width - 1, Math.ceil(((pt.lng + ptSupportLngDeg - west) / lngSpanDeg) * width))

    for (let r = rMin; r <= rMax; r++) {
      const dy = rowKmY[r] - ptKmY
      const dySq = dy * dy
      const kmLng = rowKmPerDegLng[r]
      const rowOffset = r * width

      for (let c = cMin; c <= cMax; c++) {
        const dx = (colLng[c] - pt.lng) * kmLng
        const uSq = (dx * dx + dySq) * invHSq
        let val: number
        if (isQuartic) {
          if (uSq >= 1) continue
          const oneMinusU = 1 - uSq
          val = w * normFactor * oneMinusU * oneMinusU
        } else {
          if (uSq > 9) continue
          val = w * normFactor * Math.exp(-0.5 * uSq)
        }
        const nextVal = grid[rowOffset + c] + val
        grid[rowOffset + c] = nextVal
        if (nextVal > maxDensity) maxDensity = nextVal
      }
    }
  }

  return {
    bounds: [
      [south, west],
      [north, east],
    ],
    width,
    height,
    grid,
    maxDensity,
    bandwidthKm: h,
    kernel: params.kernel,
    weighted: params.weighted,
  }
}

/** Build a 256-entry RGBA lookup table interpolating smoothly across the active palette */
export function buildKdeColorLut(paletteColors: string[], opacity: number): Uint8ClampedArray {
  const colors = paletteColors.length > 0 ? paletteColors : DEFAULT_PALETTE
  const parsed = colors.map(parseHexRgb)
  const clampedOpacity = Math.max(0.05, Math.min(1, opacity))
  const lut = new Uint8ClampedArray(256 * 4)

  for (let i = 0; i < 256; i++) {
    const t = i / 255
    const base = i * 4

    if (t < 0.02) {
      lut[base + 3] = 0
      continue
    }

    const scaledPos = t * (parsed.length - 1)
    const idx0 = Math.min(parsed.length - 1, Math.floor(scaledPos))
    const idx1 = Math.min(parsed.length - 1, idx0 + 1)
    const frac = scaledPos - idx0

    lut[base] = Math.round(parsed[idx0][0] + (parsed[idx1][0] - parsed[idx0][0]) * frac)
    lut[base + 1] = Math.round(parsed[idx0][1] + (parsed[idx1][1] - parsed[idx0][1]) * frac)
    lut[base + 2] = Math.round(parsed[idx0][2] + (parsed[idx1][2] - parsed[idx0][2]) * frac)

    const alphaRamp = t < 0.22 ? (t - 0.02) / 0.2 : 1
    const smoothAlpha = alphaRamp * alphaRamp * (3 - 2 * alphaRamp)
    lut[base + 3] = Math.round(255 * clampedOpacity * smoothAlpha)
  }

  return lut
}

function traceFeatureClipPath(
  ctx: CanvasRenderingContext2D,
  features: GeoFeature[],
  west: number,
  lngSpanDeg: number,
  mercTop: number,
  mercSpanY: number,
  width: number,
  height: number
) {
  ctx.beginPath()
  const traceRing = (ring: number[][]) => {
    for (let i = 0; i < ring.length; i++) {
      const lng = ring[i][0]
      const lat = ring[i][1]
      const x = ((lng - west) / lngSpanDeg) * width
      const y = ((mercTop - latToMercY(lat)) / mercSpanY) * height
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
  }

  for (let fIdx = 0; fIdx < features.length; fIdx++) {
    const geom = features[fIdx].geometry as { type?: string; coordinates?: unknown } | undefined
    if (!geom) continue
    if (geom.type === 'Polygon') {
      const rings = geom.coordinates as number[][][]
      for (let r = 0; r < rings.length; r++) traceRing(rings[r])
    } else if (geom.type === 'MultiPolygon') {
      const polys = geom.coordinates as number[][][][]
      for (let p = 0; p < polys.length; p++) {
        const rings = polys[p]
        for (let r = 0; r < rings.length; r++) traceRing(rings[r])
      }
    }
  }
}

/** Rasterize a KDE grid to an offscreen Canvas + data URL with optional scope polygon clipping */
export function renderKdeSurface(
  gridRes: KdeGridResult,
  opts: KdeRenderOptions
): KdeSurfaceResult {
  const scaleMax =
    opts.scaleMax && Number.isFinite(opts.scaleMax) && opts.scaleMax > 0
      ? opts.scaleMax
      : Math.max(gridRes.maxDensity, 1e-9)

  if (typeof document === 'undefined') {
    return { ...gridRes, scaleMax, canvas: null, dataUrl: null }
  }

  const { width, height, grid, bounds } = gridRes
  const rawCanvas = document.createElement('canvas')
  rawCanvas.width = width
  rawCanvas.height = height
  const rawCtx = rawCanvas.getContext('2d')
  if (!rawCtx) {
    return { ...gridRes, scaleMax, canvas: null, dataUrl: null }
  }

  const imgData = rawCtx.createImageData(width, height)
  const data = imgData.data
  const lut = buildKdeColorLut(opts.paletteColors, opts.opacity)
  const invScaleMax = 255 / scaleMax

  for (let i = 0; i < grid.length; i++) {
    const val = grid[i]
    if (val <= 0) continue
    const lutIdx = Math.min(255, Math.max(0, Math.round(val * invScaleMax)))
    const srcOffset = lutIdx * 4
    const alpha = lut[srcOffset + 3]
    if (alpha === 0) continue
    const dstOffset = i * 4
    data[dstOffset] = lut[srcOffset]
    data[dstOffset + 1] = lut[srcOffset + 1]
    data[dstOffset + 2] = lut[srcOffset + 2]
    data[dstOffset + 3] = alpha
  }

  rawCtx.putImageData(imgData, 0, 0)

  let outCanvas = rawCanvas
  if (opts.clipFeatures && opts.clipFeatures.length > 0) {
    const clippedCanvas = document.createElement('canvas')
    clippedCanvas.width = width
    clippedCanvas.height = height
    const clipCtx = clippedCanvas.getContext('2d')
    if (clipCtx) {
      const south = bounds[0][0]
      const west = bounds[0][1]
      const north = bounds[1][0]
      const east = bounds[1][1]
      const mercTop = latToMercY(north)
      const mercBottom = latToMercY(south)
      clipCtx.save()
      traceFeatureClipPath(
        clipCtx,
        opts.clipFeatures,
        west,
        Math.max(1e-5, east - west),
        mercTop,
        Math.max(1e-7, mercTop - mercBottom),
        width,
        height
      )
      clipCtx.clip()
      clipCtx.drawImage(rawCanvas, 0, 0)
      clipCtx.restore()
      outCanvas = clippedCanvas
    }
  }

  let dataUrl: string | null
  try {
    dataUrl = outCanvas.toDataURL('image/png')
  } catch {
    dataUrl = null
  }

  return {
    ...gridRes,
    scaleMax,
    canvas: outCanvas,
    dataUrl,
  }
}

const MAX_KDE_GLOBAL_CACHE = 24
const _kdeGlobalCache = new Map<string, KdeGlobalStats>()

export function clearKdeCache(): void {
  _kdeGlobalCache.clear()
}

export function computeKdeGlobalStats(params: {
  cacheKey: string
  periodSlices: KdePoint[][]
  kernel: KdeKernel
  bandwidthMode: KdeBandwidthMode
  bandwidthKm: number
  weighted: boolean
  isCumulative: boolean
  startIdx: number
}): KdeGlobalStats {
  const fullKey = `${params.cacheKey}|${params.kernel}|${params.bandwidthMode}|${params.bandwidthKm}|${params.weighted ? 1 : 0}|${params.isCumulative ? 1 : 0}|${params.startIdx}|${params.periodSlices.length}`
  const hit = _kdeGlobalCache.get(fullKey)
  if (hit) return hit

  const allPoints: KdePoint[] = []
  const clampedStart = Math.max(0, Math.min(params.startIdx, Math.max(0, params.periodSlices.length - 1)))
  for (let i = clampedStart; i < params.periodSlices.length; i++) {
    const slice = params.periodSlices[i]
    for (let j = 0; j < slice.length; j++) {
      const pt = slice[j]
      if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue
      const w = params.weighted ? pt.weight : 1
      if (w > 0) allPoints.push({ lat: pt.lat, lng: pt.lng, weight: w })
    }
  }

  if (allPoints.length === 0) {
    return { globalBandwidthKm: clampBandwidthKm(params.bandwidthKm), globalMaxDensity: 0 }
  }

  const globalBandwidthKm =
    params.bandwidthMode === 'manual'
      ? clampBandwidthKm(params.bandwidthKm)
      : computeSilvermanBandwidthKm(allPoints)

  let globalMaxDensity = 0
  if (params.isCumulative || params.periodSlices.length <= 1) {
    const res = computeKdeGrid({
      points: allPoints,
      kernel: params.kernel,
      bandwidthMode: 'manual',
      bandwidthKm: globalBandwidthKm,
      fixedBandwidthKm: globalBandwidthKm,
      weighted: true,
      gridMaxDim: 72,
    })
    globalMaxDensity = res?.maxDensity ?? 0
  } else {
    for (let i = clampedStart; i < params.periodSlices.length; i++) {
      const slice = params.periodSlices[i]
      if (slice.length === 0) continue
      const res = computeKdeGrid({
        points: slice,
        kernel: params.kernel,
        bandwidthMode: 'manual',
        bandwidthKm: globalBandwidthKm,
        fixedBandwidthKm: globalBandwidthKm,
        weighted: params.weighted,
        gridMaxDim: 72,
      })
      if (res && res.maxDensity > globalMaxDensity) {
        globalMaxDensity = res.maxDensity
      }
    }
  }

  const out = { globalBandwidthKm, globalMaxDensity }
  if (_kdeGlobalCache.size >= MAX_KDE_GLOBAL_CACHE) {
    const firstKey = _kdeGlobalCache.keys().next().value
    if (firstKey !== undefined) _kdeGlobalCache.delete(firstKey)
  }
  _kdeGlobalCache.set(fullKey, out)
  return out
}
