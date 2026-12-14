/**
 * ingestWorker.ts — Web Worker: Excel Ingestion
 * ทำงานใน background thread — ไม่ block UI
 *
 * Messages IN:
 *   { type: 'LOAD', fileData: ArrayBuffer, fileName: string }
 *
 * Messages OUT:
 *   { type: 'PROGRESS', percent: number, msg: string }
 *   { type: 'DONE',     rows: Row[], columns: string[], fileName: string }
 *   { type: 'ERROR',    message: string }
 */

// SheetJS — import เป็น ES Module (รองรับ Vite module worker)
import * as XLSX from 'xlsx'
import { readCsvToWorkbook, repairRow } from '../data/encoding'
import { isValidWideTimeHeader } from '../data/dateParser'

// ──────────────────────────────────────────
// Column Auto-Detector
// ──────────────────────────────────────────
function detectColumns(columns: string[], rows: Record<string, unknown>[]): Record<string, string> {
  const mapping: Record<string, string> = {
    date: '', province: '', district: '', subdistrict: '', 
    lat: '', lng: '', value: '', color: ''
  }
  const patterns: Record<string, RegExp> = {
    province:    /รหัสจังหวัด|^(ชื่อจังหวัด|จังหวัด|จ\.|province|changwat|p_code|pcode|pv_code|admin_code_2)/i,
    district:    /รหัสอำเภอ|^(ชื่ออำเภอ|อำเภอ|เขต(?!สุขภาพ|ตรวจราชการ|พื้นที่)|อ\.|district|amphur|amphoe|a_code|acode|am_code|admin_code_4)/i,
    subdistrict: /รหัสตำบล|^(ชื่อตำบล|ตำบล|แขวง|ต\.|subdist|tambon|t_code|tcode|t_code_full|admin_code_6|admin_code$)/i,
    date:        /วัน|date|time/i,
    lat:         /^(lat|latitude|ละติจูด|พิกัด_y|พิกัดy|y|y_coord)$/i,
    lng:         /^(lon|lng|long|longitude|ลองจิจูด|พิกัด_x|พิกัดx|x|x_coord)$/i,
    color:       /^(สี|color|hex)$/i,
    value:       /จำนวน|ยอด|ราย|ผู้ป่วย|case|patient|value|count|total|ปริมาณ/i,
  }
  const valueExcludeRe = /(\bid\b|_id$|_no$|\bno\.?$|รหัส|เลขบัตร|รายชื่อ|รายละเอียด|ชื่อ|name|ที่อยู่|address|หมายเหตุ|note|remark|detail|วัน|date|time|สี|color|hex)/i

  // 1. ตรวจจากชื่อหัวตารางก่อน
  for (const col of columns) {
    for (const [key, re] of Object.entries(patterns)) {
      if (key === 'value' && valueExcludeRe.test(col)) continue
      if (!mapping[key] && re.test(col)) {
        mapping[key] = col
        break
      }
    }
  }

  // 2. ถ้ายังหาไม่เจอ หรือเพื่อความมั่นใจ ให้สุ่มตรวจข้อมูล (Value Sampling)
  if (rows.length > 0) {
    const sampleSize = Math.min(rows.length, 20)
    const samples = rows.slice(0, sampleSize)
    const mappedCols = new Set(Object.values(mapping).filter(Boolean))
    const codeOrAdminHint = /รหัส|code|admin|area|loc|จ\.|จังหวัด|prov|อ\.|อำเภอ|dist|ต\.|ตำบล|sub|tambon|amphoe|changwat/i

    for (const col of columns) {
      // ข้ามคอลัมน์ที่เดาได้จากชื่อไปแล้ว
      if (mappedCols.has(col) || !codeOrAdminHint.test(col)) continue

      let nonEmpty = 0, digits2 = 0, digits4 = 0, digits6 = 0

      samples.forEach(row => {
        const val = String(row[col] || '').trim()
        if (!val) return
        nonEmpty++
        if (/^\d{2}$/.test(val)) digits2++
        else if (/^\d{4}$/.test(val)) digits4++
        else if (/^\d{6}$/.test(val)) digits6++
      })

      if (nonEmpty === 0) continue

      // ถ้าเจอตัวเลขเยอะๆ ในคอลัมน์ที่ชื่อใกล้เคียง ให้เทน้ำหนักไปทางนั้น
      if (digits6 > nonEmpty * 0.5 && !mapping.subdistrict && /รหัส|code|admin|ต\.|ตำบล|sub|tambon|area|loc/i.test(col)) mapping.subdistrict = col
      else if (digits4 > nonEmpty * 0.5 && !mapping.district && /รหัส|code|admin|อ\.|อำเภอ|dist|amphoe|area|loc/i.test(col)) mapping.district = col
      else if (digits2 > nonEmpty * 0.5) {
        // เลข 2 หลักอาจจะเป็น จังหวัด อำเภอ หรือ ตำบล (แบบย่อย) ก็ได้
        if (!mapping.province && /จ\.|จังหวัด|prov|changwat/i.test(col)) mapping.province = col
        else if (!mapping.district && /อ\.|อำเภอ|dist|amphoe/i.test(col)) mapping.district = col
        else if (!mapping.subdistrict && /ต\.|ตำบล|sub|tambon/i.test(col)) mapping.subdistrict = col
      }
    }
  }

  return mapping
}

// ──────────────────────────────────────────
// Message Handler
// ──────────────────────────────────────────
self.onmessage = (e: MessageEvent) => {
  const { type, fileData, fileName, language } = e.data
  const isEn = language === 'en'

  if (type === 'LOAD') {
    try {
      self.postMessage({ type: 'PROGRESS', percent: 10, msg: isEn ? 'Reading file...' : 'กำลังอ่านไฟล์...' })

      let workbook: XLSX.WorkBook
      const bytes = new Uint8Array(fileData)

      if (fileName && fileName.toLowerCase().endsWith('.csv')) {
        workbook = readCsvToWorkbook(bytes, XLSX)
      } else {
        workbook = XLSX.read(bytes, { type: 'array', cellDates: true })
      }
      const sheet    = workbook.Sheets[workbook.SheetNames[0]]
      const rawRows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(sheet, { defval: '' })

      self.postMessage({ type: 'PROGRESS', percent: 40, msg: isEn ? `Repairing Thai text... (${rawRows.length} rows)` : `ซ่อมภาษาไทย... (${rawRows.length} แถว)` })

      // Repair Thai encoding in-place with precomputed clean column key map
      const total = rawRows.length
      const cleanKeyMap = new Map<string, string>()
      for (let i = 0; i < total; i++) {
        if (i % 2000 === 0) {
          const pct = 40 + Math.round((i / total) * 50)
          self.postMessage({ type: 'PROGRESS', percent: pct, msg: isEn ? `Repairing Thai text... ${i}/${total}` : `ซ่อมภาษาไทย... ${i}/${total}` })
        }
        rawRows[i] = repairRow(rawRows[i], cleanKeyMap)
      }

      const columns = rawRows.length > 0 ? Object.keys(rawRows[0]) : []
      const guessedMapping = detectColumns(columns, rawRows)
      const geoCols = new Set(
        [
          guessedMapping.province,
          guessedMapping.district,
          guessedMapping.subdistrict,
          guessedMapping.lat,
          guessedMapping.lng,
          guessedMapping.color,
          guessedMapping.value,
          guessedMapping.date,
        ].filter(Boolean)
      )
      const wideTimeColsCount = columns.filter(c => !geoCols.has(c) && isValidWideTimeHeader(c)).length

      self.postMessage({ type: 'PROGRESS', percent: 100, msg: isEn ? 'Done!' : 'เสร็จสิ้น!' })
      self.postMessage({
        type: 'DONE',
        rows: rawRows,
        columns,
        guessedMapping,
        fileName,
        rowCount: total,
        sheetNames: workbook.SheetNames || [],
        wideTimeColsCount,
      })

    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      self.postMessage({ type: 'ERROR', message: msg })
    }
  }
}

export {}   // make TypeScript treat as module
