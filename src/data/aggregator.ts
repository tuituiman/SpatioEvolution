import { cleanName, expandMueang, findProvinceInProps, PROVINCE_CODE_MAP } from './thaiNormalizer'
import { getProvincesInZone, isPointInScope, resolveLocationByCoordinates } from './healthZones'
import { registry } from './registry'
import { locationResolver } from './locationResolver'
import { parseDate, toDateKey, getPeriodLabel, generatePeriods, parseWideTimeHeader, isValidWideTimeHeader, getFullYearCE, createDateCE, type DateMode, type PeriodBucket } from './dateParser'
import { isExplicitCssColor } from '../map/pointShapes'
import { useAppStore } from '../store/useAppStore'
import { type DateDictionary, type Scope, type ScopeItem } from '../types'
import { getActiveScopeItems, scopeItemToScope } from '../utils/scopeHelpers'

export const STATIC_KEY = '__static__'

/** ดึงกุญแจสถานที่แบบใหม่: ใช้รหัสมาตรฐานจาก LocationResolver */
export function getLocKeys(props: any, level: 'province' | 'district' | 'subdistrict') {
  if (!props) {
    return { p: '', a: '', t: '', pCode: '', aCode: '', tCode: '' }
  }
  const language = useAppStore.getState().language
  const resolverReady = locationResolver.isReady()
  const cacheKey = `_spatioKeys_${language}_${level}_${registry.version}`

  // 1. ถ้าเคยแกะแล้ว (Cache) ให้คืนค่าทันที
  if (props[cacheKey]) {
    return props[cacheKey]
  }

  let code = ''
  if (level === 'subdistrict') {
    const rawSub = String(props.Admin_code ?? props.T_code_full ?? props.t_code_full ?? props.T_code ?? props.t_code ?? '').replace(/\D/g, '')
    code = rawSub ? rawSub.padStart(6, '0') : ''
  } else if (level === 'district') {
    const full = String(props.A_code_full ?? props.PA_Code ?? props.pa_code ?? '').replace(/\D/g, '')
    if (full.length === 4) {
      code = full
    } else {
      const rawP = String(props.P_code ?? props.PV_CODE ?? props.CHANGWAT_CODE ?? props.p_code ?? '').replace(/\D/g, '')
      const rawA = String(props.A_code ?? props.AM_CODE ?? props.AMPHOE_CODE ?? props.a_code ?? '').replace(/\D/g, '')
      const p = rawP ? rawP.padStart(2, '0') : ''
      const a = rawA ? rawA.padStart(2, '0') : ''
      code = (p && a) ? p + a : ''
    }
  } else {
    const rawP = String(props.P_code ?? props.PV_CODE ?? props.CHANGWAT_CODE ?? props.p_code ?? '').replace(/\D/g, '')
    code = rawP ? rawP.padStart(2, '0') : ''
  }

  const resolved = locationResolver.getByCode(code)
  
  let p = ''
  let a = ''
  let t = ''
  
  if (resolved) {
    if (language === 'en') {
      p = resolved.pNameEn || resolved.pName
      a = resolved.aNameEn || resolved.aName
      t = resolved.tNameEn || resolved.tName
    } else {
      p = resolved.pName
      a = resolved.aName
      t = resolved.tName
    }
  } else {
    p = findProvinceInProps(props)
  }

  const result = resolved ? {
    p, a, t,
    pCode: resolved.pCode, aCode: resolved.aCode, tCode: resolved.tCode
  } : {
    p, a: '', t: '', pCode: code.slice(0, 2), aCode: code.length >= 4 ? code.slice(0, 4) : '', tCode: code.length >= 6 ? code : ''
  }

  // 2. ฝัง Cache ไว้ในตัวข้อมูลเมื่อ locationResolver พร้อมแล้วเท่านั้น
  if (resolverReady) {
    try {
      props[cacheKey] = result
    } catch { /* ignore */ }
  }

  return result
}

/** ตรวจสอบ Scope (ใช้ชื่อที่ล้างแล้ว) */
export function isAreaInScope(p: string, a: string, scope: { province: string; region: string; district: string }) {
  let scopeProvinces: Set<string> | null = null
  let scopeDistrict: string | null = null
  if (scope.province !== 'all') {
    scopeProvinces = new Set([cleanName(scope.province)])
    if (scope.district !== 'all') scopeDistrict = scope.district
  } else if (scope.region !== 'all') {
    const list = getProvincesInZone(Number(scope.region))
    scopeProvinces = new Set(list.map(prov => cleanName(prov)))
  }

  const cp = cleanName(p)
  const ca = cleanName(a)

  const inProv = !scopeProvinces || scopeProvinces.has(cp)
  // หากไม่มีชื่ออำเภอ (เช่น ระดับจังหวัด) หรือไม่มีตัวกรองระดับอำเภอ ให้ถือว่าตรงตาม Scope
  const inDist = !scopeDistrict || !ca || ca === cleanName(scopeDistrict)
  return inProv && inDist
}

/** 1. Build dictionary: แปลงทุกอย่างให้เป็นรหัสพื้นที่ */
export async function buildDictionary(rows: any[], keys: any, mode: DateMode) {
  const dict: DateDictionary = {}
  const periodsMap = new Map<string, PeriodBucket>()

  // ต้องรอให้ Resolver พร้อมใช้งาน
  await locationResolver.init()
  if (keys.lat && keys.lng) {
    const { ensureGeoLevelLoaded } = await import('../map/mapController')
    await Promise.all([
      ensureGeoLevelLoaded('province'),
      ensureGeoLevelLoaded('district'),
      ensureGeoLevelLoaded('subdistrict'),
    ])
  }

  rows.forEach(row => {
    const dateVal = row[keys.date]
    if (dateVal === undefined || dateVal === null || dateVal === '') return

    const d = parseDate(dateVal)
    if (!d) return

    const key = toDateKey(d, mode)
    const yearFormat = useAppStore.getState().yearFormat || 'ce'
    const language = useAppStore.getState().language || 'th'
    const label = getPeriodLabel(d, mode, yearFormat, language)

    if (!periodsMap.has(key)) {
      periodsMap.set(key, { key, label, date: d })
    }

    // --- การ Resolve พื้นที่ ---
    const rawP = String(row[keys.province] || '')
    const rawA = String(row[keys.district] || '')
    const rawT = String(row[keys.subdistrict] || '')
    
    const isCoordDataset = !!(keys.lat && keys.lng)
    const rawColor = keys.color ? String(row[keys.color] ?? '').trim() : ''
    const hasExplicitColor = !!(rawColor && isExplicitCssColor(rawColor))
    let val = (!isCoordDataset && keys.color && hasExplicitColor) ? 0 : 1
    if (keys.value) {
      const rawVal = row[keys.value]
      if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
        const parsed = parseFloat(String(rawVal).replace(/,/g, '').trim())
        val = isNaN(parsed) ? 0 : parsed
      } else {
        val = 0
      }
    }

    // ในโหมดพิกัดจริง: ลองใช้รูปปิด Polygon วิเคราะห์ก่อนเพื่อให้ได้ อำเภอ/จังหวัด ที่ตรงตามพิกัด Lat/Lng 100%
    let pKey = '99'
    let aKey = ''
    let tKey = ''

    if (keys.lat && keys.lng) {
      const lat = parseFloat(String(row[keys.lat] || '').trim())
      const lng = parseFloat(String(row[keys.lng] || '').trim())
      if (!isNaN(lat) && !isNaN(lng)) {
        const resolvedCoord = resolveLocationByCoordinates(lat, lng)
        if (resolvedCoord && resolvedCoord.pCode) {
          pKey = resolvedCoord.pCode
          aKey = resolvedCoord.aCode
          tKey = resolvedCoord.tCode
        }
      }
    }

    // หากวิเคราะห์พิกัดไม่สำเร็จ หรือไม่พบจังหวัด ให้ถอยกลับมาใช้คอลัมน์ชื่อสถานที่
    if ((!pKey || pKey === '99') && !aKey) {
      const resolved = locationResolver.resolve(rawP, rawA, rawT)
      if (resolved) {
        pKey = resolved.pCode
        aKey = resolved.aCode
        tKey = resolved.tCode
      }
    }

    if (val <= 0 && !hasExplicitColor) return

    if (!dict[key]) dict[key] = {}
    if (!dict[key][pKey]) dict[key][pKey] = { _total: 0, districts: {} }
    dict[key][pKey]._total += val

    if (aKey) {
      if (!dict[key][pKey].districts[aKey]) dict[key][pKey].districts[aKey] = { _total: 0, subdistricts: {} }
      dict[key][pKey].districts[aKey]._total += val
      if (tKey) {
        dict[key][pKey].districts[aKey].subdistricts[tKey] = (dict[key][pKey].districts[aKey].subdistricts[tKey] || 0) + val
      }
    }

    if (keys.color && row[keys.color]) {
      const colorVal = String(row[keys.color]).trim()
      if (colorVal && isExplicitCssColor(colorVal)) {
        dict[key][pKey].color = colorVal
        if (aKey && dict[key][pKey].districts[aKey]) {
          dict[key][pKey].districts[aKey].color = colorVal
          if (tKey) {
            if (!dict[key][pKey].districts[aKey].subdistrictColors) {
              dict[key][pKey].districts[aKey].subdistrictColors = {}
            }
            dict[key][pKey].districts[aKey].subdistrictColors![tKey] = colorVal
          }
        }
      }
    }
  })

  const sortedRawPeriods = Array.from(periodsMap.values()).sort((a, b) => a.date.getTime() - b.date.getTime())
  let periods: PeriodBucket[] = sortedRawPeriods
  if (sortedRawPeriods.length > 0) {
    const minDate = sortedRawPeriods[0].date
    const maxDate = sortedRawPeriods[sortedRawPeriods.length - 1].date
    const yearFormat = useAppStore.getState().yearFormat || 'ce'
    const language = useAppStore.getState().language || 'th'
    periods = generatePeriods(minDate, maxDate, mode, yearFormat, language)
  }
  return { dictionary: dict, periods }
}

/** 1.5 Build dictionary from Wide Format (Matrix): หัวคอลัมน์กางแนวนอน */
export async function buildWideDictionary(rows: any[], keys: any, timeCols: string[]) {
  const dict: DateDictionary = {}
  const periodsMap = new Map<string, PeriodBucket>()

  await locationResolver.init()
  if (keys.lat && keys.lng) {
    const { ensureGeoLevelLoaded } = await import('../map/mapController')
    await Promise.all([
      ensureGeoLevelLoaded('province'),
      ensureGeoLevelLoaded('district'),
      ensureGeoLevelLoaded('subdistrict'),
    ])
  }

  // Parse time headers strictly — คอลัมน์แปลกปลอมที่ไม่ใช่วันที่/สัปดาห์จะถูกตัดทิ้งอัตโนมัติ
  const yearFormat = useAppStore.getState().yearFormat || 'ce'
  const language = useAppStore.getState().language || 'th'
  const validTimeCols: string[] = []
  timeCols.forEach(col => {
    const parsed = parseWideTimeHeader(col)
    if (!parsed) return
    validTimeCols.push(col)
    const label = parsed.labelMode !== 'raw'
      ? getPeriodLabel(parsed.date, parsed.labelMode, yearFormat, language)
      : col
    periodsMap.set(col, { key: col, label, date: parsed.date, labelMode: parsed.labelMode })
  })

  rows.forEach(row => {
    const rawP = String(row[keys.province] || '')
    const rawA = String(row[keys.district] || '')
    const rawT = String(row[keys.subdistrict] || '')

    // ในโหมดพิกัดจริง: ลองใช้รูปปิด Polygon วิเคราะห์ก่อนเพื่อให้ได้ อำเภอ/จังหวัด ที่ตรงตามพิกัด Lat/Lng 100%
    let pKey = '99'
    let aKey = ''
    let tKey = ''

    if (keys.lat && keys.lng) {
      const lat = parseFloat(String(row[keys.lat] || '').trim())
      const lng = parseFloat(String(row[keys.lng] || '').trim())
      if (!isNaN(lat) && !isNaN(lng)) {
        const resolvedCoord = resolveLocationByCoordinates(lat, lng)
        if (resolvedCoord && resolvedCoord.pCode) {
          pKey = resolvedCoord.pCode
          aKey = resolvedCoord.aCode
          tKey = resolvedCoord.tCode
        }
      }
    }

    // หากวิเคราะห์พิกัดไม่สำเร็จ หรือไม่พบจังหวัด ให้ถอยกลับมาใช้คอลัมน์ชื่อสถานที่
    if ((!pKey || pKey === '99') && !aKey) {
      const resolved = locationResolver.resolve(rawP, rawA, rawT)
      if (resolved) {
        pKey = resolved.pCode
        aKey = resolved.aCode
        tKey = resolved.tCode
      }
    }

    const rowColor = keys.color && row[keys.color] ? String(row[keys.color]).trim() : ''
    const hasExplicitColor = Boolean(rowColor && isExplicitCssColor(rowColor))

    validTimeCols.forEach(col => {
      const bucket = periodsMap.get(col)
      if (!bucket) return
      const key = bucket.key

      const rawVal = row[col]
      let val = 0
      if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
        const parsed = parseFloat(String(rawVal).replace(/,/g, '').trim())
        val = isNaN(parsed) ? 0 : parsed
      }

      if (val <= 0 && !hasExplicitColor) return

      if (!dict[key]) dict[key] = {}
      if (!dict[key][pKey]) dict[key][pKey] = { _total: 0, districts: {} }
      dict[key][pKey]._total += val

      if (aKey) {
        if (!dict[key][pKey].districts[aKey]) dict[key][pKey].districts[aKey] = { _total: 0, subdistricts: {} }
        dict[key][pKey].districts[aKey]._total += val
        if (tKey) {
          dict[key][pKey].districts[aKey].subdistricts[tKey] = (dict[key][pKey].districts[aKey].subdistricts[tKey] || 0) + val
        }
      }

      if (hasExplicitColor) {
        dict[key][pKey].color = rowColor
        if (aKey && dict[key][pKey].districts[aKey]) {
          dict[key][pKey].districts[aKey].color = rowColor
          if (tKey) {
            if (!dict[key][pKey].districts[aKey].subdistrictColors) {
              dict[key][pKey].districts[aKey].subdistrictColors = {}
            }
            dict[key][pKey].districts[aKey].subdistrictColors![tKey] = rowColor
          }
        }
      }
    })
  })

  const periods = Array.from(periodsMap.values()).sort((a, b) => a.date.getTime() - b.date.getTime())
  return { dictionary: dict, periods }
}

/** 2. Build dictionary for static data */
export async function buildStaticDictionary(rows: any[], keys: any) {
  const dict: DateDictionary = { [STATIC_KEY]: {} }
  await locationResolver.init()
  if (keys.lat && keys.lng) {
    const { ensureGeoLevelLoaded } = await import('../map/mapController')
    await Promise.all([
      ensureGeoLevelLoaded('province'),
      ensureGeoLevelLoaded('district'),
      ensureGeoLevelLoaded('subdistrict'),
    ])
  }

  rows.forEach(row => {
    const rawP = String(row[keys.province] || '')
    const rawA = String(row[keys.district] || '')
    const rawT = String(row[keys.subdistrict] || '')
    
    const isCoordDataset = !!(keys.lat && keys.lng)
    const rawColor = keys.color ? String(row[keys.color] ?? '').trim() : ''
    const hasExplicitColor = !!(rawColor && isExplicitCssColor(rawColor))
    let val = (!isCoordDataset && keys.color && hasExplicitColor) ? 0 : 1
    if (keys.value) {
      const rawVal = row[keys.value]
      if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
        const parsed = parseFloat(String(rawVal).replace(/,/g, '').trim())
        val = isNaN(parsed) ? 0 : parsed
      } else {
        val = 0
      }
    }

    // ในโหมดพิกัดจริง: ลองใช้รูปปิด Polygon วิเคราะห์ก่อนเพื่อให้ได้ อำเภอ/จังหวัด ที่ตรงตามพิกัด Lat/Lng 100%
    let pKey = '99'
    let aKey = ''
    let tKey = ''

    if (keys.lat && keys.lng) {
      const lat = parseFloat(String(row[keys.lat] || '').trim())
      const lng = parseFloat(String(row[keys.lng] || '').trim())
      if (!isNaN(lat) && !isNaN(lng)) {
        const resolvedCoord = resolveLocationByCoordinates(lat, lng)
        if (resolvedCoord && resolvedCoord.pCode) {
          pKey = resolvedCoord.pCode
          aKey = resolvedCoord.aCode
          tKey = resolvedCoord.tCode
        }
      }
    }

    // หากวิเคราะห์พิกัดไม่สำเร็จ หรือไม่พบจังหวัด ให้ถอยกลับมาใช้คอลัมน์ชื่อสถานที่
    if ((!pKey || pKey === '99') && !aKey) {
      const resolved = locationResolver.resolve(rawP, rawA, rawT)
      if (resolved) {
        pKey = resolved.pCode
        aKey = resolved.aCode
        tKey = resolved.tCode
      }
    }

    if (val <= 0 && !hasExplicitColor) return

    if (!dict[STATIC_KEY][pKey]) dict[STATIC_KEY][pKey] = { _total: 0, districts: {} }
    dict[STATIC_KEY][pKey]._total += val

    if (aKey) {
      if (!dict[STATIC_KEY][pKey].districts[aKey]) dict[STATIC_KEY][pKey].districts[aKey] = { _total: 0, subdistricts: {} }
      dict[STATIC_KEY][pKey].districts[aKey]._total += val
      if (tKey) {
        dict[STATIC_KEY][pKey].districts[aKey].subdistricts[tKey] = (dict[STATIC_KEY][pKey].districts[aKey].subdistricts[tKey] || 0) + val
      }
    }

    if (keys.color && row[keys.color]) {
      const colorVal = String(row[keys.color]).trim()
      if (colorVal && isExplicitCssColor(colorVal)) {
        dict[STATIC_KEY][pKey].color = colorVal
        if (aKey && dict[STATIC_KEY][pKey].districts[aKey]) {
          dict[STATIC_KEY][pKey].districts[aKey].color = colorVal
          if (tKey) {
            if (!dict[STATIC_KEY][pKey].districts[aKey].subdistrictColors) {
              dict[STATIC_KEY][pKey].districts[aKey].subdistrictColors = {}
            }
            dict[STATIC_KEY][pKey].districts[aKey].subdistrictColors![tKey] = colorVal
          }
        }
      }
    }
  })
  const staticLabel = useAppStore.getState().language === 'en' ? 'All Data' : 'ข้อมูลทั้งหมด'
  return { dictionary: dict, periods: [{ key: STATIC_KEY, label: staticLabel, date: new Date() }] }
}

/** 3. Helper to get value: ใช้รหัส (Code) เท่านั้นเพื่อความแม่นยำ 100% */
export function getDictValue(
  dict: any,
  key: string,
  p: string,
  a: string,
  t: string,
  level: 'province' | 'district' | 'subdistrict',
  pCode?: string,
  aCode?: string,
  tCode?: string
): number {
  const slice = dict[key]
  if (!slice) return 0

  if (level === 'province') {
    return slice[pCode || '']?._total || 0
  }

  const pData = slice[pCode || '']
  if (!pData) return 0

  if (level === 'district') {
    return pData.districts[aCode || '']?._total || 0
  }

  const aData = pData.districts[aCode || '']
  if (!aData) return 0

  return aData.subdistricts[tCode || ''] || 0
}

/** ดึงสีโดยตรงจาก Dictionary (ถ้ามีระบุไว้) */
export function getDictColor(
  dict: any,
  key: string,
  p: string,
  a: string,
  t: string,
  level: 'province' | 'district' | 'subdistrict',
  pCode?: string,
  aCode?: string,
  tCode?: string
): string | null {
  const slice = dict[key]
  if (!slice) return null

  if (level === 'province') {
    return slice[pCode || '']?.color || null
  } else if (level === 'district') {
    return slice[pCode || '']?.districts[aCode || '']?.color || null
  } else if (level === 'subdistrict') {
    return slice[pCode || '']?.districts[aCode || '']?.subdistrictColors?.[tCode || ''] || null
  }

  return null
}


function escapeHtmlInline(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** สร้างเนื้อหา Tooltip มาตรฐาน */
export function makeTooltip(p: string, a: string, t: string, val: number, level: string, hideValue: boolean = false): string {
  const language = useAppStore.getState().language
  
  let title = ''
  if (language === 'en') {
    title = p
    if (level === 'district') title = `${a}, ${p}`
    if (level === 'subdistrict') title = `${t}, ${a}, ${p}`
  } else {
    const cp = p.replace(/^(จังหวัด|จ\.)/, '').trim()
    const ca = a.replace(/^(อำเภอ|เขต|อ\.)/, '').trim()
    const ct = t.replace(/^(ตำบล|แขวง|ต\.)/, '').trim()
    title = `จ.${cp}`
    if (level === 'district') title = `อ.${ca}, ${title}`
    if (level === 'subdistrict') title = `ต.${ct}, อ.${ca}, ${title}`
  }

  if (hideValue) {
    return `
      <div class="flex flex-col gap-1 font-sans">
        <div class="font-bold text-spatio-text">${escapeHtmlInline(title)}</div>
      </div>
    `
  }

  return `
    <div class="flex flex-col gap-1 font-sans">
      <div class="font-bold text-spatio-text border-b border-spatio-border/50 pb-1 mb-1">${escapeHtmlInline(title)}</div>
      <div class="flex items-center justify-between gap-4">
        <span class="text-spatio-muted">Value:</span>
        <span class="font-mono font-bold text-spatio-text">${val.toLocaleString()}</span>
      </div>
    </div>
  `
}

function getWeekNumber(d: Date, type: 'iso' | 'epi'): number {
  const date = new Date(d.getTime())
  date.setHours(0, 0, 0, 0)
  if (type === 'iso') {
    date.setDate(date.getDate() + 3 - (date.getDay() + 6) % 7)
    const week1 = createDateCE(getFullYearCE(date), 0, 4)
    return 1 + Math.round(((date.getTime() - week1.getTime()) / 86400000 - 3 + (week1.getDay() + 6) % 7) / 7)
  } else {
    const startOfYear = createDateCE(getFullYearCE(date), 0, 1)
    const days = Math.floor((date.getTime() - startOfYear.getTime()) / 86400000)
    return Math.floor((days + startOfYear.getDay()) / 7) + 1
  }
}

// ระบบ Memoization สำหรับข้อมูลสะสม (WeakMap แยกตาม instance ของ dict เพื่อไม่ให้ปนกันข้าม dataset)
let _cumulativeCache = new WeakMap<DateDictionary, Map<string, any>>()
export function clearCumulativeCache() { _cumulativeCache = new WeakMap<DateDictionary, Map<string, any>>() }

/** 4. Accumulate data (พร้อมระบบ Memoization เพื่อความเร็วสูง) */
export function buildCumulativeSlice(dict: DateDictionary, periods: PeriodBucket[], stepIndex: number, startIndex: number = 0) {
  if (stepIndex < 0 || !periods[stepIndex]) {
    return { '__cumulative__': {} }
  }
  const safeStart = Math.max(0, Math.min(startIndex, stepIndex))

  // สร้าง Unique Key สำหรับการ Cache (อ้างอิงจากช่วงเวลาที่เลือกทั้งหมด เพื่อป้องกันการชนกันของ Subset)
  const slicedKeys = periods.slice(safeStart, stepIndex + 1).map(p => p.key).join('|')
  const cacheKey = `${slicedKeys}__${periods.length}`
  let dictCache = _cumulativeCache.get(dict)
  if (dictCache?.has(cacheKey)) return dictCache.get(cacheKey)

  const merged: any = {}
  for (let i = safeStart; i <= stepIndex; i++) {
    const p = periods[i]
    const slice = dict[p.key] || {}
    for (const [pk, pData] of Object.entries(slice)) {
      const pd = pData as any
      if (!merged[pk]) merged[pk] = { _total: 0, districts: {} }
      merged[pk]._total += pd._total
      if (pd.color) merged[pk].color = pd.color
      for (const [ak, aData] of Object.entries(pd.districts)) {
        const ad = aData as any
        if (!merged[pk].districts[ak]) merged[pk].districts[ak] = { _total: 0, subdistricts: {} }
        merged[pk].districts[ak]._total += ad._total
        if (ad.color) merged[pk].districts[ak].color = ad.color
        if (ad.subdistrictColors) {
          if (!merged[pk].districts[ak].subdistrictColors) merged[pk].districts[ak].subdistrictColors = {}
          Object.assign(merged[pk].districts[ak].subdistrictColors, ad.subdistrictColors)
        }
        for (const [tk, tVal] of Object.entries(ad.subdistricts)) {
          merged[pk].districts[ak].subdistricts[tk] = (merged[pk].districts[ak].subdistricts[tk] ?? 0) + (tVal as number)
        }
      }
    }
  }

  const result = { '__cumulative__': merged }
  if (!dictCache) {
    dictCache = new Map<string, any>()
    _cumulativeCache.set(dict, dictCache)
  }
  if (dictCache.size >= 128) {
    const oldestKey = dictCache.keys().next().value
    if (oldestKey !== undefined) dictCache.delete(oldestKey)
  }
  dictCache.set(cacheKey, result)
  return result
}

/** 4.5 Accumulate data for dynamic multi-selection */
export function buildSelectionSlice(dict: DateDictionary, periods: PeriodBucket[], selectedPeriods: Set<string>) {
  const merged: any = {}
  
  periods.forEach(p => {
    if (!selectedPeriods.has(p.key)) return
    const slice = dict[p.key] || {}
    for (const [pk, pData] of Object.entries(slice)) {
      const pd = pData as any
      if (!merged[pk]) merged[pk] = { _total: 0, districts: {} }
      merged[pk]._total += pd._total
      if (pd.color) merged[pk].color = pd.color
      
      for (const [ak, aData] of Object.entries(pd.districts)) {
        const ad = aData as any
        if (!merged[pk].districts[ak]) merged[pk].districts[ak] = { _total: 0, subdistricts: {} }
        merged[pk].districts[ak]._total += ad._total
        if (ad.color) merged[pk].districts[ak].color = ad.color
        if (ad.subdistrictColors) {
          if (!merged[pk].districts[ak].subdistrictColors) merged[pk].districts[ak].subdistrictColors = {}
          Object.assign(merged[pk].districts[ak].subdistrictColors, ad.subdistrictColors)
        }
        
        for (const [tk, tVal] of Object.entries(ad.subdistricts)) {
          merged[pk].districts[ak].subdistricts[tk] = (merged[pk].districts[ak].subdistricts[tk] ?? 0) + (tVal as number)
        }
      }
    }
  })

  return { '__selection__': merged }
}

/** 5. Global Stats (Optimized: Dictionary-First Approach) */
export function calculateGlobalStats(
  dictionary: DateDictionary,
  periods: PeriodBucket[],
  level: 'province' | 'district' | 'subdistrict',
  scope: Scope | { region: string; province: string; district: string; subdistrict?: string; areas?: ScopeItem[] },
  isCumulative: boolean,
  geoMode?: 'admin' | 'coordinate',
  rawRows?: any[],
  dataKeys?: any,
  groupingMode?: DateMode
) {
  const allValues: number[] = []
  let gMax = 0
  let gPeak = { value: 0, location: '—', date: '—' }

  // ── โหมดจุดพิกัด: คำนวณสถิติและ Breaks จากค่ารายจุดจริง ไม่ใช้ยอดรวมระดับอำเภอ/จังหวัด ──
  if (geoMode === 'coordinate' && rawRows && rawRows.length > 0 && dataKeys?.lat && dataKeys?.lng) {
    const hasDateCol = !!dataKeys.date
    const hasValCol = !!dataKeys.value
    const isStatic = periods.length === 1 && periods[0]?.key === STATIC_KEY
    const geoCols = new Set(
      [
        dataKeys.lat,
        dataKeys.lng,
        dataKeys.province,
        dataKeys.district,
        dataKeys.subdistrict,
        dataKeys.color,
        dataKeys.value,
      ].filter(Boolean)
    )
    const wideTimeCols = !hasDateCol && !isStatic
      ? Object.keys(rawRows[0] || {}).filter(c => !geoCols.has(c) && isValidWideTimeHeader(c))
      : []
    const isWide = wideTimeCols.length > 0

    const periodKeySet = new Set(periods.map(p => p.key))
    const periodLabelByKey = new Map(periods.map(p => [p.key, p.label]))
    const lastPeriodLabel = periods[periods.length - 1]?.label || '—'
    const modeToUse: DateMode = groupingMode || 'weekly'

    const recordValue = (val: number, locLabel: string, dateLabel: string) => {
      if (val <= 0) return
      allValues.push(val)
      if (val > gMax) {
        gMax = val
        gPeak = { value: val, location: locLabel, date: dateLabel }
      }
    }

    if (isWide) {
      const matchedCols = wideTimeCols
        .map(col => {
          const matched = periods.find(p => p.key === col || p.label === col)
          const pKey = matched ? matched.key : col
          return periodKeySet.has(pKey)
            ? { col, label: matched?.label || periodLabelByKey.get(pKey) || col }
            : null
        })
        .filter((x): x is { col: string; label: string } => x !== null)

      const stationCumMap = isCumulative ? new Map<string, { val: number; label: string }>() : null
      const stationPerColMap = !isCumulative ? new Map<string, { label: string; cols: Map<string, { val: number; label: string }> }>() : null

      rawRows.forEach(row => {
        const lat = parseFloat(String(row[dataKeys.lat] || '').trim())
        const lng = parseFloat(String(row[dataKeys.lng] || '').trim())
        if (isNaN(lat) || isNaN(lng) || !isPointInScope(lat, lng, scope)) return

        const rawColor = dataKeys.color ? String(row[dataKeys.color] ?? '').trim() : ''
        const stationKey = `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
        const locLabel = String(row[dataKeys.province] || row[dataKeys.district] || `${lat.toFixed(4)}, ${lng.toFixed(4)}`)
        if (stationCumMap) {
          let sum = 0
          matchedCols.forEach(({ col }) => {
            const parsed = parseFloat(String(row[col] ?? '').replace(/,/g, '').trim())
            if (!isNaN(parsed) && parsed > 0) sum += parsed
          })
          if (sum > 0) {
            const prev = stationCumMap.get(stationKey)
            if (prev) prev.val += sum
            else stationCumMap.set(stationKey, { val: sum, label: locLabel })
          }
        } else if (stationPerColMap) {
          let entry = stationPerColMap.get(stationKey)
          if (!entry) {
            entry = { label: locLabel, cols: new Map() }
            stationPerColMap.set(stationKey, entry)
          }
          matchedCols.forEach(({ col, label }) => {
            const parsed = parseFloat(String(row[col] ?? '').replace(/,/g, '').trim())
            if (!isNaN(parsed) && parsed > 0) {
              const prev = entry!.cols.get(col)
              if (prev) prev.val += parsed
              else entry!.cols.set(col, { val: parsed, label })
            }
          })
        }
      })

      if (stationCumMap) {
        stationCumMap.forEach(({ val, label }) => recordValue(val, label, lastPeriodLabel))
      } else if (stationPerColMap) {
        stationPerColMap.forEach(({ label, cols }) => {
          matchedCols.forEach(({ col }) => {
            const cell = cols.get(col)
            if (cell) recordValue(cell.val, label, cell.label)
          })
        })
      }
    } else if (isStatic || !hasDateCol) {
      const stationMap = new Map<string, { val: number; label: string }>()
      rawRows.forEach(row => {
        const lat = parseFloat(String(row[dataKeys.lat] || '').trim())
        const lng = parseFloat(String(row[dataKeys.lng] || '').trim())
        if (isNaN(lat) || isNaN(lng) || !isPointInScope(lat, lng, scope)) return

        let val = 1
        if (hasValCol) {
          const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
          val = isNaN(parsed) ? 0 : parsed
        }
        if (val <= 0) return

        const rawColor = dataKeys.color ? String(row[dataKeys.color] ?? '').trim() : ''
        const key = `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
        const locLabel = String(row[dataKeys.province] || row[dataKeys.district] || `${lat.toFixed(4)}, ${lng.toFixed(4)}`)
        const prev = stationMap.get(key)
        if (prev) {
          prev.val += val
        } else {
          stationMap.set(key, { val, label: locLabel })
        }
      })
      stationMap.forEach(({ val, label }) => recordValue(val, label, lastPeriodLabel))
    } else {
      const cumMap = isCumulative ? new Map<string, { val: number; label: string }>() : null
      const intervalMap = !isCumulative ? new Map<string, { val: number; label: string; dateLabel: string }>() : null
      rawRows.forEach(row => {
        const lat = parseFloat(String(row[dataKeys.lat] || '').trim())
        const lng = parseFloat(String(row[dataKeys.lng] || '').trim())
        if (isNaN(lat) || isNaN(lng) || !isPointInScope(lat, lng, scope)) return

        const d = parseDate(row[dataKeys.date])
        if (!d || isNaN(d.getTime())) return
        const pKey = toDateKey(d, modeToUse)
        if (!periodKeySet.has(pKey)) return

        let val = 1
        if (hasValCol) {
          const parsed = parseFloat(String(row[dataKeys.value] ?? '').replace(/,/g, '').trim())
          val = isNaN(parsed) ? 0 : parsed
        }
        if (val <= 0) return

        const rawColor = dataKeys.color ? String(row[dataKeys.color] ?? '').trim() : ''
        const locLabel = String(row[dataKeys.province] || row[dataKeys.district] || `${lat.toFixed(4)}, ${lng.toFixed(4)}`)
        if (cumMap) {
          const key = `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}`
          const prev = cumMap.get(key)
          if (prev) {
            prev.val += val
          } else {
            cumMap.set(key, { val, label: locLabel })
          }
        } else if (intervalMap) {
          const key = `${lat.toFixed(5)},${lng.toFixed(5)}|${rawColor}|${pKey}`
          const prev = intervalMap.get(key)
          if (prev) {
            prev.val += val
          } else {
            intervalMap.set(key, { val, label: locLabel, dateLabel: periodLabelByKey.get(pKey) || pKey })
          }
        }
      })
      if (cumMap) {
        cumMap.forEach(({ val, label }) => recordValue(val, label, lastPeriodLabel))
      } else if (intervalMap) {
        intervalMap.forEach(({ val, label, dateLabel }) => recordValue(val, label, dateLabel))
      }
    }

    const sorted = [...allValues].sort((a, b) => a - b)
    const count = sorted.length
    return {
      allValues,
      max: gMax,
      peak: gPeak,
      count,
      min: count > 0 ? sorted[0] : 0,
      mean: count > 0 ? allValues.reduce((a, b) => a + b, 0) / count : 0,
      median: calcQuantile(sorted, 0.5),
      p25: calcQuantile(sorted, 0.25),
      p75: calcQuantile(sorted, 0.75),
      sum: allValues.reduce((a, b) => a + b, 0),
    }
  }

  // สร้างดัชนีระบุรหัสจังหวัดแบบ Static เพื่อความเสถียร 100% ป้องกันจังหวัดหายหาก Resolver ยังโหลดไม่เสร็จ!
  const nameToCode = new Map<string, string>()
  Object.entries(PROVINCE_CODE_MAP).forEach(([code, name]) => {
    nameToCode.set(cleanName(name), code)
  })

  interface AggScopeRule {
    pCodes: Set<string>
    aCode: string | null
    tCode: string | null
  }

  const fullScope: Scope = {
    region: scope.region,
    province: scope.province,
    district: scope.district,
    subdistrict: scope.subdistrict ?? 'all',
    areas: scope.areas,
  }
  const activeItems = getActiveScopeItems(fullScope)
  let scopeRules: AggScopeRule[] | null = null
  let scopeUnresolved = false

  if (activeItems.length > 0) {
    const compiled: AggScopeRule[] = []
    let hasAllCountry = false
    for (const item of activeItems) {
      if (item.region === 'all' && item.province === 'all') {
        hasAllCountry = true
        break
      }
      if (item.province !== 'all') {
        const cleanedProv = cleanName(item.province)
        const pCode = nameToCode.get(cleanedProv) || locationResolver.resolve(item.province, '', '')?.pCode
        if (!pCode) continue

        let aCode: string | null = null
        let tCode: string | null = null
        if (item.district !== 'all') {
          aCode = locationResolver.resolve(item.province, item.district, '')?.aCode || null
          if (!aCode) continue
          if (item.subdistrict && item.subdistrict !== 'all') {
            tCode = locationResolver.resolve(item.province, item.district, item.subdistrict)?.tCode || null
            if (!tCode) continue
          }
        }
        compiled.push({ pCodes: new Set([pCode]), aCode, tCode })
      } else if (item.region !== 'all') {
        const list = getProvincesInZone(Number(item.region))
        const codes = list.map(n => {
          const cleaned = cleanName(n)
          return nameToCode.get(cleaned) || locationResolver.resolve(n, '', '')?.pCode
        }).filter(Boolean) as string[]
        if (codes.length === 0) continue
        compiled.push({ pCodes: new Set(codes), aCode: null, tCode: null })
      }
    }
    if (!hasAllCountry) {
      scopeRules = compiled
      if (compiled.length === 0) {
        scopeUnresolved = true
      }
    }
  }

  if (scopeUnresolved) {
    return {
      allValues: [], max: 0, peak: { value: 0, location: '—', date: '—' }, count: 0,
      min: 0, mean: 0, median: 0, p25: 0, p75: 0, sum: 0
    }
  }

  const language = useAppStore.getState().language

  // วนลูปตามข้อมูลที่มี (Dictionary) แทนการวนลูปพื้นที่ทั้งหมด (รองรับ union หลายพื้นที่แบบไม่นับซ้ำ)
  const processSlice = (slice: any, dateLabel: string) => {
    if (!slice) return
    for (const [pCode, pData] of Object.entries(slice)) {
      if (pCode === '99') continue
      const pRules = scopeRules ? scopeRules.filter(r => r.pCodes.has(pCode)) : null
      if (pRules && pRules.length === 0) continue
      const pd = pData as any
      const pRes = locationResolver.getByCode(pCode)
      const pName = pRes?.pName || pCode
      const pNameEn = pRes?.pNameEn || pName

      const sumMatchingDistrictSubdistricts = (ad: any, dRules: AggScopeRule[]): number => {
        if (!dRules.some(r => r.tCode)) return ad._total || 0
        if (dRules.some(r => !r.tCode)) return ad._total || 0
        const tSet = new Set(dRules.map(r => r.tCode!).filter(Boolean))
        let total = 0
        tSet.forEach(tc => {
          const sv = ad.subdistricts?.[tc]
          if (typeof sv === 'number') total += sv
        })
        return total
      }

      if (level === 'province') {
        let v = 0
        if (!pRules || pRules.some(r => !r.aCode)) {
          v = pd._total || 0
        } else {
          for (const [aCode, aData] of Object.entries(pd.districts || {})) {
            const dRules = pRules.filter(r => r.aCode === aCode)
            if (dRules.length === 0) continue
            v += sumMatchingDistrictSubdistricts(aData, dRules)
          }
        }
        if (v > 0) {
          allValues.push(v)
          if (v > gMax) {
            gMax = v
            const cpName = pName.replace(/^(จังหวัด|จ\.)/, '').trim()
            const location = language === 'en' ? pNameEn : `จ.${cpName}`
            gPeak = { value: v, location, date: dateLabel }
          }
        }
        continue
      }

      for (const [aCode, aData] of Object.entries(pd.districts || {})) {
        const dRules = pRules ? pRules.filter(r => !r.aCode || r.aCode === aCode) : null
        if (dRules && dRules.length === 0) continue
        const ad = aData as any
        const aRes = locationResolver.getByCode(aCode)
        const aName = aRes?.aName || aCode
        const aNameEn = aRes?.aNameEn || aName

        if (level === 'district') {
          const v = !dRules || dRules.some(r => !r.tCode)
            ? (ad._total || 0)
            : sumMatchingDistrictSubdistricts(ad, dRules)
          if (v > 0) {
            allValues.push(v)
            if (v > gMax) {
              gMax = v
              const cpName = pName.replace(/^(จังหวัด|จ\.)/, '').trim()
              const caName = aName.replace(/^(อำเภอ|เขต|อ\.)/, '').trim()
              const location = language === 'en' ? `${aNameEn}, ${pNameEn}` : `อ.${caName}, จ.${cpName}`
              gPeak = { value: v, location, date: dateLabel }
            }
          }
          continue
        }

        for (const [tCode, v] of Object.entries(ad.subdistricts)) {
          if (scopeRules && !scopeRules.some(r => r.pCodes.has(pCode) && (!r.aCode || r.aCode === aCode) && (!r.tCode || r.tCode === tCode))) continue
          const val = v as number
          if (val > 0) {
            const tRes = locationResolver.getByCode(tCode)
            const tName = tRes?.tName || tCode
            const tNameEn = tRes?.tNameEn || tName
            allValues.push(val)
            if (val > gMax) {
              gMax = val
              const cpName = pName.replace(/^(จังหวัด|จ\.)/, '').trim()
              const caName = aName.replace(/^(อำเภอ|เขต|อ\.)/, '').trim()
              const ctName = tName.replace(/^(ตำบล|แขวง|ต\.)/, '').trim()
              const location = language === 'en' ? `${tNameEn}, ${aNameEn}, ${pNameEn}` : `ต.${ctName}, อ.${caName}, จ.${cpName}`
              gPeak = { value: val, location, date: dateLabel }
            }
          }
        }
      }
    }
  }

  if (isCumulative) {
    if (periods.length > 0) {
      const finalStep = periods.length - 1
      const finalDict = buildCumulativeSlice(dictionary, periods, finalStep)
      processSlice(finalDict['__cumulative__'], periods[finalStep].label)
    }
  } else {
    for (const p of periods) {
      processSlice(dictionary[p.key], p.label)
    }
  }

  const sorted = [...allValues].sort((a, b) => a - b)
  const count = sorted.length
  return {
    allValues, max: gMax, peak: gPeak, count,
    min: count > 0 ? sorted[0] : 0,
    mean: count > 0 ? allValues.reduce((a, b) => a + b, 0) / count : 0,
    median: calcQuantile(sorted, 0.5),
    p25: calcQuantile(sorted, 0.25),
    p75: calcQuantile(sorted, 0.75),
    sum: allValues.reduce((a, b) => a + b, 0)
  }
}

function calcQuantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * q
  const base = Math.floor(pos)
  const rest = pos - base
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base]
}

/** 5.5 คำนวณสรุปยอดรวม/ค่าสูงสุดแยกรายพื้นที่ สำหรับโหมด Multi-Area Comparison */
export function calculatePerAreaSummaries(
  dictionary: DateDictionary,
  periods: PeriodBucket[],
  level: 'province' | 'district' | 'subdistrict',
  items: ScopeItem[],
  isCumulative: boolean,
  geoMode?: 'admin' | 'coordinate',
  rawRows?: any[],
  dataKeys?: any,
  groupingMode?: DateMode
): Array<{ item: ScopeItem; sum: number; max: number; peakDate: string }> {
  return items.map(item => {
    const res = calculateGlobalStats(
      dictionary,
      periods,
      level,
      scopeItemToScope(item),
      isCumulative,
      geoMode,
      rawRows,
      dataKeys,
      groupingMode
    )
    return {
      item,
      sum: res.sum,
      max: res.max,
      peakDate: res.peak.date,
    }
  })
}
