import { domToPng, domToCanvas } from 'modern-screenshot'
import { useAppStore, type MapWidgetConfig } from '../store/useAppStore'
import { updateBaseMapVisibility } from '../map/mapController'
import { getExportMap } from '../map/exportMapRegistry'
import { renderMapFrameToCanvas } from './canvasMapRenderer'
import {
  createGifEncoder,
  createWebCodecsMp4Encoder,
  createMediaRecorderEncoder,
  type StreamingEncoder,
  type VideoFormat,
} from './offlineEncoder'

/**
 * สร้าง filter function สำหรับ modern-screenshot
 * ใช้แทน ignoreElements ของ html2canvas
 * คืนค่า true = รวม, false = ไม่รวม
 */
function makeExportFilter(hideBasePane: boolean) {
  return (el: Node): boolean => {
    if (!(el instanceof Element)) return true

    // Ignore elements with no-export class
    if (el.classList.contains('no-export')) return false

    // Ignore base tile pane when globally hidden or inside a per-map wrapper with base map disabled
    if ((el.classList.contains('leaflet-base-pane') || el.classList.contains('leaflet-basePane-pane')) && (hideBasePane || Boolean(el.closest('.export-hide-base-pane')))) {
      return false
    }

    // Ignore buttons
    if (el.tagName?.toUpperCase() === 'BUTTON') return false

    // Ignore settings buttons
    if (el.classList.contains('settings-btn')) return false

    // Ignore resize handles
    if (el.classList.contains('resize-handle')) return false

    // Ignore leaflet map controls
    if (el.classList.contains('leaflet-control-container')) return false

    return true
  }
}

/**
 * รอให้ font ทั้งหมดโหลดเสร็จก่อน capture
 */
async function waitForFonts(): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready
  }
  // รอเพิ่ม 100ms เพื่อให้ browser render font ที่โหลดเสร็จ
  await new Promise(resolve => setTimeout(resolve, 100))
}

/** Choose best MediaRecorder MIME type; transparent video or explicit 'webm' requires WebM */
export function selectVideoMimeType(
  transparent: boolean,
  preferredOrSupported?: 'mp4' | 'webm' | ((type: string) => boolean),
  maybeSupported?: (type: string) => boolean
): { mimeType: string; filenameExtension: 'mp4' | 'webm' } {
  const preferredFormat = typeof preferredOrSupported === 'string' ? preferredOrSupported : undefined
  const isTypeSupported =
    typeof preferredOrSupported === 'function'
      ? preferredOrSupported
      : maybeSupported ??
        ((type: string) =>
          typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
            ? MediaRecorder.isTypeSupported(type)
            : false)

  const candidates = (transparent || preferredFormat === 'webm')
    ? [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ]
    : [
        'video/mp4;codecs=avc1.4d401f',
        'video/mp4;codecs=avc1',
        'video/mp4;codecs=h264',
        'video/mp4',
        'video/webm;codecs=h264',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ]

  for (const type of candidates) {
    if (isTypeSupported(type)) {
      return {
        mimeType: type,
        filenameExtension: type.includes('video/mp4') ? 'mp4' : 'webm',
      }
    }
  }
  return {
    mimeType: '',
    filenameExtension: transparent ? 'webm' : 'webm',
  }
}

function beginCaptureSession(
  extraElements: Array<HTMLElement | null>,
  transparent: boolean
): () => void {
  const extraMapEls = Array.from(document.querySelectorAll('[id^="spatio-map-"]')).filter(
    (el): el is HTMLElement => el instanceof HTMLElement
  )
  const targets = Array.from(
    new Set([
      ...extraElements,
      ...extraMapEls,
      document.getElementById('spatio-capture-area'),
      document.getElementById('spatio-map-export-wrapper'),
      document.getElementById('spatio-map'),
    ].filter((el): el is HTMLElement => el !== null))
  )
  const hadTrans = targets.map(el => el.classList.contains('export-transparent-bg'))
  const hadNoAnim = targets.map(el => el.classList.contains('export-no-anim'))
  const checkerboardRemoved: HTMLElement[] = []

  targets.forEach(el => {
    el.classList.add('export-no-anim')
    if (el.classList.contains('spatio-checkerboard')) {
      el.classList.remove('spatio-checkerboard')
      checkerboardRemoved.push(el)
    }
    el.querySelectorAll('.spatio-checkerboard').forEach(child => {
      if (child instanceof HTMLElement) {
        child.classList.remove('spatio-checkerboard')
        checkerboardRemoved.push(child)
      }
    })
  })

  if (transparent) {
    updateBaseMapVisibility(false)
    targets.forEach(el => el.classList.add('export-transparent-bg'))
  }

  return () => {
    checkerboardRemoved.forEach(el => el.classList.add('spatio-checkerboard'))
    targets.forEach((el, idx) => {
      if (!hadNoAnim[idx]) el.classList.remove('export-no-anim')
      if (transparent && !hadTrans[idx]) el.classList.remove('export-transparent-bg')
    })
    if (transparent) {
      const s = useAppStore.getState()
      const mapWidgets = s.canvasWidgets.filter(w => w.type === 'map')
      const primaryId = mapWidgets[0]?.id
      const primaryShow = primaryId
        ? ((s.widgetConfigs[primaryId] as MapWidgetConfig | undefined)?.showBaseMap ?? s.showBaseMap)
        : s.showBaseMap
      const isExportCanvasActive = Boolean(document.getElementById('spatio-map-export-wrapper'))
      const restoreVisible = isExportCanvasActive
        ? (!s.canvasSettings.transparentBg && primaryShow)
        : s.showBaseMap
      updateBaseMapVisibility(restoreVisible)
    }
  }
}

/**
 * Captures the specified map container DOM element and exports it as a PNG Data URL.
 * ใช้ modern-screenshot (domToPng) แทน html2canvas เพื่อรองรับ font ภาษาไทย (Noto Sans Thai) ได้ดีกว่า
 */
export async function exportMapAsImage(
  mapElementId: string,
  scale: number = 2,
  transparent: boolean = false
): Promise<string> {
  const element = document.getElementById(mapElementId)
  if (!element) throw new Error(`Map element #${mapElementId} not found`)

  const store = useAppStore.getState()
  const originalSelectedWidgetId = store.selectedWidgetId
  const originalSelectedLabelId = store.selectedLabelId
  let restoreCapture: (() => void) | null = null

  // ปิดกรอบการเลือกชั่วคราวเพื่อซ่อนกรอบสีน้ำเงิน/ปุ่มรีไซส์
  store.setSelectedWidgetId(null)
  store.setSelectedLabelId(null)

  try {
    restoreCapture = beginCaptureSession([element], transparent)

    // รอให้ font โหลดเสร็จ และ DOM flush สไตล์การส่งออกก่อน capture
    await waitForFonts()
    await waitForDomPaint()

    const hasAnyVisibleBaseMap = !transparent && (() => {
      const mapWidgets = store.canvasWidgets.filter(w => w.type === 'map')
      if (mapWidgets.length === 0) return store.showBaseMap
      return mapWidgets.some(w => {
        const cfg = store.widgetConfigs[w.id] as MapWidgetConfig | undefined
        return cfg?.showBaseMap ?? store.showBaseMap
      })
    })()

    const bgColor = transparent
      ? 'transparent'
      : store.canvasSettings.theme === 'light'
        ? '#ffffff'
        : '#0f172a'
    // ใช้ modern-screenshot (domToPng) แทน html2canvas
    const dataUrl = await domToPng(element, {
      scale: scale,
      backgroundColor: bgColor,
      filter: makeExportFilter(!hasAnyVisibleBaseMap),
      style: {
        fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
      },
    })

    return dataUrl
  } finally {
    restoreCapture?.()
    // คืนค่าการเลือกกลับมาตามเดิม
    store.setSelectedWidgetId(originalSelectedWidgetId)
    store.setSelectedLabelId(originalSelectedLabelId)
  }
}

function resolveActiveMapExportTarget() {
  const s = useAppStore.getState()
  const mapWidgets = s.canvasWidgets.filter(w => w.type === 'map')
  const primaryId = mapWidgets[0]?.id
  const selectedMap = s.selectedWidgetId ? mapWidgets.find(w => w.id === s.selectedWidgetId) : undefined
  const active = selectedMap ?? mapWidgets[0]
  if (!active) {
    return {
      widgetId: undefined,
      elementId: 'spatio-map-export-wrapper',
      mapInstance: getExportMap(undefined),
      scopeOverride: undefined,
    }
  }
  const isPrimary = active.id === primaryId
  const cfg = s.widgetConfigs[active.id] as MapWidgetConfig | undefined
  return {
    widgetId: active.id,
    elementId: isPrimary ? 'spatio-map-export-wrapper' : `spatio-map-export-wrapper-${active.id}`,
    mapInstance: getExportMap(active.id),
    scopeOverride: cfg?.customScope ?? undefined,
  }
}

/**
 * ดึงเฉพาะรูปแผนที่พร้อมป้ายกำกับ โดยไม่เอาพื้นหลัง (โปร่งใส)
 */
export async function exportOnlyMapAsImage(scale: number = 2): Promise<string> {
  const { elementId } = resolveActiveMapExportTarget()
  const element = document.getElementById(elementId)
  if (!element) throw new Error(`Map wrapper element #${elementId} not found`)

  const store = useAppStore.getState()
  const originalSelectedWidgetId = store.selectedWidgetId
  const originalSelectedLabelId = store.selectedLabelId
  let restoreCapture: (() => void) | null = null

  try {
    // ปิดกรอบการเลือกชั่วคราวเพื่อซ่อนกรอบสีน้ำเงิน/ปุ่มรีไซส์
    store.setSelectedWidgetId(null)
    store.setSelectedLabelId(null)

    restoreCapture = beginCaptureSession([element], true)

    // รอให้ font โหลดเสร็จ และ DOM flush สไตล์การส่งออกก่อน capture
    await waitForFonts()
    await waitForDomPaint()

    const dataUrl = await domToPng(element, {
      scale: scale,
      backgroundColor: 'transparent',
      filter: makeExportFilter(true),
      style: {
        fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
      },
    })
    return dataUrl
  } finally {
    restoreCapture?.()
    // คืนค่าการเลือกกลับมาตามเดิม
    store.setSelectedWidgetId(originalSelectedWidgetId)
    store.setSelectedLabelId(originalSelectedLabelId)
  }
}


export type { VideoFormat }

export type VideoResolution = 'original' | '720p' | '1080p' | '2k' | '4k'

/** ขีดสูงสุดของ frames ต่อการส่งออก 1 ครั้ง (รองรับ streaming O(1) memory) */
export const MAX_VIDEO_FRAMES = 500

export interface ExportVideoOptions {
  mapElementId: string
  fps?: number
  stepDurationMs?: number
  resolution?: VideoResolution
  startStepIndex?: number
  endStepIndex?: number
  transparent?: boolean
  mapOnly?: boolean
  format?: VideoFormat
  signal?: AbortSignal
  onProgress?: (current: number, total: number, phase: 'capture' | 'record') => void
  onMemoryWarning?: (estimatedMB: number) => void
}

export interface ExportVideoResult {
  blob: Blob
  filenameExtension: string
}

function waitForDomPaint(): Promise<void> {
  return new Promise(resolve => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 60)
      })
    })
  })
}

/**
 * Exports a timeline animation using Hybrid + Pure Canvas Map + Offline Streaming Encoder:
 * - Pure Canvas Vector fast path when mapOnly && (!showBaseMap || transparent)
 * - Streaming DOM capture (no full frame buffer in RAM, ~60ms settle instead of full wall-clock wait)
 * - Encodes directly to Transparent GIF (gifenc), fast WebCodecs MP4 (mp4-muxer), or WebM Alpha
 */
export async function exportTimelineAsVideo(options: ExportVideoOptions): Promise<ExportVideoResult> {
  const {
    mapElementId,
    fps = 2,
    stepDurationMs = 800,
    resolution = '1080p',
    startStepIndex = 0,
    endStepIndex,
    transparent = false,
    mapOnly = false,
    format,
    signal,
    onProgress,
  } = options

  const targetFormat: VideoFormat = format ?? (transparent ? 'gif' : 'mp4')
  const effectiveTransparent = targetFormat === 'mp4' ? false : transparent

  if (signal?.aborted) {
    throw new DOMException('Video export aborted', 'AbortError')
  }

  const activeMapTarget = mapOnly ? resolveActiveMapExportTarget() : null
  const targetElementId = activeMapTarget ? activeMapTarget.elementId : mapElementId
  const element = document.getElementById(targetElementId)
  if (!element) throw new Error(`Map element #${targetElementId} not found`)

  const store = useAppStore.getState()
  const isTh = store.language === 'th'

  const totalSteps = store.periods.length
  if (totalSteps === 0) throw new Error(isTh ? 'ไม่มีข้อมูลไทม์ไลน์ที่จะบันทึก' : 'No timeline data to record')

  const startIdx = Math.max(0, Math.min(startStepIndex, totalSteps - 1))
  const endIdx = Math.max(startIdx, Math.min(endStepIndex ?? (totalSteps - 1), totalSteps - 1))
  const stepsToRecord = endIdx - startIdx + 1

  if (stepsToRecord > MAX_VIDEO_FRAMES) {
    throw new Error(isTh
      ? `จำนวน frames (${stepsToRecord}) เกินขีดสูงสุด ${MAX_VIDEO_FRAMES} frames\nกรุณาลดช่วงเวลาที่ export หรือแบ่งส่งออกเป็นช่วง`
      : `Frame count (${stepsToRecord}) exceeds maximum limit of ${MAX_VIDEO_FRAMES} frames.`)
  }

  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error(isTh ? 'พื้นที่ส่งออกมีขนาดเป็นศูนย์ (ไม่พบขนาดบนหน้าจอ)' : 'Export area has zero dimensions')
  }

  const wasPlaying = store.isPlaying
  const originalStep = store.currentStep
  const originalSelectedWidgetId = store.selectedWidgetId
  const originalSelectedLabelId = store.selectedLabelId
  const originalTimelineStartKey = store.timelineStartKey
  const originalTimelineEndKey = store.timelineEndKey
  const originalCropChartToRange = store.cropChartToRange
  const originalSelectedPeriods = new Set(store.selectedPeriods)
  const bgColor = effectiveTransparent
    ? 'transparent'
    : store.canvasSettings.theme === 'light'
      ? '#ffffff'
      : '#0f172a'

  let encoder: StreamingEncoder | null = null
  let finished = false
  let vectorCanvas: HTMLCanvasElement | null = null
  let restoreCapture: (() => void) | null = null
  const onAbort = () => {
    encoder?.abort()
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const exportStartKey = store.periods[startIdx]?.key ?? null
    const exportEndKey = store.periods[endIdx]?.key ?? null
    useAppStore.setState({
      timelineStartKey: exportStartKey,
      timelineEndKey: exportEndKey,
      cropChartToRange: true,
      ...(originalSelectedPeriods.size > 0 ? { selectedPeriods: new Set<string>() } : {}),
    })
    store.syncStats()

    store.setIsPlaying(false)
    store.setSelectedWidgetId(null)
    store.setSelectedLabelId(null)

    restoreCapture = beginCaptureSession([element], effectiveTransparent)

    let scale = 1
    if (resolution === '720p') {
      scale = 720 / rect.height
    } else if (resolution === '1080p') {
      scale = 1080 / rect.height
    } else if (resolution === '2k') {
      scale = 1440 / rect.height
    } else if (resolution === '4k') {
      scale = 2160 / rect.height
    }

    const targetWidth = Math.max(2, Math.round((rect.width * scale) / 2) * 2)
    const targetHeight = Math.max(2, Math.round((rect.height * scale) / 2) * 2)

    await waitForFonts()

    // Select offline/streaming encoder by format
    if (targetFormat === 'gif') {
      encoder = createGifEncoder(targetWidth, targetHeight, effectiveTransparent)
    } else if (targetFormat === 'mp4') {
      encoder = await createWebCodecsMp4Encoder(targetWidth, targetHeight)
      if (!encoder) {
        if (!window.MediaRecorder) {
          throw new Error(isTh ? 'browser ไม่รองรับ WebCodecs หรือ MediaRecorder' : 'Browser lacks WebCodecs and MediaRecorder')
        }
        encoder = createMediaRecorderEncoder(targetWidth, targetHeight, fps, false, (t) => selectVideoMimeType(t, 'mp4'))
      }
    } else {
      if (!window.MediaRecorder) {
        throw new Error(isTh ? 'browser ของคุณไม่รองรับการส่งออก WebM' : 'Browser does not support WebM export')
      }
      encoder = createMediaRecorderEncoder(targetWidth, targetHeight, fps, effectiveTransparent, (t) => selectVideoMimeType(t, 'webm'))
    }

    const activeMapShowBaseMap = activeMapTarget?.widgetId
      ? ((store.widgetConfigs[activeMapTarget.widgetId] as MapWidgetConfig | undefined)?.showBaseMap ?? store.showBaseMap)
      : store.showBaseMap
    const anyMapShowsBaseMap = mapOnly
      ? activeMapShowBaseMap
      : (() => {
          const mapWidgets = store.canvasWidgets.filter(w => w.type === 'map')
          if (mapWidgets.length === 0) return store.showBaseMap
          return mapWidgets.some(w => {
            const cfg = store.widgetConfigs[w.id] as MapWidgetConfig | undefined
            return cfg?.showBaseMap ?? store.showBaseMap
          })
        })()
    const usePureCanvas = mapOnly && (!activeMapShowBaseMap || effectiveTransparent)
    let vectorCtx: CanvasRenderingContext2D | null = null
    if (usePureCanvas) {
      vectorCanvas = document.createElement('canvas')
      vectorCanvas.width = targetWidth
      vectorCanvas.height = targetHeight
      vectorCtx = vectorCanvas.getContext('2d')
    }

    const frameDurationMs = stepDurationMs > 0 ? stepDurationMs : (1000 / fps)

    for (let i = startIdx; i <= endIdx; i++) {
      if (signal?.aborted) {
        encoder.abort()
        throw new DOMException('Video export aborted', 'AbortError')
      }

      const currentProgress = i - startIdx + 1
      if (onProgress) onProgress(currentProgress, stepsToRecord, 'capture')

      let frameCanvas: HTMLCanvasElement | null = null
      let renderedPure = false

      try {
        if (usePureCanvas && vectorCanvas && vectorCtx) {
          renderedPure = renderMapFrameToCanvas(vectorCtx, targetWidth, targetHeight, i, {
            transparent: effectiveTransparent,
            bgColor,
            startIdx,
            endIdx,
            mapInstance: activeMapTarget?.mapInstance,
            scopeOverride: activeMapTarget?.scopeOverride,
            widgetId: activeMapTarget?.widgetId,
          })
          if (renderedPure) {
            frameCanvas = vectorCanvas
          }
        }

        if (!frameCanvas) {
          store.setCurrentStep(i)
          await waitForDomPaint()
          if (signal?.aborted) {
            encoder.abort()
            throw new DOMException('Video export aborted', 'AbortError')
          }
          frameCanvas = await domToCanvas(element, {
            scale,
            backgroundColor: bgColor,
            filter: makeExportFilter(effectiveTransparent || !anyMapShowsBaseMap),
            style: {
              fontFamily: "'Inter', 'Noto Sans Thai', 'Leelawadee UI', Tahoma, sans-serif",
            },
          })
          if (signal?.aborted) {
            encoder.abort()
            throw new DOMException('Video export aborted', 'AbortError')
          }
        }

        await encoder.addFrame(frameCanvas, frameDurationMs)

        if (signal?.aborted) {
          encoder.abort()
          throw new DOMException('Video export aborted', 'AbortError')
        }
      } finally {
        if (frameCanvas && !renderedPure && frameCanvas !== vectorCanvas) {
          frameCanvas.width = 0
          frameCanvas.height = 0
        }
      }
    }

    if (signal?.aborted) {
      encoder.abort()
      throw new DOMException('Video export aborted', 'AbortError')
    }

    if (onProgress) onProgress(stepsToRecord, stepsToRecord, 'record')
    const result = await encoder.finish()
    finished = true
    return result
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (!finished) {
      encoder?.abort()
    }
    restoreCapture?.()
    if (vectorCanvas) {
      vectorCanvas.width = 0
      vectorCanvas.height = 0
    }
    useAppStore.setState({
      timelineStartKey: originalTimelineStartKey,
      timelineEndKey: originalTimelineEndKey,
      cropChartToRange: originalCropChartToRange,
      selectedPeriods: originalSelectedPeriods,
    })
    store.syncStats()
    store.setCurrentStep(originalStep)
    store.setIsPlaying(wasPlaying)
    store.setSelectedWidgetId(originalSelectedWidgetId)
    store.setSelectedLabelId(originalSelectedLabelId)
  }
}
