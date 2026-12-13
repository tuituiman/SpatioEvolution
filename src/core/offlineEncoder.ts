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

/** O(1) memory streaming GIF encoder with optional 1-bit transparency (Canva / PowerPoint / Slides ready) */
export function createGifEncoder(
  width: number,
  height: number,
  transparent: boolean
): StreamingEncoder {
  const gif = GIFEncoder()
  const { canvas: scratch, ctx } = createScratchCanvas(width, height)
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
        const palette = quantize(rgba, 256, {
          format: 'rgba4444',
          oneBitAlpha: true,
          clearAlpha: true,
          clearAlphaThreshold: 127,
          clearAlphaColor: 0,
        })
        const index = applyPalette(rgba, palette, 'rgba4444')
        const transparentIdx = palette.findIndex(c => c.length >= 4 && c[3] === 0)
        gif.writeFrame(index, width, height, {
          palette,
          delay: Math.max(20, Math.round(durationMs)),
          transparent: transparentIdx >= 0,
          transparentIndex: transparentIdx >= 0 ? transparentIdx : 0,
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
      const raw = gif.bytes()
      const bytes = new Uint8Array(raw.length)
      bytes.set(raw)
      scratch.width = 0
      scratch.height = 0
      return {
        blob: new Blob([bytes], { type: 'image/gif' }),
        filenameExtension: 'gif',
      }
    },

    abort(): void {
      aborted = true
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

  const codecs = ['avc1.640028', 'avc1.4d002a', 'avc1.42001f']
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

  let encodeError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err))
    },
  })

  encoder.configure({
    codec: selectedCodec,
    width: w,
    height: h,
    bitrate,
    framerate: 30,
  })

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
  let aborted = false

  return {
    async addFrame(frameCanvas: HTMLCanvasElement, durationMs: number): Promise<void> {
      if (aborted) return
      if (encodeError) throw encodeError

      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(frameCanvas, 0, 0, w, h)

      const durationUs = Math.max(10_000, Math.round(durationMs * 1000))
      const frame = new VideoFrame(scratch, { timestamp: timestampUs, duration: durationUs })
      try {
        encoder.encode(frame, { keyFrame: frameIndex % 30 === 0 })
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
  const stream = canvas.captureStream(fps)
  const recordedChunks: Blob[] = []
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) recordedChunks.push(event.data)
  }

  const recordPromise = new Promise<{ blob: Blob; filenameExtension: VideoFormat }>((resolve, reject) => {
    recorder.onstop = () => {
      const isMp4 = filenameExtension === 'mp4'
      const blob = new Blob(recordedChunks, {
        type: recordedChunks[0]?.type || (isMp4 ? 'video/mp4' : 'video/webm'),
      })
      resolve({ blob, filenameExtension })
    }
    recorder.onerror = (e) => reject((e as unknown as { error?: Error }).error || e)
  })

  let started = false
  let aborted = false

  return {
    async addFrame(frameCanvas: HTMLCanvasElement, durationMs: number): Promise<void> {
      if (aborted) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(frameCanvas, 0, 0, canvas.width, canvas.height)
      if (!started) {
        recorder.start()
        started = true
      }
      await new Promise(resolve => setTimeout(resolve, Math.max(50, durationMs)))
    },

    async finish(): Promise<{ blob: Blob; filenameExtension: VideoFormat }> {
      await new Promise(resolve => setTimeout(resolve, 100))
      if (recorder.state !== 'inactive') {
        recorder.stop()
      }
      const res = await recordPromise
      stream.getTracks().forEach(t => t.stop())
      canvas.width = 0
      canvas.height = 0
      return res
    },

    abort(): void {
      aborted = true
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch { /* ignore */ }
      stream.getTracks().forEach(t => t.stop())
      canvas.width = 0
      canvas.height = 0
    },
  }
}
