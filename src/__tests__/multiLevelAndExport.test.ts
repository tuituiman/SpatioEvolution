import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getEffectiveLabelLevels } from '../utils/labelHelpers'
import { MAX_VIDEO_FRAMES, selectVideoMimeType } from '../core/mapExporter'
import { createGifEncoder } from '../core/offlineEncoder'
import { drawPointShapeOnCanvas } from '../core/canvasMapRenderer'
import { useAppStore } from '../store/useAppStore'

describe('Multi-Level Area Labels & Transparent Video Export', () => {
  beforeEach(() => {
    useAppStore.setState({
      adminLevel: 'district',
      mapLabelLevels: [],
      mapLabelNameLevel: 'default',
      canvasSettings: {
        aspectRatio: '16:9',
        theme: 'dark',
        transparentBg: false,
      },
    })
  })

  it('getEffectiveLabelLevels resolves default single level, legacy override, and sorted multi-level combinations', () => {
    expect(getEffectiveLabelLevels([], 'default', 'province')).toEqual(['province'])
    expect(getEffectiveLabelLevels([], 'default', 'subdistrict')).toEqual(['subdistrict'])
    expect(getEffectiveLabelLevels([], 'province', 'district')).toEqual(['province'])
    expect(getEffectiveLabelLevels([], 'district', 'subdistrict')).toEqual(['district'])

    // Multi-level sorts canonically: region -> province -> district -> subdistrict
    expect(getEffectiveLabelLevels(['district', 'region', 'province'], 'default', 'province')).toEqual([
      'region',
      'province',
      'district',
    ])
    expect(getEffectiveLabelLevels(['subdistrict', 'district', 'subdistrict'], 'default', 'province')).toEqual([
      'district',
      'subdistrict',
    ])
  })

  it('useAppStore.toggleMapLabelLevel supports adding/removing multiple levels and transparentBg settings', () => {
    const store = useAppStore.getState()

    // Initial implicit default is adminLevel ('district'), toggling 'province' keeps both
    store.toggleMapLabelLevel('province')
    expect(useAppStore.getState().mapLabelLevels).toEqual(['province', 'district'])

    // Add 'region' -> sorted canonical order
    store.toggleMapLabelLevel('region')
    expect(useAppStore.getState().mapLabelLevels).toEqual(['region', 'province', 'district'])

    // Remove middle level
    store.toggleMapLabelLevel('province')
    expect(useAppStore.getState().mapLabelLevels).toEqual(['region', 'district'])

    // Reset via setMapLabelLevels([])
    store.setMapLabelLevels([])
    expect(useAppStore.getState().mapLabelLevels).toEqual([])
    expect(useAppStore.getState().mapLabelNameLevel).toBe('default')

    // Transparent canvas background toggle
    store.setCanvasSettings({ transparentBg: true })
    expect(useAppStore.getState().canvasSettings.transparentBg).toBe(true)
    expect(useAppStore.getState().canvasSettings.aspectRatio).toBe('16:9')
  })

  it('selectVideoMimeType forces WebM (VP9/VP8 alpha) when transparent is true even if MP4 is supported', () => {
    const allSupported = () => true
    const transparentRes = selectVideoMimeType(true, allSupported)
    expect(transparentRes.filenameExtension).toBe('webm')
    expect(transparentRes.mimeType).toBe('video/webm;codecs=vp9')

    const vp8Only = (type: string) => type === 'video/webm;codecs=vp8' || type.startsWith('video/mp4')
    const transparentVp8 = selectVideoMimeType(true, vp8Only)
    expect(transparentVp8.filenameExtension).toBe('webm')
    expect(transparentVp8.mimeType).toBe('video/webm;codecs=vp8')

    // Non-transparent prefers MP4 H.264 first when supported
    const opaqueRes = selectVideoMimeType(false, allSupported)
    expect(opaqueRes.filenameExtension).toBe('mp4')
    expect(opaqueRes.mimeType).toContain('video/mp4')
  })

  it('MAX_VIDEO_FRAMES supports >= 500 streaming frames without OOM limits', () => {
    expect(MAX_VIDEO_FRAMES).toBeGreaterThanOrEqual(500)
  })

  it('createGifEncoder encodes transparent & opaque multi-frame GIF89a blobs', async () => {
    const w = 4
    const h = 4
    const rgba = new Uint8ClampedArray(w * h * 4)
    // Half transparent (alpha = 0), half opaque indigo
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4
      if (i < 8) {
        rgba[idx] = 0
        rgba[idx + 1] = 0
        rgba[idx + 2] = 0
        rgba[idx + 3] = 0
      } else {
        rgba[idx] = 79
        rgba[idx + 1] = 70
        rgba[idx + 2] = 229
        rgba[idx + 3] = 255
      }
    }

    const mockCtx = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: rgba, width: w, height: h })),
    }
    const origCreate = document.createElement.bind(document)
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return { width: w, height: h, getContext: () => mockCtx } as unknown as HTMLCanvasElement
      }
      return origCreate(tag)
    })

    try {
      const fakeFrame = document.createElement('canvas')
      const transEnc = createGifEncoder(w, h, true)
      await transEnc.addFrame(fakeFrame, 300)
      await transEnc.addFrame(fakeFrame, 300)
      const transRes = await transEnc.finish()
      expect(transRes.filenameExtension).toBe('gif')
      expect(transRes.blob.type).toBe('image/gif')
      const transBuf = await transRes.blob.arrayBuffer()
      const transHdr = new TextDecoder().decode(new Uint8Array(transBuf.slice(0, 6)))
      expect(transHdr).toBe('GIF89a')

      const opaqueEnc = createGifEncoder(w, h, false)
      await opaqueEnc.addFrame(fakeFrame, 250)
      const opaqueRes = await opaqueEnc.finish()
      expect(opaqueRes.filenameExtension).toBe('gif')
      expect(opaqueRes.blob.size).toBeGreaterThan(20)
    } finally {
      spy.mockRestore()
    }
  })

  it('drawPointShapeOnCanvas traces all 6 supported point shapes cleanly', () => {
    const shapes = ['circle', 'square', 'triangle', 'diamond', 'star', 'cross'] as const
    const mockCtx = {
      beginPath: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
    } as unknown as CanvasRenderingContext2D

    for (const shape of shapes) {
      drawPointShapeOnCanvas(mockCtx, shape, 50, 50, 8)
    }

    expect(mockCtx.beginPath).toHaveBeenCalledTimes(shapes.length)
    expect(mockCtx.arc).toHaveBeenCalledTimes(1)
    expect(mockCtx.rect).toHaveBeenCalledTimes(1)
    expect(mockCtx.closePath).toHaveBeenCalledTimes(4) // triangle, diamond, star, cross
  })
})
