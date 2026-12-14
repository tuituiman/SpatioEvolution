import type L from 'leaflet'
import { getMap } from './mapController'
import { useAppStore } from '../store/useAppStore'

const _extraExportMaps = new globalThis.Map<string, L.Map>()

/** Register an additional Leaflet instance mounted for an extra Export Studio map widget */
export function registerExportMap(widgetId: string, map: L.Map): void {
  _extraExportMaps.set(widgetId, map)
}

/** Unregister an additional Leaflet instance when its widget unmounts */
export function unregisterExportMap(widgetId: string): void {
  _extraExportMaps.delete(widgetId)
}

/**
 * Resolve the Leaflet map instance for any export map widget id.
 * Primary (first) map widget uses the shared singleton `getMap()`, while extra map widgets
 * use their own registered instance.
 */
export function getExportMap(widgetId?: string): L.Map | null {
  if (widgetId && _extraExportMaps.has(widgetId)) {
    return _extraExportMaps.get(widgetId) ?? null
  }
  const primaryId = useAppStore.getState().canvasWidgets.find(w => w.type === 'map')?.id
  if (!widgetId || widgetId === primaryId) {
    return getMap()
  }
  return null
}

/** Return all active Leaflet map instances inside Export Studio */
export function getAllExportMaps(): L.Map[] {
  const list: L.Map[] = []
  const main = getMap()
  if (main) list.push(main)
  _extraExportMaps.forEach(m => list.push(m))
  return list
}
