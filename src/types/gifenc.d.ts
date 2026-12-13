declare module 'gifenc' {
  export type GifFormat = 'rgb565' | 'rgb444' | 'rgba4444'

  export interface QuantizeOptions {
    format?: GifFormat
    clearAlpha?: boolean
    clearAlphaThreshold?: number
    clearAlphaColor?: number
    oneBitAlpha?: boolean | number
  }

  export interface WriteFrameOptions {
    transparent?: boolean
    transparentIndex?: number
    delay?: number
    palette?: number[][] | null
    repeat?: number
    colorDepth?: number
    dispose?: number
    first?: boolean
  }

  export interface GifEncoderInstance {
    reset(): void
    finish(): void
    bytes(): Uint8Array
    bytesView(): Uint8Array
    writeHeader(): void
    writeFrame(index: Uint8Array, width: number, height: number, opts?: WriteFrameOptions): void
  }

  export function GIFEncoder(opts?: { initialCapacity?: number; auto?: boolean }): GifEncoderInstance
  export function quantize(
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    opts?: QuantizeOptions
  ): number[][]
  export function applyPalette(
    rgba: Uint8Array | Uint8ClampedArray,
    palette: number[][],
    format?: GifFormat
  ): Uint8Array
}
