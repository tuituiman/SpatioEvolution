export type LabelLevel = 'region' | 'province' | 'district' | 'subdistrict'

export const LABEL_LEVEL_ORDER: readonly LabelLevel[] = ['region', 'province', 'district', 'subdistrict']

/** Resolve active label levels from explicit multi-level selection or legacy single-level fallback */
export function getEffectiveLabelLevels(
  mapLabelLevels: LabelLevel[] | undefined,
  mapLabelNameLevel: 'default' | 'province' | 'district',
  adminLevel: 'province' | 'district' | 'subdistrict'
): LabelLevel[] {
  if (mapLabelLevels && mapLabelLevels.length > 0) {
    const valid = new Set(mapLabelLevels)
    return LABEL_LEVEL_ORDER.filter(lvl => valid.has(lvl))
  }
  if (mapLabelNameLevel === 'province') return ['province']
  if (mapLabelNameLevel === 'district') return [adminLevel === 'subdistrict' ? 'district' : adminLevel]
  return [adminLevel]
}
