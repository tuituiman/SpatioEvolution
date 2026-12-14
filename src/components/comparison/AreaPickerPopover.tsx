import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Crosshair, Globe, Search, Check } from 'lucide-react'
import clsx from 'clsx'
import type { ScopeItem } from '../../types'
import {
  HEALTH_ZONES,
  getProvincesInZone,
  getDistrictsInProvince,
  getSubdistrictsInDistrict,
} from '../../data/healthZones'
import { ensureGeoLevelLoaded } from '../../map/mapController'
import { registry } from '../../data/registry'
import { locationResolver } from '../../data/locationResolver'
import { formatScopeItemLabel, makeScopeItemId } from '../../utils/scopeHelpers'

interface AreaPickerPopoverProps {
  value: ScopeItem
  language: 'th' | 'en'
  screenIndex: number
  onChange: (next: ScopeItem) => void
  onFit?: () => void
}

/** Cascading cross-level area selector popover for a single comparison screen */
export const AreaPickerPopover: React.FC<AreaPickerPopoverProps> = ({
  value,
  language,
  screenIndex,
  onChange,
  onFit,
}) => {
  const isTh = language === 'th'
  const [isOpen, setIsOpen] = useState(false)
  const [provQuery, setProvQuery] = useState('')
  const [geoTick, setGeoTick] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const portalRef = useRef<HTMLDivElement>(null)
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number; openUp: boolean; maxHeight: number }>({
    top: 0,
    left: 0,
    openUp: false,
    maxHeight: 360,
  })

  const updatePopoverPosition = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const panelWidth = 256
    const availBelow = Math.max(120, window.innerHeight - rect.bottom - 14)
    const availAbove = Math.max(120, rect.top - 14)
    const openUp = availBelow < 320 && availAbove > availBelow
    const maxHeight = Math.max(180, Math.min(420, openUp ? availAbove : availBelow))
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - panelWidth - 8))
    const top = openUp ? Math.max(8, rect.top - 6) : Math.min(window.innerHeight - 12, rect.bottom + 6)
    setPopoverPos(prev =>
      prev.top === top && prev.left === left && prev.openUp === openUp && prev.maxHeight === maxHeight
        ? prev
        : { top, left, openUp, maxHeight }
    )
  }, [])

  useLayoutEffect(() => {
    if (!isOpen) return
    updatePopoverPosition()
    const onScroll = (e: Event) => {
      if (portalRef.current && e.target instanceof Node && portalRef.current.contains(e.target)) return
      updatePopoverPosition()
    }
    window.addEventListener('resize', updatePopoverPosition)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', updatePopoverPosition)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [isOpen, updatePopoverPosition])

  // Close on click-outside or Escape
  useEffect(() => {
    if (!isOpen) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      const inContainer = containerRef.current?.contains(target)
      const inPortal = portalRef.current?.contains(target)
      if (!inContainer && !inPortal) {
        setIsOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen])

  // Lazy-load district/subdistrict GeoJSON when cascading selects are open
  useEffect(() => {
    if (!isOpen && value.district === 'all' && value.subdistrict === 'all') return
    let cancelled = false
    const tasks: Promise<void>[] = []
    if (value.province !== 'all' && registry.getFeatures('district').length === 0) {
      tasks.push(ensureGeoLevelLoaded('district'))
    }
    if (value.province !== 'all' && value.district !== 'all' && registry.getFeatures('subdistrict').length === 0) {
      tasks.push(ensureGeoLevelLoaded('subdistrict'))
    }
    if (tasks.length === 0) return
    Promise.all(tasks)
      .then(() => {
        if (!cancelled) setGeoTick(t => t + 1)
      })
      .catch(err => console.warn('AreaPickerPopover geo load failed:', err))
    return () => { cancelled = true }
  }, [isOpen, value.province, value.district, value.subdistrict])

  const allProvincesInRegion = useMemo(() => {
    if (value.region !== 'all') {
      return getProvincesInZone(Number(value.region)).slice().sort((a, b) => a.localeCompare(b, 'th'))
    }
    const set = new Set<string>()
    HEALTH_ZONES.forEach(z => z.provinces.forEach(p => set.add(p)))
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'))
  }, [value.region])

  const provDisplayMap = useMemo(() => {
    const map = new Map<string, string>()
    const ready = !isTh && locationResolver.isReady()
    allProvincesInRegion.forEach(p => {
      map.set(p, ready ? (locationResolver.resolve(p, '', '')?.pNameEn || p) : p)
    })
    return map
  }, [allProvincesInRegion, isTh])

  const filteredProvinces = useMemo(() => {
    const q = provQuery.trim().toLowerCase()
    if (!q) return allProvincesInRegion
    return allProvincesInRegion.filter(p =>
      p.toLowerCase().includes(q) || (provDisplayMap.get(p) || p).toLowerCase().includes(q)
    )
  }, [allProvincesInRegion, provQuery, provDisplayMap])

  const distOptions = useMemo(() => {
    if (value.province === 'all') return []
    const ready = !isTh && locationResolver.isReady()
    return getDistrictsInProvince(value.province).map(d => ({
      value: d,
      label: ready ? (locationResolver.resolve(value.province, d, '')?.aNameEn || d) : d,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.province, geoTick, isTh])

  const subOptions = useMemo(() => {
    if (value.province === 'all' || value.district === 'all') return []
    const ready = !isTh && locationResolver.isReady()
    return getSubdistrictsInDistrict(value.province, value.district).map(t => ({
      value: t,
      label: ready ? (locationResolver.resolve(value.province, value.district, t)?.tNameEn || t) : t,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.province, value.district, geoTick, isTh])

  const emitScope = (partial: Omit<ScopeItem, 'id' | 'color'>) => {
    onChange({
      ...partial,
      id: makeScopeItemId(partial),
      color: value.color,
    })
  }

  const label = formatScopeItemLabel(value, language)

  return (
    <div ref={containerRef} className="relative flex items-center gap-1">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(o => !o)}
        className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-spatio-surface/90 border border-spatio-border backdrop-blur-md shadow-lg text-[10px] font-bold text-spatio-text hover:border-indigo-500/60 transition-colors cursor-pointer max-w-[210px]"
        title={label}
      >
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/60 shadow-sm"
          style={{ backgroundColor: value.color }}
        />
        <span className="text-[9px] text-spatio-muted shrink-0">#{screenIndex + 1}</span>
        <span className="truncate">{label}</span>
        <ChevronDown size={11} className="text-spatio-muted shrink-0 no-export" />
      </button>

      {onFit && (
        <button
          type="button"
          onClick={onFit}
          className="no-export p-1.5 rounded-lg bg-spatio-surface/90 border border-spatio-border backdrop-blur-md shadow-lg text-spatio-muted hover:text-indigo-500 hover:border-indigo-500/50 transition-colors cursor-pointer"
          title={isTh ? 'จัดกรอบพื้นที่นี้' : 'Fit bounds to this area'}
        >
          <Crosshair size={12} />
        </button>
      )}

      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={portalRef}
          style={{
            position: 'fixed',
            top: popoverPos.top,
            left: popoverPos.left,
            maxHeight: popoverPos.maxHeight,
            transform: popoverPos.openUp ? 'translateY(-100%)' : undefined,
          }}
          className="no-export w-64 overflow-y-auto rounded-xl bg-spatio-surface border border-spatio-border shadow-2xl p-2.5 z-[4500] space-y-2 text-xs"
        >
          <div className="flex items-center justify-between border-b border-spatio-border pb-1.5">
            <span className="text-[10px] font-bold text-spatio-muted uppercase tracking-wider">
              {isTh ? `เลือกพื้นที่ จอที่ ${screenIndex + 1}` : `Area — Screen #${screenIndex + 1}`}
            </span>
            <button
              type="button"
              onClick={() => emitScope({ region: 'all', province: 'all', district: 'all', subdistrict: 'all' })}
              className={clsx(
                'flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors',
                value.region === 'all' && value.province === 'all'
                  ? 'bg-indigo-600 text-white'
                  : 'text-indigo-500 hover:bg-indigo-500/10'
              )}
            >
              <Globe size={10} />
              <span>{isTh ? 'ทั้งประเทศ' : 'All'}</span>
            </button>
          </div>

          {/* 1. Health Zone */}
          <div className="space-y-0.5">
            <label className="text-[10px] text-spatio-muted font-semibold">
              {isTh ? 'เขตสุขภาพ' : 'Health Region'}
            </label>
            <select
              value={value.region}
              onChange={(e) => emitScope({ region: e.target.value, province: 'all', district: 'all', subdistrict: 'all' })}
              className="w-full rounded-md px-2 py-1 bg-spatio-bg border border-spatio-border text-[11px] text-spatio-text focus:outline-none focus:border-indigo-500"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-black dark:text-white">{isTh ? 'ทุกเขตสุขภาพ' : 'All Regions'}</option>
              {HEALTH_ZONES.map(z => (
                <option key={z.id} value={String(z.id)} className="bg-white dark:bg-slate-900 text-black dark:text-white">
                  {isTh ? z.label : `Region ${z.id} (${z.hq})`}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Searchable Province List */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-spatio-muted font-semibold">
                {isTh ? 'จังหวัด (ค้นหาได้)' : 'Province (Searchable)'}
              </label>
              {value.province !== 'all' && (
                <button
                  type="button"
                  onClick={() => emitScope({ region: value.region, province: 'all', district: 'all', subdistrict: 'all' })}
                  className="text-[9.5px] text-indigo-500 hover:underline cursor-pointer"
                >
                  {isTh ? 'ล้างจังหวัด' : 'Clear'}
                </button>
              )}
            </div>
            <div className="relative">
              <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-spatio-muted pointer-events-none" />
              <input
                type="text"
                value={provQuery}
                onChange={(e) => setProvQuery(e.target.value)}
                placeholder={isTh ? 'พิมพ์ค้นหาจังหวัด...' : 'Search province...'}
                className="w-full pl-6 pr-2 py-1 rounded-md bg-spatio-bg border border-spatio-border text-[11px] text-spatio-text placeholder:text-spatio-muted/60 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div className="max-h-28 overflow-y-auto rounded-md border border-spatio-border bg-spatio-bg/60 divide-y divide-spatio-border/40">
              <button
                type="button"
                onClick={() => emitScope({ region: value.region, province: 'all', district: 'all', subdistrict: 'all' })}
                className={clsx(
                  'w-full text-left px-2 py-1 text-[11px] flex items-center justify-between cursor-pointer hover:bg-indigo-500/10',
                  value.province === 'all' && 'bg-indigo-500/15 font-bold text-indigo-600 dark:text-indigo-400'
                )}
              >
                <span>{isTh ? 'ทุกจังหวัดในเขต' : 'All Provinces in Region'}</span>
                {value.province === 'all' && <Check size={11} />}
              </button>
              {filteredProvinces.map(prov => (
                <button
                  key={prov}
                  type="button"
                  onClick={() => emitScope({ region: value.region, province: prov, district: 'all', subdistrict: 'all' })}
                  className={clsx(
                    'w-full text-left px-2 py-1 text-[11px] flex items-center justify-between cursor-pointer hover:bg-indigo-500/10',
                    value.province === prov && 'bg-indigo-500/15 font-bold text-indigo-600 dark:text-indigo-400'
                  )}
                >
                  <span className="truncate">{provDisplayMap.get(prov) || prov}</span>
                  {value.province === prov && <Check size={11} />}
                </button>
              ))}
              {filteredProvinces.length === 0 && (
                <div className="px-2 py-1.5 text-[10px] text-spatio-muted text-center">
                  {isTh ? 'ไม่พบจังหวัด' : 'No province found'}
                </div>
              )}
            </div>
          </div>

          {/* 3. District */}
          <div className="space-y-0.5">
            <label className="text-[10px] text-spatio-muted font-semibold">
              {isTh ? 'อำเภอ / เขต' : 'District'}
            </label>
            <select
              value={value.district}
              disabled={value.province === 'all'}
              onChange={(e) => emitScope({ region: value.region, province: value.province, district: e.target.value, subdistrict: 'all' })}
              className="w-full rounded-md px-2 py-1 bg-spatio-bg border border-spatio-border text-[11px] text-spatio-text disabled:opacity-40 focus:outline-none focus:border-indigo-500"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-black dark:text-white">{isTh ? 'ทุกอำเภอ' : 'All Districts'}</option>
              {distOptions.map(d => (
                <option key={d.value} value={d.value} className="bg-white dark:bg-slate-900 text-black dark:text-white">{d.label}</option>
              ))}
            </select>
          </div>

          {/* 4. Subdistrict */}
          <div className="space-y-0.5">
            <label className="text-[10px] text-spatio-muted font-semibold">
              {isTh ? 'ตำบล / แขวง' : 'Subdistrict'}
            </label>
            <select
              value={value.subdistrict}
              disabled={value.province === 'all' || value.district === 'all'}
              onChange={(e) => emitScope({ region: value.region, province: value.province, district: value.district, subdistrict: e.target.value })}
              className="w-full rounded-md px-2 py-1 bg-spatio-bg border border-spatio-border text-[11px] text-spatio-text disabled:opacity-40 focus:outline-none focus:border-indigo-500"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-black dark:text-white">{isTh ? 'ทุกตำบล' : 'All Subdistricts'}</option>
              {subOptions.map(t => (
                <option key={t.value} value={t.value} className="bg-white dark:bg-slate-900 text-black dark:text-white">{t.label}</option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="w-full py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] cursor-pointer transition-colors"
          >
            {isTh ? 'ตกลง' : 'Done'}
          </button>
        </div>,
        document.body
      )}
    </div>
  )
}
