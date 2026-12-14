/**
 * mapController.ts — Leaflet Map Initialization & Pane Manager
 * สร้างแผนที่ + จัดการ Panes แบบ strict Z-index
 */
import L from 'leaflet'
import { registry } from '../data/registry'
import type { AdminLevel, AppState } from '../store/useAppStore'
import { useAppStore } from '../store/useAppStore'
import { locationResolver } from '../data/locationResolver'
import { getActiveScopeItems } from '../utils/scopeHelpers'

// ──────────────────────────────────────────
// Constants
// ──────────────────────────────────────────
export const PANES = {
  BASE: { name: 'basePane', z: 210 },
  CHOROPLETH: { name: 'choroplethPane', z: 400 },
  BUBBLE: { name: 'bubblePane', z: 450 }, // เพิ่มตัวนี้
  MASK: { name: 'maskPane', z: 500 },
  BORDER: { name: 'borderPane', z: 600 },
  LABEL: { name: 'labelPane', z: 650 },
} as const

export const COLOR_PALETTES: Record<string, string[]> = {
  YlOrRd: ['#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
  Blues: ['#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b'],
  Greens: ['#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#006d2c', '#00441b'],
  Reds: ['#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#a50f15', '#67000d'],
  YlGnBu: ['#edf8b1', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8', '#0c2c84'],
  Spectral: ['#d53e4f', '#fc8d59', '#fee08b', '#ffffbf', '#e6f598', '#99d594', '#3288bd'],
  GnYlRd: ['#1a9850', '#91cf60', '#d9ef8b', '#fee08b', '#fdbb6f', '#f46d43', '#d73027'],
  Spectrum: ['#2b5c8f', '#46a3b7', '#5da570', '#e3c654', '#e28f37', '#d35235', '#b11e1e'],
}

// ──────────────────────────────────────────
// Map instance (singleton)
// ──────────────────────────────────────────
let _map: L.Map | null = null
let _currentTileLayer: L.TileLayer | null = null
let _currentBaseMapStyle: AppState['baseMapStyle'] | null = null

// เก็บตำแหน่งแผนที่ล่าสุด แยกกันระหว่างหน้า live explorer กับหน้า export canvas
let _explorerCenter: [number, number] = [13.0, 101.5]
let _explorerZoom: number = 6
let _exportCenter: [number, number] = [13.0, 101.5]
let _exportZoom: number = 6

/** สลับความสำคัญ of Layer (ใครอยู่หน้า ใครอยู่หลัง) */
export function setPanePriority(activeMode: 'choropleth' | 'bubble'): void {
  const map = _map
  if (!map) return

  const cPane = map.getPane(PANES.CHOROPLETH.name)
  const bPane = map.getPane(PANES.BUBBLE.name)

  if (cPane && bPane) {
    if (activeMode === 'choropleth') {
      cPane.style.zIndex = '450'
      bPane.style.zIndex = '400'
    } else {
      cPane.style.zIndex = '400'
      bPane.style.zIndex = '450'
    }
  }
}

export function getMap(): L.Map | null { return _map }

export function destroyMap(): void {
  if (_map) {
    try { _map.remove() } catch { /* ignore */ }
    _map = null
  }
  _currentTileLayer = null
  _currentBaseMapStyle = null
  useAppStore.getState().setMapReady(false)
}

/** สร้างแผนที่ + Panes + Base Tile */
export function initMap(containerId: string, isExportMode: boolean = false): L.Map | null {
  // ลบ instance เก่าและอัปเดตสถานะก่อนตรวจสอบคอนเทนเนอร์
  destroyMap()

  const container = document.getElementById(containerId)
  if (!container) return null

  // ลบ Leaflet internal references ใน container DOM element
  // (ป้องกัน "Map container is being reused by another instance")
  const c = container as unknown as Record<string, unknown>
  delete c._leaflet_id
  delete c._leaflet

  const center = isExportMode ? _exportCenter : _explorerCenter
  const zoom = isExportMode ? _exportZoom : _explorerZoom

  const map = L.map(containerId, {
    center,   // คืนตำแหน่งตามโหมดหน้าจอ
    zoom,
    zoomControl: false,
    attributionControl: false,
    preferCanvas: true,
    maxZoom: 20, // ขยายระดับการซูมของแผนที่สูงสุดเป็น 20
    zoomSnap: 0.2, // ซูมแบบละเอียดระดับ 0.2 ขั้น
    zoomDelta: 0.2, // ซูมทีละ 0.2 เมื่อกดปุ่มซูม
    wheelPxPerZoomLevel: 120, // ให้การสกรอลเมาส์ซูมเข้าออกสมูทและช้าลงอย่างละเอียด
    zoomAnimation: true,
    zoomAnimationThreshold: 10,
    fadeAnimation: true,
    markerZoomAnimation: true,
  })

  // บันทึกตำแหน่งแยกตามโหมดหน้าจอทุกครั้งที่เลื่อน
  map.on('moveend', () => {
    const c = map.getCenter()
    if (!c || isNaN(c.lat) || isNaN(c.lng)) return
    const size = map.getSize()
    if (size.x === 0 || size.y === 0) return

    if (isExportMode) {
      _exportCenter = [c.lat, c.lng]
      _exportZoom = map.getZoom()
    } else {
      _explorerCenter = [c.lat, c.lng]
      _explorerZoom = map.getZoom()
    }
  })

  // พื้นหลังใน container = มืด (เหน็นก่อนที่ tile โหลด)
  container.style.backgroundColor = '#0f172a' // Slate 900 (dark ocean)

  // ── Create Panes ──
  for (const pane of Object.values(PANES)) {
    if (!map.getPane(pane.name)) {
      const el = map.createPane(pane.name)
      el.style.zIndex = String(pane.z)
      if (pane.name === 'maskPane' || pane.name === 'borderPane' || pane.name === 'basePane') {
        el.style.pointerEvents = 'none'
      }
    }
  }

  // Zoom control → ใช้ React buttons แทน (อยู่ใต้ปุ่ม upload ขวาบน)

  // ── Sync and Initialize Tile Layer ──
  const storeState = useAppStore.getState()
  const style = storeState.baseMapStyle || 'dark'
  const showBaseMap = storeState.showBaseMap

  let url = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
  let maxNativeZoom = 16

  if (style === 'street') {
    url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
    maxNativeZoom = 19
  } else if (style === 'satellite') {
    url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    maxNativeZoom = 17
  }

  _currentTileLayer = L.tileLayer(url, {
    maxZoom: 20,
    maxNativeZoom: maxNativeZoom,
    pane: PANES.BASE.name,
    opacity: showBaseMap ? 1 : 0,
    crossOrigin: true,
  }).addTo(map)
  _currentBaseMapStyle = style

  _map = map
  useAppStore.getState().setMapReady(true)
  useAppStore.getState().incrementMapVersion()

  console.log('[MapController] Map initialized')
  return map
}

const LEVEL_FILES: Record<AdminLevel, string> = {
  province: 'provinces.json',
  district: 'districts.json',
  subdistrict: 'subdistricts.json',
}
const _levelLoadPromises: Partial<Record<AdminLevel, Promise<void>>> = {}
let _geoLoadPromise: Promise<void> | null = null

/** โหลด GeoJSON เฉพาะระดับชั้นที่ต้องการ (Lazy-load ตามการใช้งานจริง) */
export async function ensureGeoLevelLoaded(level: AdminLevel, basePath?: string): Promise<void> {
  if (registry.getFeatures(level).length > 0) return

  const existing = _levelLoadPromises[level]
  if (existing) return existing

  let base = import.meta.env.BASE_URL || '/'
  if (!base.endsWith('/')) base += '/'
  const finalBasePath = basePath ?? `${base}geodata`
  const url = `${finalBasePath}/${LEVEL_FILES[level]}`

  const p = (async () => {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      registry.load(data, level)
      console.log(`[MapController] Loaded ${level}`)
      const store = useAppStore.getState()
      const sc = store.scope
      const hasActiveScope =
        sc.region !== 'all' ||
        sc.province !== 'all' ||
        sc.district !== 'all' ||
        (!!sc.subdistrict && sc.subdistrict !== 'all') ||
        (!!sc.areas && sc.areas.length > 0)
      if (store.geoMode === 'coordinate' && hasActiveScope) {
        store.syncStats()
      }
    } catch (e) {
      console.warn(`[MapController] Failed to load ${level}: ${e}`)
    } finally {
      delete _levelLoadPromises[level]
    }
  })()

  _levelLoadPromises[level] = p
  return p
}

/** โหลดข้อมูลเริ่มต้น (เฉพาะจังหวัด + Resolver เพื่อลดเวลาโหลดและ RAM แรกเข้า) */
export async function loadGeoDataFromJSON(basePath?: string): Promise<void> {
  if (registry.isReady) {
    console.log('[MapController] Registry already loaded. Skipping GeoJSON load.')
    return
  }

  if (_geoLoadPromise) return _geoLoadPromise

  _geoLoadPromise = (async () => {
    // Ensure LocationResolver is initialized first
    await locationResolver.init()
    await ensureGeoLevelLoaded('province', basePath)
    if (registry.getFeatures('province').length > 0) {
      registry.markReady()
      console.log('[MapController] Registry ready (province-first) ✓')
    } else {
      console.warn('[MapController] Province GeoJSON failed to load; registry not marked ready')
    }
  })()

  try {
    await _geoLoadPromise
  } finally {
    _geoLoadPromise = null
  }
}

// loadGeoDataFromGlobals ถูกลบออก — ใช้ loadGeoDataFromJSON แทนทุกกรณี

let _fitSeq = 0

/** ย้ายแผนที่ไปโฟกัสพื้นที่ที่เลือกตามลำดับชั้นเขต (Subdistrict -> District -> Province -> Health Zone) */
export function fitToScope(
  province = 'all',
  district = 'all',
  subdistrict = 'all',
  region = 'all',
  options?: L.FitBoundsOptions
): void {
  const map = _map
  if (!map) return
  const seq = ++_fitSeq
  const fitOpts: L.FitBoundsOptions = { padding: [40, 40], duration: 1.0, ...options }

  // 1. Zoom to subdistrict
  if (province !== 'all' && district !== 'all' && subdistrict && subdistrict !== 'all') {
    Promise.all([ensureGeoLevelLoaded('subdistrict'), import('../data/healthZones')]).then(([, { computeSubdistrictBounds }]) => {
      if (seq !== _fitSeq || map !== _map || !(map as any)._mapPane) return
      const bounds = computeSubdistrictBounds(province, district, subdistrict)
      if (bounds) {
        map.flyToBounds(bounds, fitOpts)
      }
    }).catch(() => { /* ignore */ })
    return
  }

  // 2. Zoom to district
  if (province !== 'all' && district !== 'all') {
    Promise.all([ensureGeoLevelLoaded('district'), import('../data/healthZones')]).then(([, { computeDistrictBounds }]) => {
      if (seq !== _fitSeq || map !== _map || !(map as any)._mapPane) return
      const bounds = computeDistrictBounds(province, district)
      if (bounds) {
        map.flyToBounds(bounds, fitOpts)
      }
    }).catch(() => { /* ignore */ })
    return
  }

  // 3. Zoom to province
  if (province !== 'all') {
    Promise.all([ensureGeoLevelLoaded('province'), import('../data/healthZones')]).then(([, { computeProvinceBounds }]) => {
      if (seq !== _fitSeq || map !== _map || !(map as any)._mapPane) return
      const bounds = computeProvinceBounds(province)
      if (bounds) {
        map.flyToBounds(bounds, fitOpts)
      }
    }).catch(() => { /* ignore */ })
    return
  }

  // 4. Zoom to health zone (region)
  if (region !== 'all') {
    import('../data/healthZones').then(({ HEALTH_ZONES }) => {
      if (seq !== _fitSeq || map !== _map || !(map as any)._mapPane) return
      const zone = HEALTH_ZONES.find(z => z.id === Number(region))
      if (zone && zone.bounds) {
        map.flyToBounds(zone.bounds as L.LatLngBoundsExpression, fitOpts)
      }
    }).catch(() => { /* ignore */ })
    return
  }

  // 5. Zoom to whole country (fitBounds to Thailand coordinates instead of fixed zoom level)
  map.flyToBounds([[5.61, 97.34], [20.46, 105.63]], fitOpts)
}

/** คำนวณ Bounds และซูม L.Map ใดๆ ให้พอดีกับ Scope (รองรับ 1 และหลายพื้นที่) */
export function fitLeafletMapToScope(
  targetMap: L.Map | null,
  scope: AppState['scope'],
  options?: L.FitBoundsOptions,
  isStale?: () => boolean
): void {
  if (!targetMap) return
  const fitOpts: L.FitBoundsOptions = { padding: [40, 40], duration: 1.0, ...options }
  const items = getActiveScopeItems(scope)
  if (items.length === 0) {
    targetMap.flyToBounds([[5.61, 97.34], [20.46, 105.63]], fitOpts)
    return
  }

  const loadTasks: Promise<void>[] = []
  if (items.some(i => i.province !== 'all' || i.region !== 'all')) loadTasks.push(ensureGeoLevelLoaded('province'))
  if (items.some(i => i.district !== 'all')) loadTasks.push(ensureGeoLevelLoaded('district'))
  if (items.some(i => i.subdistrict && i.subdistrict !== 'all')) loadTasks.push(ensureGeoLevelLoaded('subdistrict'))

  Promise.all([...loadTasks, import('../data/healthZones')]).then((results) => {
    if (isStale?.() || !(targetMap as any)._mapPane) return
    const hz = results[results.length - 1] as typeof import('../data/healthZones')
    let bounds: L.LatLngBoundsExpression | null = null
    if (items.length === 1) {
      const only = items[0]
      if (only.province !== 'all' && only.district !== 'all' && only.subdistrict && only.subdistrict !== 'all') {
        bounds = hz.computeSubdistrictBounds(only.province, only.district, only.subdistrict)
      } else if (only.province !== 'all' && only.district !== 'all') {
        bounds = hz.computeDistrictBounds(only.province, only.district)
      } else if (only.province !== 'all') {
        bounds = hz.computeProvinceBounds(only.province)
      } else if (only.region !== 'all') {
        const zone = hz.HEALTH_ZONES.find(z => z.id === Number(only.region))
        bounds = zone?.bounds ? (zone.bounds as L.LatLngBoundsExpression) : null
      }
    } else {
      bounds = hz.computeMultiScopeBounds(items)
    }
    if (bounds) {
      targetMap.flyToBounds(bounds, fitOpts)
    } else if (items.length === 1 && items[0].province === 'all' && items[0].region === 'all') {
      targetMap.flyToBounds([[5.61, 97.34], [20.46, 105.63]], fitOpts)
    }
  }).catch(() => { /* ignore */ })
}

/** ย้ายแผนที่ครอบคลุมทุกพื้นที่ใน Multi-Area Scope (Union Bounding Box) */
export function fitToScopeObject(scope: AppState['scope'], options?: L.FitBoundsOptions): void {
  const map = _map
  if (!map) return
  const fitOpts: L.FitBoundsOptions = { padding: [40, 40], duration: 1.0, ...options }
  const items = getActiveScopeItems(scope)
  if (items.length === 0) {
    fitToScope('all', 'all', 'all', 'all', fitOpts)
    return
  }
  if (items.length === 1) {
    const only = items[0]
    fitToScope(only.province, only.district, only.subdistrict, only.region, fitOpts)
    return
  }

  const seq = ++_fitSeq
  fitLeafletMapToScope(map, scope, fitOpts, () => seq !== _fitSeq || map !== _map)
}

export function getNextStartValue(v: number): number {
  if (!Number.isFinite(v)) return v
  const str = v.toString()
  if (/[eE]/.test(str)) {
    const [mantissa, expStr] = str.toLowerCase().split('e')
    const exp = parseInt(expStr, 10)
    const fracLen = (mantissa.split('.')[1] || '').length
    const numDecimals = Math.min(15, Math.max(0, fracLen - exp))
    const increment = Math.pow(10, -numDecimals)
    return Number((v + increment).toFixed(numDecimals))
  }
  const dotIdx = str.indexOf('.')
  if (dotIdx === -1) {
    return v + 1
  }
  const numDecimals = str.length - dotIdx - 1
  const increment = Math.pow(10, -numDecimals)
  return Number((v + increment).toFixed(numDecimals))
}

export function getDecimalPlaces(v: number): number {
  if (!Number.isFinite(v)) return 0
  const str = v.toString()
  if (/[eE]/.test(str)) {
    const [mantissa, expStr] = str.toLowerCase().split('e')
    const decimals = (mantissa.split('.')[1] || '').length
    const exp = parseInt(expStr, 10)
    return Math.min(20, Math.max(0, decimals - exp))
  }
  const dotIdx = str.indexOf('.')
  if (dotIdx === -1) return 0
  return Math.min(20, str.length - dotIdx - 1)
}

/** Format class intervals from breaks without inverted or redundant X-X labels */
export function buildLegendBands(
  breaks: number[],
  breaksStart: number,
  paletteColors: string[]
): Array<{ color: string; label: string }> {
  if (breaks.length === 0 || paletteColors.length === 0) return []
  const maxDec = Math.max(getDecimalPlaces(breaksStart), ...breaks.map(getDecimalPlaces), 0)
  const step = maxDec > 0 ? Math.pow(10, -maxDec) : 1
  const starts = breaks.map((b, i) => {
    const rawStart =
      i === 0
        ? Math.min(breaksStart, b)
        : Number((breaks[i - 1] + step).toFixed(Math.min(20, maxDec)))
    return Math.min(rawStart, b)
  })
  const fmt = (v: number) =>
    v.toLocaleString(undefined, { minimumFractionDigits: maxDec, maximumFractionDigits: maxDec })

  const bands = breaks.map((b, i) => {
    const startVal = starts[i]
    return {
      color: paletteColors[i] ?? paletteColors[paletteColors.length - 1],
      label: startVal === b ? fmt(b) : `${fmt(startVal)}–${fmt(b)}`,
    }
  })

  bands.push({
    color: paletteColors[breaks.length] ?? paletteColors[paletteColors.length - 1],
    label: `>${fmt(breaks[breaks.length - 1])}`,
  })
  return bands
}

export function calcBreaks(values: number[], numClasses: number = 5): number[] {
  const defaultBreaks = [1, 5, 10, 50, 100, 500, 1000, 5000]
  const targetLen = numClasses - 1
  if (targetLen <= 0) return []
  if (values.length === 0) return defaultBreaks.slice(0, targetLen)
  const sorted = [...values].filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
  if (sorted.length === 0) return defaultBreaks.slice(0, targetLen)

  const len = sorted.length
  const breaks: number[] = []
  for (let i = 1; i <= targetLen; i++) {
    const fraction = i / numClasses
    const index = Math.floor(len * fraction)
    const val = sorted[index >= len ? len - 1 : index] ?? defaultBreaks[i - 1] ?? i
    breaks.push(val)
  }

  const unique = [...new Set(breaks)].filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b)

  // Calculate dynamic step size based on actual unique breaks sequence
  let step = 10
  if (unique.length >= 2) {
    step = unique[unique.length - 1] - unique[unique.length - 2]
  } else if (unique.length === 1) {
    step = unique[0] > 0 ? unique[0] : 10
  }
  if (!Number.isFinite(step) || step <= 0) step = 10

  // Handle float precision if unique breaks contain decimals (including scientific notation)
  let decimalPlaces = 0
  unique.forEach(v => {
    const dec = Math.min(15, getDecimalPlaces(v))
    if (dec > decimalPlaces) decimalPlaces = dec
  })

  while (unique.length < targetLen) {
    const lastVal = unique[unique.length - 1] ?? 0
    const nextVal = step >= 1e-15 ? parseFloat((lastVal + step).toFixed(decimalPlaces)) : lastVal + step
    unique.push(nextVal)
  }
  return unique
}

/** แปลงค่า → สี */
export function getColor(value: number, breaks: number[], palette: string, customColors?: string[]): string {
  if (!Number.isFinite(value) || value <= 0) return 'transparent'
  const colors = (palette === 'Custom' && customColors && customColors.length > 0)
    ? customColors
    : (COLOR_PALETTES[palette] ?? COLOR_PALETTES.YlOrRd)
  for (let i = 0; i < breaks.length; i++) {
    if (value <= breaks[i]) return colors[i] ?? colors[colors.length - 1]
  }
  return colors[breaks.length] ?? colors[colors.length - 1]
}

/** ซูมแผนที่ไปยัง bounds ที่กำหนด */
export function zoomToBounds(
  bounds: L.LatLngBoundsExpression,
  options?: L.FitBoundsOptions
): void {
  const map = getMap()
  if (!map) return
  map.flyToBounds(bounds, { padding: [30, 30], maxZoom: 11, duration: 1.0, ...options })
}

/** รีเซ็ตมุมมองกลับเต็มประเทศ */
export function resetZoom(): void {
  const map = getMap()
  if (!map) return
  map.flyToBounds([[5.61, 97.34], [20.46, 105.63]], { padding: [40, 40], duration: 1.0 })
}

/** สร้าง TileLayer ของ Base Map ตาม style เพื่อใช้ซ้ำได้ทั้ง main map และ extra map widgets */
export function createBaseTileLayer(
  style: AppState['baseMapStyle'],
  paneName: string = PANES.BASE.name,
  opacity: number = 1
): L.TileLayer {
  let url = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
  let maxNativeZoom = 16

  if (style === 'street') {
    url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
    maxNativeZoom = 19
  } else if (style === 'satellite') {
    url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    maxNativeZoom = 17
  }

  return L.tileLayer(url, {
    maxZoom: 20,
    maxNativeZoom,
    pane: paneName,
    opacity,
    crossOrigin: true,
  })
}

/** สลับแผนที่ฐาน (Base Map) เป็นแบบโลกมืด แผนที่ถนน หรือภาพดาวเทียม */
export function switchBaseMap(style: 'dark' | 'street' | 'satellite'): void {
  const map = _map
  if (!map) return
  if (_currentTileLayer && _currentBaseMapStyle === style && map.hasLayer(_currentTileLayer)) return

  if (_currentTileLayer) {
    map.removeLayer(_currentTileLayer)
    _currentTileLayer = null
  }

  const showBaseMap = useAppStore.getState().showBaseMap
  _currentTileLayer = createBaseTileLayer(style, PANES.BASE.name, showBaseMap ? 1 : 0).addTo(map)
  _currentBaseMapStyle = style
  console.log(`[MapController] Base map switched to: ${style}`)
}

/** สลับการแสดงผล/ซ่อน แผนที่พื้นหลัง (Base Map) */
export function updateBaseMapVisibility(show: boolean): void {
  if (_currentTileLayer) {
    _currentTileLayer.setOpacity(show ? 1 : 0)
  }
}
