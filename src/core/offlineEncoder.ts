import { GIFEncoder, quantize, applyPalette } from 'gifenc'
import { Muxer, ArrayBufferTarget } from 'mp4-muxer'

export type VideoFormat = 'mp4' | 'webm' | 'gif'

export interface StreamingEncoder {
  addFrame(canvas: HTMLCanvasElement, durationMs: number): Promise<void>
  finish(): Promise<{ blob: Blob; filenameExtension: VideoFormat }>
  abort(): void
}

function createScratchCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
} {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Could not create 2D Canvas Context')
  return { canvas, ctx }
}

/** Pre-threshold alpha (0 or 255) before 1-bit GIF quantization so semi-transparent pixels never fringe */
export function preThresholdGifRgba(rgba: Uint8Array): void {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] <= 127) {
      rgba[i] = 0
      rgba[i + 1] = 0
      rgba[i + 2] = 0
      rgba[i + 3] = 0
    } else {
      rgba[i + 3] = 255
    }
  }
}

/** Ensure the transparent palette entry sits at index 0 for strict dispose: 2 viewers (Canva / PowerPoint) */
export function normalizeTransparentGifPalette(
  palette: number[][],
  index: Uint8Array
): { hasTransparency: boolean; transparentIndex: number } {
  const foundIdx = palette.findIndex(c => c.length >= 4 && c[3] === 0)
  if (foundIdx < 0) return { hasTransparency: false, transparentIndex: 0 }
  if (foundIdx > 0) {
    const tmp = palette[0]
    palette[0] = palette[foundIdx]
    palette[foundIdx] = tmp
    for (let i = 0; i < index.length; i++) {
      if (index[i] === 0) index[i] = foundIdx
      else if (index[i] === foundIdx) index[i] = 0
    }
  }
  return { hasTransparency: true, transparentIndex: 0 }
}

/** Quantize opaque pixels only in RGB565 and map alpha <= 127 directly to index 0 so dark text/borders never get holes */
export function quantizeTransparentGifFrame(
  rgba: Uint8Array,
  width: number,
  height: number,
  scratchOpaque?: Uint8Array,
  scratchIndex?: Uint8Array
): { palette: number[][]; index: Uint8Array; hasTransparency: boolean; transparentIndex: number } {
  const totalPixels = width * height
  let opaqueCount = 0
  for (let p = 0; p < totalPixels; p++) {
    if (rgba[p * 4 + 3] > 127) opaqueCount++
  }
  const index = scratchIndex && scratchIndex.length === totalPixels ? scratchIndex : new Uint8Array(totalPixels)
  if (opaqueCount === 0) {
    index.fill(0)
    return {
      palette: [[0, 0, 0], [0, 0, 0]],
      index,
      hasTransparency: true,
      transparentIndex: 0,
    }
  }

  const opaqueLen = opaqueCount * 4
  const opaqueBuf = scratchOpaque && scratchOpaque.length >= opaqueLen ? scratchOpaque : new Uint8Array(opaqueLen)
  const opaqueRgba = opaqueBuf.length === opaqueLen ? opaqueBuf : opaqueBuf.subarray(0, opaqueLen)
  let oi = 0
  for (let p = 0; p < totalPixels; p++) {
    const src = p * 4
    if (rgba[src + 3] > 127) {
      opaqueRgba[oi] = rgba[src]
      opaqueRgba[oi + 1] = rgba[src + 1]
      opaqueRgba[oi + 2] = rgba[src + 2]
      opaqueRgba[oi + 3] = 255
      oi += 4
    }
  }

  const opaquePalette = quantize(opaqueRgba, 255, { format: 'rgb565' }) as number[][]
  const opaqueIdx = applyPalette(opaqueRgba, opaquePalette, 'rgb565')
  const palette: number[][] = [[0, 0, 0], ...opaquePalette]

  let op = 0
  for (let p = 0; p < totalPixels; p++) {
    if (rgba[p * 4 + 3] > 127) {
      index[p] = opaqueIdx[op++] + 1
    } else {
      index[p] = 0
    }
  }

  return {
    palette,
    index,
    hasTransparency: opaqueCount < totalPixels,
    transparentIndex: 0,
  }
}

/** O(1) memory streaming GIF encoder with optional 1-bit transparency (Canva / PowerPoint / Slides ready) */
export function createGifEncoder(
  width: number,
  height: number,
  transparent: boolean
): StreamingEncoder {
  const gif = GIFEncoder()
  const { canvas: scratch, ctx } = createScratchCanvas(width, height)
  const totalPixels = width * height
  let scratchOpaque: Uint8Array | null = transparent ? new Uint8Array(totalPixels * 4) : null
  let scratchIndex: Uint8Array | null = transparent ? new Uint8Array(totalPixels) : null
  let frameCount = 0
  let aborted = false

  return {
    async addFrame(frameCanvas: HTMLCanvasElement, durationMs: number): Promise<void> {
      if (aborted) return
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(frameCanvas, 0, 0, width, height)
      const { data } = ctx.getImageData(0, 0, width, height)
      const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)

      if (transparent) {
        const { palette, index, hasTransparency, transparentIndex } = quantizeTransparentGifFrame(
          rgba,
          width,
          height,
          scratchOpaque ?? undefined,
          scratchIndex ?? undefined
        )
        gif.writeFrame(index, width, height, {
          palette,
          delay: Math.max(20, Math.round(durationMs)),
          transparent: hasTransparency,
          transparentIndex,
          dispose: 2,
          repeat: 0,
          first: frameCount === 0,
        })
      } else {
        const palette = quantize(rgba, 256, { format: 'rgb565' })
        const index = applyPalette(rgba, palette, 'rgb565')
        gif.writeFrame(index, width, height, {
          palette,
          delay: Math.max(20, Math.round(durationMs)),
          dispose: 1,
          repeat: 0,
          first: frameCount === 0,
        })
      }

      frameCount++
      // Yield to event loop periodically so UI progress remains responsive
      if (frameCount % 4 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0))
      }
    },

    async finish(): Promise<{ blob: Blob; filenameExtension: VideoFormat }> {
      gif.finish()
      const view = typeof gif.bytesView === 'function' ? gif.bytesView() : gif.bytes()
      const blob = new Blob([view as Uint8Array<ArrayBuffer>], { type: 'image/gif' })
      scratchOpaque = null
      scratchIndex = null
      scratch.width = 0
      scratch.height = 0
      return {
        blob,
        filenameExtension: 'gif',
      }
    },

    abort(): void {
      aborted = true
      scratchOpaque = null
      scratchIndex = null
      scratch.width = 0
      scratch.height = 0
    },
  }
}

/** Offline deterministic H.264 MP4 encoder via WebCodecs + mp4-muxer (5-10x faster than real-time) */
export async function createWebCodecsMp4Encoder(
  width: number,
  height: number
): Promise<StreamingEncoder | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null
  }

  // H.264 requires even dimensions
  const w = Math.max(2, Math.round(width / 2) * 2)
  const h = Math.max(2, Math.round(height / 2) * 2)

  const codecs = [
    'avc1.640034',
    'avc1.640033',
    'avc1.640032',
    'avc1.640028',
    'avc1.4d002a',
    'avc1.42001f',
  ]
  let selectedCodec = ''
  const pixelCount = w * h
  const bitrate = Math.min(18_000_000, Math.max(2_500_000, Math.round(pixelCount * 4)))

  for (const codec of codecs) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: w,
        height: h,
        bitrate,
        framerate: 30,
        latencyMode: 'realtime',
        avc: { format: 'avc' },
      })
      if (support.supported) {
        selectedCodec = codec
        break
      }
    } catch {
      // Try next profile
    }
  }

  if (!selectedCodec) return null

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width: w, height: h },
    fastStart: 'in-memory',
  })

  let aborted = false
  let encodeError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (aborted) return
      try {
        muxer.addVideoChunk(chunk, meta)
      } catch (err) {
        encodeError = err instanceof Error ? err : new Error(String(err))
      }
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err))
    },
  })

  try {
    encoder.configure({
      codec: selectedCodec,
      width: w,
      height: h,
      bitrate,
      framerate: 30,
      latencyMode: 'realtime',
      avc: { format: 'avc' },
    })
  } catch {
    try { encoder.close() } catch { /* ignore */ }
    return null
  }

  const scratch = document.createElement('canvas')
  scratch.width = w
  scratch.height = h
  const ctx = scratch.getContext('2d')
  if (!ctx) {
    encoder.close()
    return null
  }

  let timestampUs = 0
  let frameIndex = 0

  return {
    async addFrame(frameCanvas: HTMLCanvasElement, durationMs: number): Promise<void> {
      if (aborted) return
      if (encodeError) throw encodeError

      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(frameCanvas, 0, 0, w, h)

      const durationUs = Math.max(10_000, Math.round(durationMs * 1000))
      const frame = new VideoFrame(scratch, { timestamp: timestampUs, duration: durationUs })
      try {
        encoder.encode(frame, { keyFrame: frameIndex % 5 === 0 })
      } finally {
        frame.close()
      }

      timestampUs += durationUs
      frameIndex++

      while (encoder.encodeQueueSize > 8 && !aborted) {
        if (encodeError) throw encodeError
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    },

    async finish(): Promise<{ blob: Blob; filenameExtension: VideoFormat }> {
      if (encodeError) throw encodeError
      await encoder.flush()
      if (encodeError) throw encodeError
      encoder.close()
      muxer.finalize()
      scratch.width = 0
      scratch.height = 0
      return {
        blob: new Blob([target.buffer], { type: 'video/mp4' }),
        filenameExtension: 'mp4',
      }
    },

    abort(): void {
      aborted = true
      try {
        if (encoder.state !== 'closed') encoder.close()
      } catch { /* ignore */ }
      scratch.width = 0
      scratch.height = 0
    },
  }
}

/** Single-canvas O(1) memory MediaRecorder streaming encoder (used for WebM alpha and fallback MP4) */
export function createMediaRecorderEncoder(
  width: number,
  height: number,
  fps: number,
  transparent: boolean,
  selectMime: (transparent: boolean) => { mimeType: string; filenameExtension: 'mp4' | 'webm' }
): StreamingEncoder {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(2, Math.round(width / 2) * 2)
  canvas.height = Math.max(2, Math.round(height / 2) * 2)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create 2D Canvas Context')

  const { mimeType, filenameExtension } = selectMime(transparent)
  const pixelCount = canvas.width * canvas.height
  const videoBitsPerSecond = Math.min(18_000_000, Math.max(2_500_000, Math.round(pixelCount * 4)))
  const probeStream = canvas.captureStream(0)
  const probeTrack = probeStream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined
  const supportsManualFrame = typeof probeTrack?.requestFrame === 'function'
  const stream = supportsManualFrame ? probeStream : canvas.captureStream(fps)
  if (!supportsManualFrame) {
    probeStream.getTracks().forEach(t => t.stop())
  }
  const videoTrack = supportsManualFrame ? probeTrack : undefined

  const recordedChunks: Blob[] = []
  const recorderOptions: MediaRecorderOptions = mimeType
    ? { mimeType, videoBitsPerSecond }
    : { videoBitsPerSecond }
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream, recorderOptions)
  } catch (err) {
    stream.getTracks().forEach(t => t.stop())
    canvas.width = 0
    canvas.height = 0
    throw err
  }

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) recordedChunks.push(event.data)
  }

  let recorderError: Error | null = null
  let stopped = false
  const recordPromise = new Promise<{ blob: Blob; filenameExtension: VideoFormat }>((resolve, reject) => {
    recorder.onstop = () => {
      stopped = true
      const isMp4 = filenameExtension === 'mp4'
      const blob = new Blob(recordedChunks, {
        type: recordedChunks[0]?.type || (isMp4 ? 'video/mp4' : 'video/webm'),
      })
      resolve({ blob, filenameExtension })
    }
    recorder.onerror = (e) => {
      const err = (e as unknown as { error?: Error }).error
      recorderError = err instanceof Error ? err : new Error('MediaRecorder encoding failed')
      reject(recorderError)
    }
  })
  recordPromise.catch(() => { /* Prevent unhandled rejection during async frame wait */ })

  let started = false
  let aborted = false
  let activeSleepTimer: ReturnType<typeof setTimeout> | null = null
  let activeSleepResolve: (() => void) | null = null

  const sleepCancellable = (ms: number) =>
    new Promise<void>((resolve) => {
      if (aborted) {
        resolve()
        return
      }
      activeSleepResolve = resolve
      activeSleepTimer = setTimeout(() => {
        activeSleepTimer = null
        activeSleepResolve = null
        resolve()
      }, ms)
    })

  return {
    async addFrame(frameCanvas: HTMLCanvasElement, durationMs: number): Promise<void> {
      if (aborted) return
      if (recorderError) throw recorderError

      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(frameCanvas, 0, 0, canvas.width, canvas.height)

      if (!started) {
        recorder.start()
        started = true
      } else if (recorder.state === 'paused') {
        try {
          recorder.resume()
        } catch { /* ignore resume unsupported */ }
      }

      videoTrack?.requestFrame?.()
      await sleepCancellable(Math.max(50, durationMs))
      if (aborted) return
      if (recorderError) throw recorderError

      // Pause after frame hold so next domToCanvas() capture does not bloat frame duration
      if (recorder.state === 'recording') {
        try {
          recorder.pause()
        } catch { /* ignore pause unsupported */ }
      }
    },

    async finish(): Promise<{ blob: Blob; filenameExtension: VideoFormat }> {
      try {
        if (recorderError) throw recorderError
        if (!started || stopped || recorder.state === 'inactive') {
          if (stopped) return await recordPromise
          const isMp4 = filenameExtension === 'mp4'
          return {
            blob: new Blob(recordedChunks, { type: isMp4 ? 'video/mp4' : 'video/webm' }),
            filenameExtension,
          }
        }
        if (recorder.state === 'paused') {
          try {
            recorder.resume()
          } catch { /* ignore */ }
        }
        await sleepCancellable(100)
        if (!stopped && (recorder.state as string) !== 'inactive') {
          recorder.stop()
        }
        return await recordPromise
      } finally {
        stream.getTracks().forEach(t => t.stop())
        canvas.width = 0
        canvas.height = 0
      }
    },

    abort(): void {
      aborted = true
      if (activeSleepTimer) {
        clearTimeout(activeSleepTimer)
        activeSleepTimer = null
      }
      if (activeSleepResolve) {
        const res = activeSleepResolve
        activeSleepResolve = null
        res()
      }
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch { /* ignore */ }
      stream.getTracks().forEach(t => t.stop())
      canvas.width = 0
      canvas.height = 0
    },
  }
}
