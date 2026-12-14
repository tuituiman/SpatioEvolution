/**
 * encoding.ts - Utility for detecting and decoding text encodings (specifically for Thai CSV files)
 */
import { repairMojibake } from './thaiNormalizer'

export function detectEncoding(bytes: Uint8Array): string {
  // Check for UTF-8 BOM: 0xEF, 0xBB, 0xBF
  if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    return 'utf-8'
  }

  // Scan a sample of bytes for strict RFC-3629 UTF-8 sequences
  const sampleSize = Math.min(bytes.length, 100000)
  let isUtf8 = true
  let hasHighBit = false
  let thaiUtf8Count = 0
  let tisThaiTripleCount = 0
  let i = 0

  while (i < sampleSize) {
    const b1 = bytes[i]
    if (b1 < 0x80) {
      i++
      continue
    }

    hasHighBit = true

    // 2-byte sequence: 110xxxxx 10xxxxxx (0xC0..0xC1 are invalid overlong)
    if (b1 >= 0xC2 && b1 <= 0xDF) {
      if (i + 1 >= sampleSize) {
        if (sampleSize === bytes.length) isUtf8 = false
        break
      }
      const b2 = bytes[i + 1]
      if ((b2 & 0xC0) !== 0x80) {
        isUtf8 = false
        break
      }
      i += 2
    }
    // 3-byte sequence: 1110xxxx 10xxxxxx 10xxxxxx
    else if (b1 >= 0xE0 && b1 <= 0xEF) {
      if (i + 2 >= sampleSize) {
        if (sampleSize === bytes.length) isUtf8 = false
        break
      }
      const b2 = bytes[i + 1]
      const b3 = bytes[i + 2]
      if ((b2 & 0xC0) !== 0x80 || (b3 & 0xC0) !== 0x80) {
        isUtf8 = false
        break
      }
      // Reject overlong 3-byte (0xE0 < 0xA0) and UTF-16 surrogates (0xED >= 0xA0)
      if ((b1 === 0xE0 && b2 < 0xA0) || (b1 === 0xED && b2 >= 0xA0)) {
        isUtf8 = false
        break
      }
      if (b1 === 0xE0 && (b2 === 0xB8 || b2 === 0xB9)) {
        thaiUtf8Count++
      } else if (
        b1 >= 0xE0 && b1 <= 0xE4 &&
        b2 >= 0xA1 && b2 <= 0xFB &&
        b3 >= 0xA1 && b3 <= 0xFB
      ) {
        tisThaiTripleCount++
      }
      i += 3
    }
    // 4-byte sequence: 11110xxx 10xxxxxx 10xxxxxx 10xxxxxx (0xF5..0xFF invalid in RFC-3629)
    else if (b1 >= 0xF0 && b1 <= 0xF4) {
      if (i + 3 >= sampleSize) {
        if (sampleSize === bytes.length) isUtf8 = false
        break
      }
      const b2 = bytes[i + 1]
      const b3 = bytes[i + 2]
      const b4 = bytes[i + 3]
      if ((b2 & 0xC0) !== 0x80 || (b3 & 0xC0) !== 0x80 || (b4 & 0xC0) !== 0x80) {
        isUtf8 = false
        break
      }
      if ((b1 === 0xF0 && b2 < 0x90) || (b1 === 0xF4 && b2 > 0x8F)) {
        isUtf8 = false
        break
      }
      i += 4
    }
    else {
      isUtf8 = false
      break
    }
  }

  if (hasHighBit && isUtf8) {
    if (thaiUtf8Count === 0 && tisThaiTripleCount > 0) {
      return 'windows-874'
    }
    return 'utf-8'
  }
  if (hasHighBit) {
    // Has high-bit bytes but not valid UTF-8 -> assume Windows-874 (Thai legacy)
    return 'windows-874'
  }

  // Default to utf-8 if pure ASCII
  return 'utf-8'
}

export function readCsvToWorkbook(bytes: Uint8Array, XLSX: any): any {
  const encoding = detectEncoding(bytes)
  let cleanBytes = bytes
  if (encoding === 'utf-8' && bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    cleanBytes = bytes.subarray(3)
  }
  const decoded = new TextDecoder(encoding).decode(cleanBytes)
  return XLSX.read(decoded, { type: 'string', raw: true })
}

// ──────────────────────────────────────────
// Thai Mojibake & Unicode NFC Repair
// ──────────────────────────────────────────
export const repairThai = repairMojibake
// eslint-disable-next-line no-control-regex
const NON_ASCII_RE = /[^\x00-\x7F]/

function repairTextFast(val: string): string {
  if (!val || !NON_ASCII_RE.test(val)) return val
  return repairThai(val.normalize('NFC'))
}

export function repairRow(
  row: Record<string, unknown>,
  cleanKeyMap?: Map<string, string>
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k in row) {
    let cleanKey: string
    if (cleanKeyMap) {
      const cached = cleanKeyMap.get(k)
      if (cached !== undefined) {
        cleanKey = cached
      } else {
        cleanKey = repairTextFast(k.toString().trim())
        cleanKeyMap.set(k, cleanKey)
      }
    } else {
      cleanKey = repairTextFast(k.toString().trim())
    }
    const val = row[k]
    out[cleanKey] = typeof val === 'string' ? repairTextFast(val) : val
  }
  return out
}

export function repairRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const cleanKeyMap = new Map<string, string>()
  return rows.map(r => repairRow(r, cleanKeyMap))
}
