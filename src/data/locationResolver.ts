import { cleanName, expandMueang } from './thaiNormalizer'

export interface ResolvedLocation {
  pCode: string
  aCode: string
  tCode: string
  pName: string
  aName: string
  tName: string
  pNameEn?: string
  aNameEn?: string
  tNameEn?: string
}

interface MasterData {
  p: Record<string, string>
  a: Record<string, [string, string]> // aCode -> [name, pCode]
  t: Record<string, [string, string]> // tCode -> [name, aCode]
}

export function cleanEnglishName(name: string, type: 'P' | 'A' | 'T'): string {
  if (!name) return ''
  let cleaned = name.trim().toUpperCase()
  if (type === 'P') {
    cleaned = cleaned.replace(/^CHANGWAT\s+/, '')
  } else if (type === 'A') {
    cleaned = cleaned.replace(/^AMPHOE\s+/, '').replace(/^KHET\s+/, '')
  } else if (type === 'T') {
    cleaned = cleaned.replace(/^TAMBON\s+/, '').replace(/^KHWAENG\s+/, '')
  }
  
  return cleaned
    .toLowerCase()
    .split(/\s+/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

export const PROVINCE_EN_BY_CODE: Record<string, string> = {
  '10': 'Bangkok', '11': 'Samut Prakan', '12': 'Nonthaburi', '13': 'Pathum Thani', '14': 'Phra Nakhon Si Ayutthaya',
  '15': 'Ang Thong', '16': 'Lop Buri', '17': 'Sing Buri', '18': 'Chai Nat', '19': 'Saraburi',
  '20': 'Chon Buri', '21': 'Rayong', '22': 'Chanthaburi', '23': 'Trat', '24': 'Chachoengsao', '25': 'Prachin Buri', '26': 'Nakhon Nayok', '27': 'Sa Kaeo',
  '30': 'Nakhon Ratchasima', '31': 'Buri Ram', '32': 'Surin', '33': 'Si Sa Ket', '34': 'Ubon Ratchathani', '35': 'Yasothon', '36': 'Chaiyaphum', '37': 'Amnat Charoen', '38': 'Bueng Kan', '39': 'Nong Bua Lam Phu',
  '40': 'Khon Kaen', '41': 'Udon Thani', '42': 'Loei', '43': 'Nong Khai', '44': 'Maha Sarakham', '45': 'Roi Et', '46': 'Kalasin', '47': 'Sakon Nakhon', '48': 'Nakhon Phanom', '49': 'Mukdahan',
  '50': 'Chiang Mai', '51': 'Lamphun', '52': 'Lampang', '53': 'Uttaradit', '54': 'Phrae', '55': 'Nan', '56': 'Phayao', '57': 'Chiang Rai', '58': 'Mae Hong Son',
  '60': 'Nakhon Sawan', '61': 'Uthai Thani', '62': 'Kamphaeng Phet', '63': 'Tak', '64': 'Sukhothai', '65': 'Phitsanulok', '66': 'Phichit', '67': 'Phetchabun',
  '70': 'Ratchaburi', '71': 'Kanchanaburi', '72': 'Suphan Buri', '73': 'Nakhon Pathom', '74': 'Samut Sakhon', '75': 'Samut Songkhram', '76': 'Phetchaburi', '77': 'Prachuap Khiri Khan',
  '80': 'Nakhon Si Thammarat', '81': 'Krabi', '82': 'Phangnga', '83': 'Phuket', '84': 'Surat Thani', '85': 'Ranong', '86': 'Chumphon',
  '90': 'Songkhla', '91': 'Satun', '92': 'Trang', '93': 'Phatthalung', '94': 'Pattani', '95': 'Yala', '96': 'Narathiwat',
}

class LocationResolver {
  private _isReady = false
  private _initPromise: Promise<void> | null = null

  // High-speed lookup indexes
  private _provByName = new Map<string, string>()
  private _distByCompound = new Map<string, string>() // "pCode|aName" -> aCode
  private _subByCompound = new Map<string, string>()  // "aCode|tName" -> tCode
  private _provEnByName = new Map<string, string>()
  private _distEnByCompound = new Map<string, string>()
  private _subEnByCompound = new Map<string, string>()

  private _codeToFull = new Map<string, ResolvedLocation>()
  private _pendingEnNames = new Map<string, string>()
  private _sortedProvEnRegexes: Array<{ re: RegExp; code: string }> | null = null

  /** 
   * โหลด Master Data จิ๋ว (จังหวัด+อำเภอ+ตำบล) ครั้งเดียวจบ
   * รองรับการเรียกซ้อนกันได้อย่างปลอดภัย (Singleton Promise)
   */
  async init(): Promise<void> {
    // 1. ถ้าโหลดเสร็จแล้ว คืนค่าทันที
    if (this._isReady) return Promise.resolve()

    // 2. ถ้ากำลังโหลดอยู่ ให้ส่ง Promise ตัวเดิมกลับไป (รอตัวเดิมให้เสร็จ)
    if (this._initPromise) return this._initPromise

    // 3. เริ่มโหลดใหม่
    this._initPromise = (async () => {
      try {
        console.log('[LocationResolver] Initializing master hierarchy...')

        let base = import.meta.env.BASE_URL || '/'
        if (!base.endsWith('/')) base += '/'
        const mainPath = `${base}data/thailand_hierarchy.json`
        const paths = [mainPath, './data/thailand_hierarchy.json', 'data/thailand_hierarchy.json', '/data/thailand_hierarchy.json']
        let res: Response | null = null

        for (const path of paths) {
          try {
            const attempt = await fetch(path)
            if (attempt.ok) {
              res = attempt
              console.log(`[LocationResolver] Data fetched from: ${path}`)
              break
            }
          } catch { /* ignore */ }
        }

        if (!res || !res.ok) throw new Error('Cannot load hierarchy data from any path')

        const data = await res.json()
        this._processData(data)
        this._isReady = true
        console.log('[LocationResolver] Master hierarchy is ready.')
      } catch (err) {
        console.error('[LocationResolver] Init Failed:', err)
        this._initPromise = null // เผื่อโหลดใหม่รอบหน้าถ้าพัง
        throw err
      }
    })()

    return this._initPromise
  }

  private _processData(data: MasterData) {
    // 1. Process Provinces (seed built-in English names immediately so EN datasets never depend on GeoJSON timing)
    Object.entries(data.p).forEach(([code, name]) => {
      const cleanP = cleanName(name)
      const pNameEn = PROVINCE_EN_BY_CODE[code]
      this._provByName.set(cleanP, code)
      if (pNameEn) {
        const lowerEn = pNameEn.toLowerCase()
        this._provEnByName.set(lowerEn, code)
        this._provEnByName.set(lowerEn.replace(/\s+/g, ''), code)
      }
      this._codeToFull.set(code, { pCode: code, aCode: '', tCode: '', pName: name, pNameEn, aName: '', tName: '' })
    })

    // 2. Process Districts
    Object.entries(data.a).forEach(([aCode, [aName, pCode]]) => {
      const cleanA = cleanName(aName)
      this._distByCompound.set(`${pCode}|${cleanA}`, aCode)

      const pInfo = this._codeToFull.get(pCode)
      this._codeToFull.set(aCode, {
        pCode, aCode, tCode: '',
        pName: pInfo?.pName || '', pNameEn: pInfo?.pNameEn, aName: aName, tName: ''
      })
    })

    // Master-data spelling aliases for Mueang districts (missing vowel / omitted เมือง prefix in thailand_hierarchy.json)
    if (this._codeToFull.has('4601')) {
      this._distByCompound.set('46|เมืองกาฬสินธุ์', '4601')
    }
    if (this._codeToFull.has('1401')) {
      this._distByCompound.set('14|เมืองพระนครศรีอยุธยา', '1401')
    }
    this._sortedProvEnRegexes = null

    // 3. Process Subdistricts
    Object.entries(data.t).forEach(([tCode, [tName, aCode]]) => {
      const cleanT = cleanName(tName)
      this._subByCompound.set(`${aCode}|${cleanT}`, tCode)

      const aInfo = this._codeToFull.get(aCode)
      if (aInfo) {
        this._codeToFull.set(tCode, {
          pCode: aInfo.pCode, aCode, tCode,
          pName: aInfo.pName, pNameEn: aInfo.pNameEn, aName: aInfo.aName, tName: tName
        })
      }
    })

    this._isReady = true
    if (this._pendingEnNames.size > 0) {
      this._pendingEnNames.forEach((nameEn, code) => this.addEnglishName(code, nameEn))
      this._pendingEnNames.clear()
    }
    console.log('[LocationResolver] Uniform Master Data Ready.')
  }

  /**
   * ลงทะเบียนชื่อภาษาอังกฤษของพื้นที่
   */
  addEnglishName(code: string, nameEn: string): void {
    if (!code || !nameEn) return
    if (!this._isReady) {
      this._pendingEnNames.set(code, nameEn)
      return
    }
    const info = this._codeToFull.get(code)
    if (info) {
      const cleaned = cleanEnglishName(nameEn, code.length === 2 ? 'P' : code.length === 4 ? 'A' : 'T').toLowerCase()
      const spaceless = cleaned.replace(/\s+/g, '')
      if (code.length === 2) {
        info.pNameEn = nameEn
        if (cleaned) {
          this._provEnByName.set(cleaned, code)
          if (spaceless && spaceless !== cleaned) this._provEnByName.set(spaceless, code)
          this._sortedProvEnRegexes = null
        }
      } else if (code.length === 4) {
        info.aNameEn = nameEn
        if (cleaned && info.pCode) {
          this._distEnByCompound.set(`${info.pCode}|${cleaned}`, code)
          if (spaceless && spaceless !== cleaned) this._distEnByCompound.set(`${info.pCode}|${spaceless}`, code)
        }
      } else if (code.length === 6) {
        info.tNameEn = nameEn
        if (cleaned && info.aCode) {
          this._subEnByCompound.set(`${info.aCode}|${cleaned}`, code)
          if (spaceless && spaceless !== cleaned) this._subEnByCompound.set(`${info.aCode}|${spaceless}`, code)
        }
      }
    }
  }

  /** 
   * Resolve พื้นที่แบบ Hybrid (ฉลาดพิเศษ)
   * รองรับ: ชื่อไทย/อังกฤษ, รหัสเต็ม (2,4,6 หลัก), หรือรหัสย่อย (2+2+2 หลัก)
   */
  resolve(p: string, a: string, t: string): ResolvedLocation | null {
    if (!this._isReady) return null

    const rawP = String(p || '').trim()
    const rawA = String(a || '').trim()
    const rawT = String(t || '').trim()

    const isPlaceholder = rawP === 'NaN' || rawP === 'null' || rawP === 'undefined'

    // 1. Resolve Province
    let pCode = ''
    if (/^\d{1,2}$/.test(rawP)) {
      pCode = rawP.padStart(2, '0')
    } else if (/^\d{4}$/.test(rawP) || /^\d{6}$/.test(rawP)) {
      pCode = rawP.slice(0, 2)
    } else if (rawP && !isPlaceholder) {
      const cleaned = cleanName(rawP)
      pCode = this._provByName.get(cleaned) || ''
      if (!pCode) {
        for (const [provName, code] of this._provByName.entries()) {
          if (cleaned.includes(provName)) {
            pCode = code
            break
          }
        }
      }
      if (!pCode && /[a-z]/i.test(rawP)) {
        const cleanedEn = cleanEnglishName(rawP, 'P').toLowerCase()
        pCode = this._provEnByName.get(cleanedEn) || ''
        if (!pCode && cleanedEn) {
          if (!this._sortedProvEnRegexes) {
            this._sortedProvEnRegexes = Array.from(this._provEnByName.entries())
              .sort((a, b) => b[0].length - a[0].length)
              .map(([provEn, code]) => {
                const escaped = provEn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                return { re: new RegExp(`\\b${escaped}\\b`), code }
              })
          }
          for (const entry of this._sortedProvEnRegexes) {
            if (entry.re.test(cleanedEn)) {
              pCode = entry.code
              break
            }
          }
        }
      }
    }
    if (!pCode && /^\d{4}$/.test(rawA)) {
      pCode = rawA.slice(0, 2)
    }
    if (!pCode && /^\d{6}$/.test(rawT)) {
      pCode = rawT.slice(0, 2)
    }
    if (!pCode) return null

    // 2. Resolve District
    let aCode = ''
    if (/^\d{4}$/.test(rawA)) {
      aCode = rawA // รหัสเต็ม 4 หลัก
    } else if (/^\d{1,2}$/.test(rawA)) {
      aCode = pCode + rawA.padStart(2, '0') // รหัสย่อย 2 หลัก ต่อท้ายจังหวัด
    } else if (rawA) {
      aCode = this._distByCompound.get(`${pCode}|${cleanName(rawA)}`) || ''
      if (!aCode) {
        const pInfo = this._codeToFull.get(pCode)
        if (pInfo) {
          const mueangName = expandMueang(rawA, pInfo.pName)
          aCode = this._distByCompound.get(`${pCode}|${cleanName(mueangName)}`) || ''
        }
      }
      if (!aCode && /[a-z]/i.test(rawA)) {
        const cleanedEn = cleanEnglishName(rawA, 'A').toLowerCase()
        aCode = this._distEnByCompound.get(`${pCode}|${cleanedEn}`) || ''
        if (!aCode && (cleanedEn === 'mueang' || cleanedEn === 'muang')) {
          const pInfo = this._codeToFull.get(pCode)
          const pEn = pInfo?.pNameEn ? cleanEnglishName(pInfo.pNameEn, 'P').toLowerCase() : ''
          if (pEn) aCode = this._distEnByCompound.get(`${pCode}|mueang ${pEn}`) || ''
        }
      }
    }
    if (!aCode && /^\d{6}$/.test(rawT)) {
      aCode = rawT.slice(0, 4)
    } else if (!aCode && /^\d{4}$/.test(rawP)) {
      aCode = rawP
    } else if (!aCode && /^\d{6}$/.test(rawP)) {
      aCode = rawP.slice(0, 4)
    }

    // 3. Resolve Subdistrict
    let tCode = ''
    if (/^\d{6}$/.test(rawT)) {
      tCode = rawT // รหัสเต็ม 6 หลัก
    } else if (/^\d{1,2}$/.test(rawT) && aCode) {
      tCode = aCode + rawT.padStart(2, '0') // รหัสย่อย 2 หลัก ต่อท้ายอำเภอ
    } else if (rawT && aCode) {
      tCode = this._subByCompound.get(`${aCode}|${cleanName(rawT)}`) || ''
      if (!tCode && /[a-z]/i.test(rawT)) {
        const cleanedEn = cleanEnglishName(rawT, 'T').toLowerCase()
        tCode = this._subEnByCompound.get(`${aCode}|${cleanedEn}`) || ''
      }
    }
    if (!tCode && /^\d{6}$/.test(rawP)) {
      tCode = rawP
    }

    // คืนค่าระดับที่ลึกที่สุดที่หาเจอ
    if (tCode) return this.getByCode(tCode) || this.getByCode(aCode) || this.getByCode(pCode) || null
    if (aCode) return this.getByCode(aCode) || this.getByCode(pCode) || null
    return this.getByCode(pCode) || null
  }

  getByCode(code: string): ResolvedLocation | null {
    let info = code ? this._codeToFull.get(code) : undefined
    if (!info) {
      const cleanCode = String(code || '').replace(/\D/g, '')
      // จัดการกรณีรหัสไม่เต็ม (เช่น มาแค่ 1 หลัก)
      const padded = cleanCode.length % 2 !== 0 ? cleanCode.padStart(cleanCode.length + 1, '0') : cleanCode
      info = this._codeToFull.get(padded)
    }
    if (!info) return null

    // Dynamically sync English names from parent hierarchy (refreshes stale fallback names too)
    if (info.pCode && info.pCode !== info.aCode) {
      const parentPEn = this._codeToFull.get(info.pCode)?.pNameEn
      if (parentPEn) info.pNameEn = parentPEn
    }
    if (info.aCode && info.tCode) {
      const parentAEn = this._codeToFull.get(info.aCode)?.aNameEn
      if (parentAEn) info.aNameEn = parentAEn
    }
    return info
  }

  isReady() { return this._isReady }
}

export const locationResolver = new LocationResolver()
