import type { Scope, ScopeItem } from '../types'
import { locationResolver } from '../data/locationResolver'
import { cleanName, expandMueang } from '../data/thaiNormalizer'

export const AREA_COMPARE_PALETTE = [
  '#3b82f6', // Blue
  '#ef4444', // Red
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#8b5cf6', // Violet
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#84cc16', // Lime
  '#f97316', // Orange
  '#6366f1', // Indigo
]

export function makeScopeItemId(item: Pick<ScopeItem, 'region' | 'province' | 'district' | 'subdistrict'>): string {
  const r = item.region || 'all'
  const rawP = item.province || 'all'
  const rawD = item.district || 'all'
  const rawT = item.subdistrict || 'all'
  const p = rawP !== 'all' ? (cleanName(rawP) || rawP) : 'all'
  const d = rawD !== 'all' ? (expandMueang(cleanName(rawD), p !== 'all' ? p : '') || cleanName(rawD) || rawD) : 'all'
  const t = rawT !== 'all' ? (cleanName(rawT) || rawT) : 'all'
  if (p !== 'all') {
    if (d !== 'all' && t !== 'all') return `sub:${p}|${d}|${t}`
    if (d !== 'all') return `dist:${p}|${d}`
    return `prov:${p}`
  }
  if (r !== 'all') return `region:${r}`
  return 'all'
}

export function getActiveScopeItems(scope: Scope): ScopeItem[] {
  if (scope.areas && scope.areas.length > 0) {
    return scope.areas
  }
  const hasSingle =
    scope.region !== 'all' ||
    scope.province !== 'all' ||
    scope.district !== 'all' ||
    (!!scope.subdistrict && scope.subdistrict !== 'all')
  if (!hasSingle) return []
  return [{
    id: makeScopeItemId({
      region: scope.region,
      province: scope.province,
      district: scope.district,
      subdistrict: scope.subdistrict || 'all',
    }),
    region: scope.region,
    province: scope.province,
    district: scope.district,
    subdistrict: scope.subdistrict || 'all',
    color: AREA_COMPARE_PALETTE[0],
  }]
}

export function scopeItemToScope(item: Pick<ScopeItem, 'region' | 'province' | 'district' | 'subdistrict'>): Scope {
  return {
    region: item.region || 'all',
    province: item.province || 'all',
    district: item.district || 'all',
    subdistrict: item.subdistrict || 'all',
  }
}

export function formatScopeItemLabel(
  item: Pick<ScopeItem, 'region' | 'province' | 'district' | 'subdistrict'>,
  language: 'th' | 'en' = 'th'
): string {
  const isEn = language === 'en'
  const p = item.province || 'all'
  const d = item.district || 'all'
  const t = item.subdistrict || 'all'
  const r = item.region || 'all'

  if (p === 'all' && r === 'all') {
    return isEn ? 'Thailand (All)' : 'ทั่วประเทศ'
  }
  if (p === 'all' && r !== 'all') {
    return isEn ? `Region ${r}` : `เขตสุขภาพที่ ${r}`
  }

  const resolved = locationResolver.isReady()
    ? locationResolver.resolve(p, d !== 'all' ? d : '', t !== 'all' ? t : '')
    : null

  if (isEn) {
    const pEn = resolved?.pNameEn || p
    if (d !== 'all' && t !== 'all') return `${resolved?.tNameEn || t}, ${resolved?.aNameEn || d}, ${pEn}`
    if (d !== 'all') return `${resolved?.aNameEn || d}, ${pEn}`
    return pEn
  }

  const cleanP = (resolved?.pName || p).replace(/^(จังหวัด|จ\.)/, '').trim()
  if (d !== 'all' && t !== 'all') {
    const cleanA = (resolved?.aName || d).replace(/^(อำเภอ|อ\.|เขต)/, '').trim()
    const cleanT = (resolved?.tName || t).replace(/^(ตำบล|ต\.|แขวง)/, '').trim()
    return `ต.${cleanT}, อ.${cleanA}, จ.${cleanP}`
  }
  if (d !== 'all') {
    const cleanA = (resolved?.aName || d).replace(/^(อำเภอ|อ\.|เขต)/, '').trim()
    return `อ.${cleanA}, จ.${cleanP}`
  }
  return `จ.${cleanP}`
}

export function getNextScopeColor(existing: ScopeItem[]): string {
  const used = new Set(existing.map(a => a.color))
  const unused = AREA_COMPARE_PALETTE.find(c => !used.has(c))
  return unused || AREA_COMPARE_PALETTE[existing.length % AREA_COMPARE_PALETTE.length]
}
