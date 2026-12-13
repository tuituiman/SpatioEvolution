/**
 * mapExporter.test.ts
 * Unit tests for video export frame limit guard
 */
import { describe, it, expect } from 'vitest'
import { MAX_VIDEO_FRAMES } from '../core/mapExporter'

describe('MAX_VIDEO_FRAMES constant', () => {
  it('is set to 500 for O(1) streaming encoding', () => {
    expect(MAX_VIDEO_FRAMES).toBe(500)
  })

  it('is a reasonable limit (between 120 and 1000)', () => {
    expect(MAX_VIDEO_FRAMES).toBeGreaterThanOrEqual(120)
    expect(MAX_VIDEO_FRAMES).toBeLessThanOrEqual(1000)
  })
})
