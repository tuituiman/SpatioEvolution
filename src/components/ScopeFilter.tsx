/**
 * ScopeFilter.tsx — กรองพื้นที่ + ซูม
 * เขตสุขภาพ 1-13 / จังหวัด / อำเภอ
 */
import { useState, useEffect, useMemo, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ChevronDown, MapPin, X, RotateCcw, Plus, Grid } from 'lucide-react'
import { useAppStore, type ScopeItem } from '../store/useAppStore'
import { useTranslation } from '../hooks/useTranslation'
import { locationResolver } from '../data/locationResolver'
import { getActiveScopeItems, formatScopeItemLabel, makeScopeItemId, scopeItemToScope } from '../utils/scopeHelpers'

import {
  HEALTH_ZONES,
  getDistrictsInProvince,
  getSubdistrictsInDistrict,
  computeProvinceBounds,
  computeDistrictBounds,
  computeSubdistrictBounds,
} from '../data/healthZones'
import { zoomToBounds, resetZoom, ensureGeoLevelLoaded, fitToScopeObject } from '../map/mapController'
import clsx from 'clsx'

// ──────────────────────────────────────────
// Sub-component: Select dropdown
// ──────────────────────────────────────────
interface SelectProps {
  label:    string
  value:    string
  options:  { value: string; label: string }[]
  onChange: (v: string) => void
  disabled?: boolean
}

function ScopeSelect({ label, value, options, onChange, disabled }: SelectProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] text-spatio-muted/70 uppercase tracking-wider px-1">{label}</span>
      <div className="relative">
        <select
          value={value}
          onChange={e => onChange(e.target.value)}
          disabled={disabled}
          className={clsx(
            'w-full appearance-none rounded-md px-2.5 py-1.5 pr-7',
            'bg-spatio-surface border border-spatio-border text-xs text-spatio-text',
            'focus:outline-none focus:border-indigo-500/70 focus:ring-1 focus:ring-indigo-500/30',
            'transition-colors cursor-pointer',
            disabled && 'opacity-40 cursor-not-allowed'
          )}
        >
          {options.map(o => (
            <option key={o.value} value={o.value} className="bg-white dark:bg-slate-900 text-black dark:text-white">
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown
          size={12}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-spatio-muted pointer-events-none"
        />
      </div>
    </div>
  )
}

interface SearchableSelectProps {
  label:    string
  value:    string
  options:  { value: string; label: string }[]
  onChange: (v: string) => void
  disabled?: boolean
}

function SearchableScopeSelect({ label, value, options, onChange, disabled }: SearchableSelectProps) {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current)
    }
  }, [])
  
  // Find current label
  const selectedOption = options.find(o => o.value === value)
  const displayValue = selectedOption ? selectedOption.label : ''

  // Sync display value when it changes
  useEffect(() => {
    if (!isOpen) {
      setSearchQuery(displayValue)
    }
  }, [value, displayValue, isOpen])

  // Filter options based on search query
  const filteredOptions = useMemo(() => {
    if (!searchQuery || searchQuery === displayValue) return options
    const q = searchQuery.toLowerCase().trim()
    return options.filter(o => 
      o.label.toLowerCase().includes(q) || 
      o.value.toLowerCase().includes(q)
    )
  }, [options, searchQuery, displayValue])

  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] text-spatio-muted/70 uppercase tracking-wider px-1">{label}</span>
      <div className="relative">
        <input
          type="text"
          value={searchQuery}
          onChange={e => {
            setSearchQuery(e.target.value)
            setIsOpen(true)
          }}
          onFocus={() => {
            if (blurTimerRef.current) {
              clearTimeout(blurTimerRef.current)
              blurTimerRef.current = null
            }
            setIsOpen(true)
            setSearchQuery('')
          }}
          onBlur={() => {
            if (blurTimerRef.current) clearTimeout(blurTimerRef.current)
            blurTimerRef.current = setTimeout(() => {
              setIsOpen(false)
              setSearchQuery(displayValue)
              blurTimerRef.current = null
            }, 180)
          }}
          disabled={disabled}
          placeholder={isTh ? 'พิมพ์เพื่อค้นหา...' : 'Type to search...'}
          className={clsx(
            'w-full rounded-md px-2.5 py-1.5 pr-7 text-left',
            'bg-spatio-surface border border-spatio-border text-xs text-spatio-text',
            'focus:outline-none focus:border-indigo-500/70 focus:ring-1 focus:ring-indigo-500/30',
            'transition-colors cursor-pointer placeholder-slate-400 dark:placeholder-slate-600',
            disabled && 'opacity-40 cursor-not-allowed'
          )}
        />
        <ChevronDown
          size={12}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-spatio-muted pointer-events-none"
        />

        {isOpen && !disabled && (
          <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl py-1 z-[3000] max-h-48 overflow-y-auto flex flex-col gap-0.5 animate-fade-in">
            {filteredOptions.length > 0 ? (
              filteredOptions.map(o => (
                <button
                  key={o.value}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    if (blurTimerRef.current) {
                      clearTimeout(blurTimerRef.current)
                      blurTimerRef.current = null
                    }
                    onChange(o.value)
                    setSearchQuery(o.label)
                    setIsOpen(false)
                  }}
                  className={clsx(
                    "w-full flex items-center px-3 py-1.5 text-xs text-left hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer",
                    value === o.value && "bg-slate-100 dark:bg-slate-800 font-bold"
                  )}
                >
                  <span className="truncate text-slate-700 dark:text-slate-200">{o.label}</span>
                </button>
              ))
            ) : (
              <div className="px-3 py-2 text-xs text-slate-400 italic">
                {isTh ? 'ไม่พบข้อมูล' : 'No results found'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ──────────────────────────────────────────
// Main Component
// ──────────────────────────────────────────
export function ScopeFilter() {
  const { scope, setScope, addScopeArea, removeScopeArea, setScopeAreas, clearScopeAreas, openCompareModal, mapReady } = useAppStore(useShallow(s => ({
    scope: s.scope,
    setScope: s.setScope,
    addScopeArea: s.addScopeArea,
    removeScopeArea: s.removeScopeArea,
    setScopeAreas: s.setScopeAreas,
    clearScopeAreas: s.clearScopeAreas,
    openCompareModal: s.openCompareModal,
    mapReady: s.mapReady,
  })))
  const [isOpen, setIsOpen] = useState(false)
  const [geoTick, setGeoTick] = useState(0)
  const [draft, setDraft] = useState({ region: 'all', province: 'all', district: 'all', subdistrict: 'all' })
  const { t, language } = useTranslation()

  const activeAreas = useMemo(() => getActiveScopeItems(scope), [scope])
  const isMultiMode = (scope.areas && scope.areas.length > 0) ?? false
  const pickerScope = isMultiMode ? draft : scope

  // Lazy-load districts/subdistricts GeoJSON when user drills into province/district
  useEffect(() => {
    if (!mapReady) return
    let cancelled = false
    const tasks: Promise<void>[] = []
    if (pickerScope.province !== 'all') tasks.push(ensureGeoLevelLoaded('district'))
    if (pickerScope.district !== 'all') tasks.push(ensureGeoLevelLoaded('subdistrict'))
    if (tasks.length === 0) return
    Promise.all(tasks).then(() => {
      if (!cancelled) setGeoTick(g => g + 1)
    })
    return () => { cancelled = true }
  }, [mapReady, pickerScope.province, pickerScope.district])

  // ── Zone options ──
  const zoneOptions = useMemo(() => [
    { value: 'all', label: language === 'th' ? '🌏 ทั้งประเทศ' : '🌏 Whole Country' },
    ...HEALTH_ZONES.map(z => ({
      value: String(z.id),
      label: language === 'th' ? z.label : `Health Region ${z.id}`
    })),
  ], [language])

  // ── Province options (กรองตาม zone) ──
  const provinceOptions = useMemo(() => {
    const all = { value: 'all', label: language === 'th' ? '— ทั้งหมด —' : '— All —' }
    let list: string[] = []
    if (pickerScope.region === 'all') {
      list = HEALTH_ZONES.flatMap(z => z.provinces)
    } else {
      const zone = HEALTH_ZONES.find(z => z.id === Number(pickerScope.region))
      list = zone?.provinces ?? []
    }
    
    const uniqueList = Array.from(new Set(list))
    
    const mapped = uniqueList.map(p => {
      const resolved = locationResolver.resolve(p, '', '')
      const label = language === 'en' ? (resolved?.pNameEn || p) : p
      return { value: p, label }
    })
    
    mapped.sort((a, b) => a.label.localeCompare(b.label))
    
    return [all, ...mapped]
  }, [pickerScope.region, language, mapReady])

  // ── District options (ดึง real-time จาก registry) ──
  const districtOptions = useMemo(() => {
    const all = { value: 'all', label: language === 'th' ? '— ทั้งหมด —' : '— All —' }
    if (pickerScope.province === 'all' || !mapReady) return [all]
    const districts = getDistrictsInProvince(pickerScope.province)
    
    const mapped = districts.map(d => {
      const resolved = locationResolver.resolve(pickerScope.province, d, '')
      const label = language === 'en' ? (resolved?.aNameEn || d) : d
      return { value: d, label }
    })
    
    mapped.sort((a, b) => a.label.localeCompare(b.label))
    
    return [all, ...mapped]
  }, [pickerScope.province, mapReady, language, geoTick])

  // ── Subdistrict options (ดึง real-time จาก registry) ──
  const subdistrictOptions = useMemo(() => {
    const all = { value: 'all', label: language === 'th' ? '— ทั้งหมด —' : '— All —' }
    if (pickerScope.province === 'all' || pickerScope.district === 'all' || !mapReady) return [all]
    const subdistricts = getSubdistrictsInDistrict(pickerScope.province, pickerScope.district)
    
    const mapped = subdistricts.map(t => {
      const resolved = locationResolver.resolve(pickerScope.province, pickerScope.district, t)
      const label = language === 'en' ? (resolved?.tNameEn || t) : t
      return { value: t, label }
    })
    
    mapped.sort((a, b) => a.label.localeCompare(b.label))
    
    return [all, ...mapped]
  }, [pickerScope.province, pickerScope.district, mapReady, language, geoTick])

  // ── Handlers ──
  const handleZoneChange = (val: string) => {
    if (isMultiMode) {
      setDraft({ region: val, province: 'all', district: 'all', subdistrict: 'all' })
      return
    }
    setScope({ region: val, province: 'all', district: 'all', subdistrict: 'all' })
    if (val !== 'all') {
      const zone = HEALTH_ZONES.find(z => z.id === Number(val))
      if (zone) zoomToBounds(zone.bounds)
    } else {
      resetZoom()
    }
  }

  const handleProvinceChange = (val: string) => {
    if (isMultiMode) {
      setDraft(d => ({ ...d, province: val, district: 'all', subdistrict: 'all' }))
      return
    }
    setScope({ province: val, district: 'all', subdistrict: 'all' })
    if (val !== 'all') {
      const bounds = computeProvinceBounds(val)
      if (bounds) zoomToBounds(bounds)
    } else if (scope.region !== 'all') {
      const zone = HEALTH_ZONES.find(z => z.id === Number(scope.region))
      if (zone) zoomToBounds(zone.bounds)
    } else {
      resetZoom()
    }
  }

  const handleDistrictChange = (val: string) => {
    if (isMultiMode) {
      setDraft(d => ({ ...d, district: val, subdistrict: 'all' }))
      return
    }
    setScope({ district: val, subdistrict: 'all' })
    if (val !== 'all' && scope.province !== 'all') {
      const bounds = computeDistrictBounds(scope.province, val)
      if (bounds) zoomToBounds(bounds, { maxZoom: 13 })
    } else if (scope.province !== 'all') {
      const bounds = computeProvinceBounds(scope.province)
      if (bounds) zoomToBounds(bounds)
    }
  }

  const handleSubdistrictChange = (val: string) => {
    if (isMultiMode) {
      setDraft(d => ({ ...d, subdistrict: val }))
      return
    }
    setScope({ subdistrict: val })
    if (val !== 'all' && scope.province !== 'all' && scope.district !== 'all') {
      const bounds = computeSubdistrictBounds(scope.province, scope.district, val)
      if (bounds) zoomToBounds(bounds, { maxZoom: 15 })
    } else if (scope.district !== 'all' && scope.province !== 'all') {
      const bounds = computeDistrictBounds(scope.province, scope.district)
      if (bounds) zoomToBounds(bounds, { maxZoom: 13 })
    }
  }

  const handlePromoteToMulti = () => {
    if (activeAreas.length > 0 && !isMultiMode) {
      setScopeAreas(activeAreas)
      setDraft({ region: 'all', province: 'all', district: 'all', subdistrict: 'all' })
    }
  }

  const draftHasSelection = draft.region !== 'all' || draft.province !== 'all' || draft.district !== 'all' || draft.subdistrict !== 'all'
  const draftAlreadyAdded = activeAreas.some(a => a.id === makeScopeItemId(draft))

  const handleAddDraftArea = () => {
    if (!draftHasSelection || draftAlreadyAdded) return
    addScopeArea(draft)
    setDraft({ region: 'all', province: 'all', district: 'all', subdistrict: 'all' })
  }

  const handleChipZoom = (item: ScopeItem) => {
    fitToScopeObject(scopeItemToScope(item))
  }

  const handleReset = () => {
    clearScopeAreas()
    setDraft({ region: 'all', province: 'all', district: 'all', subdistrict: 'all' })
    resetZoom()
  }

  const isFiltered = activeAreas.length > 0

  // ── Reset province/district/subdistrict when zone changes and province not in new zone ──
  useEffect(() => {
    if (!isMultiMode && scope.region !== 'all' && scope.province !== 'all') {
      const zone = HEALTH_ZONES.find(z => z.id === Number(scope.region))
      if (zone && !zone.provinces.includes(scope.province)) {
        setScope({ province: 'all', district: 'all', subdistrict: 'all' })
      }
    }
  }, [isMultiMode, scope.region, scope.province, setScope])

  return (
    <div className="spatio-glass w-full relative z-[50]">
      {/* Header / Toggle */}
      <button
        onClick={() => setIsOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-spatio-muted hover:text-spatio-text transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5 truncate">
          <MapPin size={13} className={isFiltered ? 'text-indigo-500 shrink-0' : 'text-spatio-muted shrink-0'} />
          <span className="truncate">{t('filter_scope_title')}</span>
          {activeAreas.length > 1 && (
            <span className="px-1.5 py-0.2 rounded-full bg-indigo-500/20 text-indigo-500 dark:text-indigo-300 text-[9px] font-bold shrink-0">
              {activeAreas.length}
            </span>
          )}
        </span>
        <ChevronDown
          size={13}
          className={clsx('text-spatio-muted transition-transform shrink-0', isOpen && 'rotate-180')}
        />
      </button>

      {/* Expanded dropdowns */}
      {isOpen && (
        <div className="px-2 pb-2 flex flex-col gap-2 border-t border-spatio-border pt-2">
          {/* Selected Multi-Area Chips */}
          {isMultiMode && activeAreas.length > 0 && (
            <div className="flex flex-col gap-1 bg-spatio-surface-alt/70 p-1.5 rounded-lg border border-spatio-border">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[9px] font-bold text-spatio-muted uppercase tracking-wider">
                  {language === 'th' ? `พื้นที่ที่เลือก (${activeAreas.length})` : `Selected (${activeAreas.length})`}
                </span>
                {activeAreas.length >= 2 && (
                  <button
                    onClick={() => fitToScopeObject(scope)}
                    className="text-[9px] font-semibold text-indigo-500 hover:underline cursor-pointer"
                  >
                    {language === 'th' ? 'ซูมรวม' : 'Fit All'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                {activeAreas.map(item => (
                  <span
                    key={item.id}
                    className="inline-flex items-center gap-1 pl-1.5 pr-1 py-0.5 rounded-md bg-spatio-surface border border-spatio-border text-[10px] text-spatio-text max-w-full"
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                    <button
                      onClick={() => handleChipZoom(item)}
                      className="truncate hover:text-indigo-500 cursor-pointer text-left"
                      title={language === 'th' ? 'คลิกเพื่อซูมไปยังพื้นที่นี้' : 'Click to zoom to area'}
                    >
                      {formatScopeItemLabel(item, language)}
                    </button>
                    <button
                      onClick={() => removeScopeArea(item.id)}
                      className="p-0.5 text-spatio-muted hover:text-red-500 rounded cursor-pointer shrink-0"
                      title={language === 'th' ? 'นำออก' : 'Remove'}
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <ScopeSelect
            label={t('filter_region')}
            value={pickerScope.region}
            options={zoneOptions}
            onChange={handleZoneChange}
          />
          <SearchableScopeSelect
            label={t('filter_province')}
            value={pickerScope.province}
            options={provinceOptions}
            onChange={handleProvinceChange}
          />
          <ScopeSelect
            label={t('filter_district')}
            value={pickerScope.district}
            options={districtOptions}
            onChange={handleDistrictChange}
            disabled={pickerScope.province === 'all'}
          />
          <ScopeSelect
            label={t('filter_subdistrict')}
            value={pickerScope.subdistrict || 'all'}
            options={subdistrictOptions}
            onChange={handleSubdistrictChange}
            disabled={pickerScope.district === 'all'}
          />

          {/* Multi-Area Action Controls */}
          {!isMultiMode && isFiltered && (
            <button
              onClick={handlePromoteToMulti}
              className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md
                         text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-300
                         bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30
                         transition-colors cursor-pointer"
            >
              <Plus size={12} />
              {language === 'th' ? 'เพิ่มพื้นที่เปรียบเทียบ (>1 พื้นที่)' : 'Compare Multiple Areas'}
            </button>
          )}

          {isMultiMode && (
            <button
              onClick={handleAddDraftArea}
              disabled={!draftHasSelection || draftAlreadyAdded}
              className={clsx(
                'flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[10.5px] font-semibold border transition-colors',
                (!draftHasSelection || draftAlreadyAdded)
                  ? 'bg-spatio-surface-alt text-spatio-muted/50 border-spatio-border cursor-not-allowed'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-500 cursor-pointer'
              )}
            >
              <Plus size={12} />
              {draftAlreadyAdded
                ? (language === 'th' ? 'เลือกพื้นที่นี้แล้ว' : 'Already Added')
                : (language === 'th' ? 'เพิ่มพื้นที่เข้าชุด' : 'Add Area')}
            </button>
          )}

          {activeAreas.length >= 2 && (
            <button
              onClick={() => openCompareModal('areas')}
              className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md
                         text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-300
                         bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30
                         transition-colors cursor-pointer"
            >
              <Grid size={11} />
              {language === 'th' ? 'เทียบแยกจอ (Side-by-Side)' : 'Side-by-Side Compare'}
            </button>
          )}

          {isFiltered && (
            <button
              onClick={handleReset}
              className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md
                         text-[11px] text-spatio-muted hover:text-spatio-text
                         bg-spatio-surface-alt hover:bg-spatio-border border border-spatio-border
                         transition-colors cursor-pointer"
            >
              <RotateCcw size={11} />
              {language === 'th' ? 'รีเซ็ตทั้งหมด' : 'Reset All'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
