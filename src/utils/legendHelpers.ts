import { buildLegendBands, COLOR_PALETTES } from '../map/mapController'
import { getActiveCoordinatesSlice, getCoordinateKdeSurface, getPointCategoryEntries, hasNumericPointValues } from '../map/pointLayer'
import { formatKdeDensity, type KdeBandwidthMode, type KdeKernel, type KdeScaleMode } from '../map/kdeEngine'
import type { PointShape } from '../map/pointShapes'
import type { AppState, ColorPalette, IngestionMode } from '../store/useAppStore'
import type { DataKeys, PeriodBucket, Scope } from '../types'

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
  pointColorStrategy?: 'value' | 'single'
  kdeKernel?: KdeKernel
  kdeBandwidthMode?: KdeBandwidthMode
  kdeBandwidthKm?: number
  kdeScaleMode?: KdeScaleMode
  kdeWeighted?: boolean
  scope?: Scope
  scaleScope?: Scope
  adminLevel?: AppState['adminLevel']
  language?: 'th' | 'en'
  pointColor?: string
  gridMaxDim?: number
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
    pointColorStrategy = 'value',
    kdeKernel = 'quartic',
    kdeBandwidthMode = 'auto',
    kdeBandwidthKm = 5,
    kdeScaleMode = 'global',
    kdeWeighted = true,
    scope,
    scaleScope,
    adminLevel,
    language = 'th',
    pointColor = '#3b82f6',
    gridMaxDim = 160,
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

    if (pointStyle === 'heatmap') {
      const sliceData = getActiveCoordinatesSlice(undefined, scope)
      const kdeOut = getCoordinateKdeSurface(sliceData, {
        scope,
        scaleScope: scaleScope ?? scope,
        adminLevel,
        hasNumericVal,
        palette,
        customColors,
        kdeKernel,
        kdeBandwidthMode,
        kdeBandwidthKm,
        kdeScaleMode,
        kdeWeighted,
        kdeClipToScope: false,
        kdeOpacity: 0.75,
        gridMaxDim,
        skipRender: true,
      })
      if (kdeOut.scaleMax <= 0) return []
      const isTh = language === 'th'
      const unit = kdeOut.weighted
        ? (isTh ? 'ราย/ตร.กม.' : 'cases/km²')
        : (isTh ? 'จุด/ตร.กม.' : 'pts/km²')
      const steps = Math.max(3, Math.min(5, colors.length))
      return Array.from({ length: steps }, (_, i) => {
        const lo = (kdeOut.scaleMax * i) / steps
        const hi = (kdeOut.scaleMax * (i + 1)) / steps
        const cIdx = Math.min(colors.length - 1, Math.round((i / Math.max(1, steps - 1)) * (colors.length - 1)))
        return {
          color: colors[cIdx],
          label: i === 0
            ? `0–${formatKdeDensity(hi)} ${unit}`
            : i === steps - 1
              ? `${formatKdeDensity(lo)}–${formatKdeDensity(hi)} ${unit}`
              : `${formatKdeDensity(lo)}–${formatKdeDensity(hi)}`,
        }
      })
    }

    if (catEntries.length > 0) {
      const catBands: LegendBandItem[] = catEntries.map(e => ({
        color: pointCategoryVisual === 'shape'
          ? (hasNumericVal && pointColorStrategy === 'value' ? '#94a3b8' : (pointColor || '#3b82f6'))
          : e.color,
        label: e.label,
        shape: pointCategoryVisual === 'color' ? 'circle' : e.shape,
      }))
      if (pointCategoryVisual === 'shape' && hasNumericVal && pointColorStrategy === 'value') {
        return [...catBands, ...numericList]
      }
      return catBands
    }

    if (!hasNumericVal || pointColorStrategy === 'single' || (dataKeys.color && colorMode === 'custom')) {
      return []
    }
    return numericList
  }

  return numericList
}
