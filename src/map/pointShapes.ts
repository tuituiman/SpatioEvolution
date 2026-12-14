import L from 'leaflet'

export type PointShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'star' | 'cross'

export const POINT_SHAPES: PointShape[] = ['circle', 'square', 'triangle', 'diamond', 'star', 'cross']

export const POINT_SHAPE_LABELS: Record<PointShape, { th: string; en: string; symbol: string }> = {
  circle:   { th: 'วงกลม',       en: 'Circle',   symbol: '●' },
  square:   { th: 'สี่เหลี่ยม',    en: 'Square',   symbol: '■' },
  triangle: { th: 'สามเหลี่ยม',   en: 'Triangle', symbol: '▲' },
  diamond:  { th: 'ข้าวหลามตัด', en: 'Diamond',  symbol: '◆' },
  star:     { th: 'ดาว',         en: 'Star',     symbol: '★' },
  cross:    { th: 'กากบาท',      en: 'Cross',    symbol: '✚' },
}

export function isExplicitCssColor(val: string): boolean {
  const s = val.trim()
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) || /^(rgb|hsl)a?\(/i.test(s)
}

const UNIT_STAR_VERTICES: ReadonlyArray<readonly [number, number]> = Array.from({ length: 10 }, (_, i) => {
  const angle = -Math.PI / 2 + (i * Math.PI) / 5
  const rad = i % 2 === 0 ? 1.2 : 0.52
  return [Math.cos(angle) * rad, Math.sin(angle) * rad] as const
})

const UNIT_CROSS_VERTICES: ReadonlyArray<readonly [number, number]> = (() => {
  const o = 1.05
  const a = 0.36
  return [
    [-a, -o], [a, -o], [a, -a], [o, -a],
    [o, a], [a, a], [a, o], [-a, o],
    [-a, a], [-o, a], [-o, -a], [-a, -a],
  ] as const
})()

function getStarVertices(cx: number, cy: number, r: number): Array<[number, number]> {
  return UNIT_STAR_VERTICES.map(([ux, uy]) => [cx + ux * r, cy + uy * r])
}

function getCrossVertices(cx: number, cy: number, r: number): Array<[number, number]> {
  return UNIT_CROSS_VERTICES.map(([ux, uy]) => [cx + ux * r, cy + uy * r])
}

export function drawShapeOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  shape: PointShape
): void {
  ctx.beginPath()
  switch (shape) {
    case 'square': {
      const s = r * 0.88
      ctx.rect(x - s, y - s, s * 2, s * 2)
      break
    }
    case 'triangle': {
      ctx.moveTo(x, y - r * 1.15)
      ctx.lineTo(x + r * 1.05, y + r * 0.85)
      ctx.lineTo(x - r * 1.05, y + r * 0.85)
      ctx.closePath()
      break
    }
    case 'diamond': {
      ctx.moveTo(x, y - r * 1.18)
      ctx.lineTo(x + r * 1.0, y)
      ctx.lineTo(x, y + r * 1.18)
      ctx.lineTo(x - r * 1.0, y)
      ctx.closePath()
      break
    }
    case 'star': {
      ctx.moveTo(x + UNIT_STAR_VERTICES[0][0] * r, y + UNIT_STAR_VERTICES[0][1] * r)
      for (let i = 1; i < UNIT_STAR_VERTICES.length; i++) {
        ctx.lineTo(x + UNIT_STAR_VERTICES[i][0] * r, y + UNIT_STAR_VERTICES[i][1] * r)
      }
      ctx.closePath()
      break
    }
    case 'cross': {
      ctx.moveTo(x + UNIT_CROSS_VERTICES[0][0] * r, y + UNIT_CROSS_VERTICES[0][1] * r)
      for (let i = 1; i < UNIT_CROSS_VERTICES.length; i++) {
        ctx.lineTo(x + UNIT_CROSS_VERTICES[i][0] * r, y + UNIT_CROSS_VERTICES[i][1] * r)
      }
      ctx.closePath()
      break
    }
    case 'circle':
    default: {
      ctx.arc(x, y, r, 0, Math.PI * 2, false)
      break
    }
  }
}

export function getShapeSvgPath(cx: number, cy: number, r: number, shape: PointShape): string {
  const fmt = (n: number) => Number(n.toFixed(2))
  switch (shape) {
    case 'square': {
      const s = r * 0.88
      return `M${fmt(cx - s)},${fmt(cy - s)} H${fmt(cx + s)} V${fmt(cy + s)} H${fmt(cx - s)} Z`
    }
    case 'triangle': {
      return `M${fmt(cx)},${fmt(cy - r * 1.15)} L${fmt(cx + r * 1.05)},${fmt(cy + r * 0.85)} L${fmt(cx - r * 1.05)},${fmt(cy + r * 0.85)} Z`
    }
    case 'diamond': {
      return `M${fmt(cx)},${fmt(cy - r * 1.18)} L${fmt(cx + r)},${fmt(cy)} L${fmt(cx)},${fmt(cy + r * 1.18)} L${fmt(cx - r)},${fmt(cy)} Z`
    }
    case 'star': {
      const pts = getStarVertices(cx, cy, r)
      return pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${fmt(px)},${fmt(py)}`).join(' ') + ' Z'
    }
    case 'cross': {
      const pts = getCrossVertices(cx, cy, r)
      return pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${fmt(px)},${fmt(py)}`).join(' ') + ' Z'
    }
    case 'circle':
    default: {
      const arc = `a${fmt(r)},${fmt(r)} 0 1,0 `
      return `M${fmt(cx - r)},${fmt(cy)} ${arc}${fmt(r * 2)},0 ${arc}${fmt(-r * 2)},0`
    }
  }
}

export interface ShapeMarkerOptions extends L.CircleMarkerOptions {
  shape?: PointShape
}

export class ShapeMarker extends L.CircleMarker {
  declare options: ShapeMarkerOptions

  constructor(latlng: L.LatLngExpression, options?: ShapeMarkerOptions) {
    super(latlng, options ?? {})
  }

  _updateBounds(): void {
    const self = this as any
    const shape: PointShape = self.options.shape || 'circle'
    if (shape === 'circle') {
      ;(L.CircleMarker.prototype as any)._updateBounds.call(this)
      return
    }
    const r = Math.max(Math.round(self._radius ?? self.options.radius ?? 5), 1)
    const pad = Math.ceil(r * 1.35) + (typeof self._clickTolerance === 'function' ? self._clickTolerance() : 0)
    const p = self._point
    if (!p) return
    self._pxBounds = new L.Bounds(
      L.point(p.x - pad, p.y - pad),
      L.point(p.x + pad, p.y + pad)
    )
  }

  _containsPoint(p: L.Point): boolean {
    const self = this as any
    const shape: PointShape = self.options.shape || 'circle'
    if (shape === 'circle') {
      return (L.CircleMarker.prototype as any)._containsPoint.call(this, p)
    }
    if (!self._point) return false
    const r = Math.max(Math.round(self._radius ?? self.options.radius ?? 5), 1)
    const pad = Math.ceil(r * 1.35) + (typeof self._clickTolerance === 'function' ? self._clickTolerance() : 0)
    return p.distanceTo(self._point) <= pad
  }

  _updatePath(): void {
    const self = this as any
    const shape: PointShape = self.options.shape || 'circle'
    if (shape === 'circle') {
      ;(L.CircleMarker.prototype as any)._updatePath.call(this)
      return
    }

    const renderer = self._renderer
    if (renderer && renderer._ctx) {
      if (!renderer._drawing || self._empty()) return
      const p = self._point
      const r = Math.max(Math.round(self._radius), 1)
      drawShapeOnCanvas(renderer._ctx, p.x, p.y, r, shape)
      renderer._fillStroke(renderer._ctx, self)
    } else if (renderer && typeof renderer._setPath === 'function') {
      const r = Math.max(Math.round(self._radius), 1)
      const d = self._empty() ? 'M0 0' : getShapeSvgPath(self._point.x, self._point.y, r, shape)
      renderer._setPath(self, d)
    } else {
      ;(L.CircleMarker.prototype as any)._updatePath.call(this)
    }
  }
}

export function createPointMarker(latlng: L.LatLngExpression, options: ShapeMarkerOptions): L.CircleMarker {
  return new ShapeMarker(latlng, options)
}
