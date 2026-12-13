import { buildLegendBands, COLOR_PALETTES } from '../map/mapController'
import { getPointCategoryEntries, hasNumericPointValues } from '../map/pointLayer'
import type { PointShape } from '../map/pointShapes'
import type { AppState, ColorPalette, IngestionMode } from '../store/useAppStore'
import type { DataKeys, PeriodBucket } from '../types'

export interface LegendBandItem {
  color: string
  label: string
  shape?: PointShape
}

export interface ComputeLegendBandsParams {
  globalBreaks: number[]
  breaksStart: number
  palette: ColorPalette | string
  customColors: string[]
  geoMode: 'admin' | 'coordinate'
  colorMode: 'value' | 'custom'
  pointStyle: AppState['pointStyle']
  pointCategoryVisual: 'color' | 'shape' | 'both'
  pointCategoryStyles: Record<string, { color?: string; shape?: PointShape }>
  rawRows: Record<string, unknown>[]
  dataKeys: DataKeys
  periods: PeriodBucket[]
  ingestionMode: IngestionMode
}

/** Shared legend band computation used by CanvasBoard, LegendInspector, and ExportOverlays */
export function computeActiveLegendBands(params: ComputeLegendBandsParams): LegendBandItem[] {
  const {
    globalBreaks,
    breaksStart,
    palette,
    customColors,
    geoMode,
    colorMode,
    pointStyle,
    pointCategoryVisual,
    pointCategoryStyles,
    rawRows,
    dataKeys,
    periods,
    ingestionMode,
  } = params

  const colors = (palette === 'Custom' && customColors && customColors.length > 0)
    ? customColors
    : (COLOR_PALETTES[palette] ?? COLOR_PALETTES.YlOrRd)

  const numericList: LegendBandItem[] = buildLegendBands(globalBreaks, breaksStart, colors)

  if (geoMode === 'coordinate') {
    const catEntries = dataKeys.color
      ? getPointCategoryEntries(rawRows, dataKeys, pointCategoryStyles)
      : []
    const hasNumericVal = hasNumericPointValues({ rawRows, dataKeys, periods, ingestionMode })

    if (catEntries.length > 0) {
      const catBands: LegendBandItem[] = catEntries.map(e => ({
        color: pointCategoryVisual === 'shape' ? (hasNumericVal ? '#94a3b8' : '#3b82f6') : e.color,
        label: e.label,
        shape: pointCategoryVisual === 'color' ? 'circle' : e.shape,
      }))
      if (pointCategoryVisual === 'shape' && hasNumericVal && pointStyle !== 'heatmap') {
        return [...catBands, ...numericList]
      }
      return catBands
    }

    if (!hasNumericVal || pointStyle === 'heatmap' || (dataKeys.color && colorMode === 'custom')) {
      return []
    }
    return numericList
  }

  return numericList
}
