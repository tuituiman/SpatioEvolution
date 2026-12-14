/**
 * statsEngine.ts — ระบบคำนวณสถิติมาตรฐาน
 * ใช้สำหรับหาค่าทางสถิติจากชุดตัวเลข (Min, Max, Mean, Median, Quantiles)
 */

import type { StatsRecord } from '../types'

/**
 * คำนวณค่าสถิติจากชุดตัวเลข
 */
export function calculateArrayStats(values: number[]): Omit<StatsRecord, 'maxAreas' | 'totalCount'> {
  const finite = values.filter(v => Number.isFinite(v))
  if (finite.length === 0) {
    return { min: 0, max: 0, mean: 0, median: 0, p25: 0, p75: 0 }
  }

  // เรียงลำดับเพื่อหา Median / Quantiles (finite is already a new array from filter)
  const sorted = finite.sort((a, b) => a - b)
  const sum = sorted.reduce((a, b) => a + b, 0)
  const mean = sum / sorted.length

  const getQuantile = (q: number) => {
    const pos = (sorted.length - 1) * q
    const base = Math.floor(pos)
    const rest = pos - base
    if (sorted[base + 1] !== undefined) {
      return sorted[base] + rest * (sorted[base + 1] - sorted[base])
    } else {
      return sorted[base]
    }
  }

  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean,
    median: getQuantile(0.5),
    p25: getQuantile(0.25),
    p75: getQuantile(0.75),
  }
}

/**
 * คำนวณชุดจุดตัดสี (Breaks) จากข้อมูลทั้งก้อน
 * ใช้ Percentile เพื่อให้การกระจายของสีสม่ำเสมอ
 */
export function calculateGlobalBreaks(allValues: number[]): number[] {
  if (allValues.length === 0) return [1, 5, 10, 50, 100]

  // กรองค่า > 0 ที่เป็น finite และเรียงลำดับเพื่อหา Percentile
  const sorted = allValues.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
  if (sorted.length === 0) return [1, 5, 10, 50, 100]

  const len = sorted.length
  const breaks = [
    sorted[Math.floor(len * 0.2)] || 1,
    sorted[Math.floor(len * 0.4)] || 5,
    sorted[Math.floor(len * 0.6)] || 10,
    sorted[Math.floor(len * 0.8)] || 50,
    sorted[len - 1] || 100
  ]

  // ป้องกันค่าซ้ำ (เช่น ข้อมูล 0 เยอะมากจน P20-P40 เป็นค่าเดียวกัน)
  const unique = [...new Set(breaks)].sort((a, b) => a - b)
  while (unique.length < 5) {
    const last = unique[unique.length - 1] || 0
    const step = last > 0 && last < 1
      ? Math.max(0.01, Number((last * 0.25).toFixed(4)))
      : 10
    unique.push(Number((last + step).toFixed(4)))
  }
  return unique
}


