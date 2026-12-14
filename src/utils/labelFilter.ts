import type { Scope } from '../types'
import { getActiveScopeItems, scopeItemToScope } from './scopeHelpers'
import { getScopeFilters, isInScope } from '../map/layerUtils'
import { getZoneByProvince, isPointInScope } from '../data/healthZones'

export interface FilterableLabelItem {
  id: string
  val: number
  pCode?: string
  aCode?: string
  tCode?: string
  latLng?: [number, number]
}

export interface LabelLimitFilterOptions {
  limit: 'all' | 'top-5' | 'top-10' | 'top-20' | 'threshold'
  threshold: number
  scope: Scope
  geoMode: 'admin' | 'coordinate'
  perArea: boolean
}

/**
 * Filter deepest-level map labels by Top-N or minimum value threshold.
 * When `perArea` is true and > 1 scope area is selected, computes Top-N separately
 * per area (values > 0 only) and deduplicates overlapping areas by item id.
 */
export function applyLabelLimitFilter<T extends FilterableLabelItem>(
  items: T[],
  opts: LabelLimitFilterOptions
): T[] {
  if (opts.limit === 'all') return items
  if (opts.limit === 'threshold') {
    return items.filter(it => it.val >= opts.threshold)
  }

  const topN = opts.limit === 'top-5' ? 5 : opts.limit === 'top-10' ? 10 : 20
  const areas = getActiveScopeItems(opts.scope)
  const positive = items.filter(it => it.val > 0)

  if (opts.perArea && areas.length > 1) {
    const seen = new Set<string>()
    const out: T[] = []

    for (const area of areas) {
      const areaScope = scopeItemToScope(area)
      let matches: T[]
      if (opts.geoMode === 'coordinate') {
        matches = positive.filter(it => it.latLng && isPointInScope(it.latLng[0], it.latLng[1], areaScope))
      } else {
        const filters = getScopeFilters(areaScope)
        const areaZoneId = area.region !== 'all'
          ? String(area.region)
          : area.province !== 'all'
            ? String(getZoneByProvince(area.province)?.id ?? '')
            : ''
        matches = positive.filter(it => {
          if (it.id.startsWith('region:')) {
            if (area.region === 'all' && area.province === 'all') return true
            return areaZoneId !== '' && it.id === `region:${areaZoneId}`
          }
          return isInScope(it.pCode || '', it.aCode || '', filters, it.tCode || '')
        })
      }
      matches.sort((a, b) => b.val - a.val)
      for (const picked of matches.slice(0, topN)) {
        if (!seen.has(picked.id)) {
          seen.add(picked.id)
          out.push(picked)
        }
      }
    }
    return out
  }

  return [...positive].sort((a, b) => b.val - a.val).slice(0, topN)
}
