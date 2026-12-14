export interface CollisionLabelInput {
  id: string
  cx: number
  cy: number
  width: number
  height: number
  manualDx: number
  manualDy: number
  isUpper: boolean
  val: number
}

export interface CollisionLabelResult {
  dx: number
  dy: number
  autoShifted: boolean
  showAutoLeader: boolean
}

interface PlacedBox {
  left: number
  right: number
  top: number
  bottom: number
}

const THAI_COMBINING_RE = /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g

/** Estimate bounding box dimensions (px) for mixed Thai/Latin label badges */
export function estimateLabelBox(text: string, fontSize: number): { width: number; height: number } {
  const baseChars = text.replace(THAI_COMBINING_RE, '')
  const width = Math.max(24, baseChars.length * fontSize * 0.62 + 16)
  const height = Math.max(14, fontSize * 1.35 + 10)
  return { width, height }
}

function makeBox(cx: number, cy: number, width: number, height: number): PlacedBox {
  const hw = width / 2
  const hh = height / 2
  return {
    left: cx - hw,
    right: cx + hw,
    top: cy - hh,
    bottom: cy + hh,
  }
}

function computeOverlapArea(a: PlacedBox, b: PlacedBox, pad: number): number {
  const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left) + pad)
  const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + pad)
  return ix * iy
}

function computeOutOfBounds(box: PlacedBox, width: number, height: number, margin: number): number {
  if (width <= 0 || height <= 0) return 0
  let penalty = 0
  if (box.left < margin) penalty += (margin - box.left) * Math.max(1, box.bottom - box.top)
  if (box.right > width - margin) penalty += (box.right - (width - margin)) * Math.max(1, box.bottom - box.top)
  if (box.top < margin) penalty += (margin - box.top) * Math.max(1, box.right - box.left)
  if (box.bottom > height - margin) penalty += (box.bottom - (height - margin)) * Math.max(1, box.right - box.left)
  return penalty
}

const RADIAL_RINGS = [16, 28, 42, 58, 76]

const DEEPEST_DIRS: ReadonlyArray<[number, number]> = [
  [0, -1],
  [0, 1],
  [1, 0],
  [-1, 0],
  [0.707, -0.707],
  [-0.707, -0.707],
  [0.707, 0.707],
  [-0.707, 0.707],
]

const UPPER_DIRS: ReadonlyArray<[number, number]> = [
  [0, -1],
  [0, 1],
  [-0.707, -0.707],
  [0.707, -0.707],
  [-0.707, 0.707],
  [0.707, 0.707],
  [1, 0],
  [-1, 0],
]

/**
 * Resolve bounding-box overlaps among map labels deterministically.
 * Priority:
 *  1. Manually positioned labels (`manualDx !== 0 || manualDy !== 0`) stay locked
 *  2. Deepest-level labels sorted descending by `val` keep centroid affinity
 *  3. Upper-level labels (e.g. province titles) shift silently to clear space
 */
export function resolveLabelCollisions(
  items: CollisionLabelInput[],
  opts: {
    enabled: boolean
    containerWidth: number
    containerHeight: number
    scale?: number
  }
): globalThis.Map<string, CollisionLabelResult> {
  const results = new globalThis.Map<string, CollisionLabelResult>()
  const scale = opts.scale ?? 1

  if (!opts.enabled || items.length === 0) {
    items.forEach(it => {
      results.set(it.id, {
        dx: it.manualDx,
        dy: it.manualDy,
        autoShifted: false,
        showAutoLeader: false,
      })
    })
    return results
  }

  const placedBoxes: PlacedBox[] = []
  const cellSize = Math.max(64, Math.round(96 * scale))
  const grid = new globalThis.Map<string, number[]>()
  const visitStamp: number[] = []
  let currentStamp = 0

  const addPlacedBox = (box: PlacedBox, padPx: number) => {
    const idx = placedBoxes.length
    placedBoxes.push(box)
    visitStamp.push(0)
    const minCx = Math.floor((box.left - padPx) / cellSize)
    const maxCx = Math.floor((box.right + padPx) / cellSize)
    const minCy = Math.floor((box.top - padPx) / cellSize)
    const maxCy = Math.floor((box.bottom + padPx) / cellSize)
    for (let gx = minCx; gx <= maxCx; gx++) {
      for (let gy = minCy; gy <= maxCy; gy++) {
        const key = `${gx},${gy}`
        let bucket = grid.get(key)
        if (!bucket) {
          bucket = []
          grid.set(key, bucket)
        }
        bucket.push(idx)
      }
    }
  }

  const computeGridOverlap = (cand: PlacedBox, padPx: number, scoreCap: number, fixedOobAndDist: number): number => {
    currentStamp++
    const stamp = currentStamp
    const minCx = Math.floor((cand.left - padPx) / cellSize)
    const maxCx = Math.floor((cand.right + padPx) / cellSize)
    const minCy = Math.floor((cand.top - padPx) / cellSize)
    const maxCy = Math.floor((cand.bottom + padPx) / cellSize)
    let overlap = 0
    for (let gx = minCx; gx <= maxCx; gx++) {
      for (let gy = minCy; gy <= maxCy; gy++) {
        const bucket = grid.get(`${gx},${gy}`)
        if (!bucket) continue
        for (let b = 0; b < bucket.length; b++) {
          const idx = bucket[b]
          if (visitStamp[idx] === stamp) continue
          visitStamp[idx] = stamp
          overlap += computeOverlapArea(cand, placedBoxes[idx], padPx)
          if (scoreCap < Infinity && overlap * 100 + fixedOobAndDist >= scoreCap) {
            return overlap
          }
        }
      }
    }
    return overlap
  }

  const manualItems: CollisionLabelInput[] = []
  const deepestItems: CollisionLabelInput[] = []
  const upperItems: CollisionLabelInput[] = []

  items.forEach(it => {
    if (it.manualDx !== 0 || it.manualDy !== 0) {
      manualItems.push(it)
    } else if (it.isUpper) {
      upperItems.push(it)
    } else {
      deepestItems.push(it)
    }
  })

  const pad = 3 * scale
  const margin = 6 * scale
  const leaderThreshold = 18 * scale

  // 1. Place manually adjusted labels first (locked at user coordinates)
  manualItems.forEach(it => {
    addPlacedBox(makeBox(it.cx + it.manualDx, it.cy + it.manualDy, it.width, it.height), pad)
    results.set(it.id, {
      dx: it.manualDx,
      dy: it.manualDy,
      autoShifted: false,
      showAutoLeader: false,
    })
  })

  const byValDesc = (a: CollisionLabelInput, b: CollisionLabelInput) =>
    b.val !== a.val ? b.val - a.val : a.id.localeCompare(b.id)

  deepestItems.sort(byValDesc)
  upperItems.sort(byValDesc)

  const placeItem = (it: CollisionLabelInput) => {
    const dirs = it.isUpper ? UPPER_DIRS : DEEPEST_DIRS

    // Check origin (0, 0) first
    const originBox = makeBox(it.cx, it.cy, it.width, it.height)
    const originOob = computeOutOfBounds(originBox, opts.containerWidth, opts.containerHeight, margin)
    const originOverlap = computeGridOverlap(originBox, pad, Infinity, 0)

    if (originOverlap === 0 && originOob === 0) {
      addPlacedBox(originBox, pad)
      results.set(it.id, {
        dx: 0,
        dy: 0,
        autoShifted: false,
        showAutoLeader: false,
      })
      return
    }

    let bestDx = 0
    let bestDy = 0
    let bestBox = originBox
    let bestScore = originOverlap * 100 + originOob * 1000
    let foundClean = false

    for (const ring of RADIAL_RINGS) {
      const r = ring * scale
      for (const [ux, uy] of dirs) {
        const dx = Math.round(ux * r)
        const dy = Math.round(uy * r)
        const candBox = makeBox(it.cx + dx, it.cy + dy, it.width, it.height)
        const oob = computeOutOfBounds(candBox, opts.containerWidth, opts.containerHeight, margin)
        const dist = Math.hypot(dx, dy)
        const fixedTerm = oob * 1000 + dist
        if (fixedTerm >= bestScore) continue

        const overlap = computeGridOverlap(candBox, pad, bestScore, fixedTerm)

        if (overlap === 0 && oob === 0) {
          bestDx = dx
          bestDy = dy
          bestBox = candBox
          foundClean = true
          break
        }

        const score = overlap * 100 + fixedTerm
        if (score < bestScore) {
          bestScore = score
          bestDx = dx
          bestDy = dy
          bestBox = candBox
        }
      }
      if (foundClean) break
    }

    addPlacedBox(bestBox, pad)
    const distMoved = Math.hypot(bestDx, bestDy)
    results.set(it.id, {
      dx: bestDx,
      dy: bestDy,
      autoShifted: distMoved > 0,
      showAutoLeader: !it.isUpper && distMoved > leaderThreshold,
    })
  }

  // 2. Place deepest labels (highest values stay anchored to centroids)
  deepestItems.forEach(placeItem)
  // 3. Place upper labels last so province headers avoid overlapping district peaks
  upperItems.forEach(placeItem)

  return results
}
