/**
 * dateParser.ts — Robust Multi-format Date Parser
 * SpatioEvolution Core Data Layer
 *
 * รองรับ: Excel serial, DD/MM/YYYY (BE+CE), YYYY-MM-DD, native Date
 * ✅ Pure functions — ไม่มี side effects
 */

export type DateMode = 'daily' | 'weekly' | 'weekly_epi' | 'monthly' | 'quarterly' | 'quarterly_fiscal' | 'yearly' | 'yearly_fiscal';

// ──────────────────────────────────────────
// System B.E. Calendar Detection & Core Helpers
// ──────────────────────────────────────────

/** ตรวจจับว่าเครื่องผู้ใช้ใช้ปฏิทิน พ.ศ. (Thai Buddhist Calendar) หรือไม่ */
export const isSystemBE = new Date(2000, 0, 1).getFullYear() === 2543;

/** ดึงปี ค.ศ. (C.E. Year) แบบเสถียร ไม่ขึ้นกับปฏิทินของเครื่อง */
export function getFullYearCE(d: Date): number {
  const yr = d.getFullYear();
  return isSystemBE ? yr - 543 : yr;
}

/** ตั้งค่าปี ค.ศ. (C.E. Year) ลงใน Date object ให้เสถียร */
export function setFullYearCE(d: Date, y: number): void {
  const year = isSystemBE ? y + 543 : y;
  d.setFullYear(year);
}

/** สร้าง Date object ใหม่ในระดับ Local Time โดยระบุปีเป็น ค.ศ. (C.E. Year) */
export function createDateCE(y: number, m: number, d: number): Date {
  const year = isSystemBE ? y + 543 : y;
  return new Date(year, m, d);
}

// ──────────────────────────────────────────
// Core Parser
// ──────────────────────────────────────────

/** แปลงทุก format → Date object (null ถ้าไม่ได้) */
export function parseDate(value: unknown, mode?: DateMode): Date | null {
  if (!value && value !== 0) return null;
  if (value instanceof Date) {
    const cloned = new Date(value.getTime());
    // ป้องกันปัญหาเลื่อนวันจากค่าทศนิยมปัดเศษของ Excel (เช่น 23:59:56 -> 00:00:00)
    // โดยปัดเศษเวลาไปยังนาทีที่ใกล้เคียงที่สุด
    const rounded = new Date(Math.round(cloned.getTime() / 60000) * 60000);
    return _validateDate(rounded);
  }
  if (typeof value === 'number') return _fromExcelSerial(value);

  const s = value.toString().trim();
  if (!s) return null;

  return (
    _tryExcelSerial(s) ??
    _tryYearStr(s) ??
    _tryISO(s) ??      // YYYY-MM-DD
    _tryCompact(s) ??  // YYYYMMDD (no separator, CE or BE)
    _tryMonthStr(s) ?? // YYYY-MM
    _tryThai(s) ??     // DD/MM/YYYY or DD-MM-YYYY (BE or CE)
    _tryWeekStr(s, mode) ??  // YYYY-W01 or BE-W01
    _tryNative(s)
  );
}

/** แปลง Date → key string ตาม mode */
export function toDateKey(date: Date, mode: DateMode): string {
  switch (mode) {
    case 'daily': return _localDateStr(date);
    case 'weekly': return calcISOWeek(date);
    case 'weekly_epi': return calcThaiEpiWeek(date).label;
    case 'monthly': return `${getFullYearCE(date)}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    case 'quarterly': return `${getFullYearCE(date)}-Q${Math.floor(date.getMonth() / 3) + 1}`;
    case 'quarterly_fiscal': {
      const m = date.getMonth();
      const fYear = (m >= 9) ? getFullYearCE(date) + 1 : getFullYearCE(date);
      let fQuarter = 1;
      if (m >= 0 && m <= 2) fQuarter = 2;
      else if (m >= 3 && m <= 5) fQuarter = 3;
      else if (m >= 6 && m <= 8) fQuarter = 4;
      else if (m >= 9 && m <= 11) fQuarter = 1;
      return `${fYear}-FQ${fQuarter}`;
    }
    case 'yearly': return `${getFullYearCE(date)}`;
    case 'yearly_fiscal': {
      const m = date.getMonth();
      const fYear = (m >= 9) ? getFullYearCE(date) + 1 : getFullYearCE(date);
      return `${fYear}-FY`;
    }
    default: return _localDateStr(date);
  }
}

/** แปลง raw value → date key ในครั้งเดียว */
export function parseToKey(value: unknown, mode: DateMode): string {
  const d = parseDate(value, mode);
  return d ? toDateKey(d, mode) : 'unknown';
}

// ──────────────────────────────────────────
// Thai Epi Week
// ──────────────────────────────────────────
export interface ThaiEpiWeekInfo {
  label: string;     // "2567-W12"
  yearBE: number;
  weekNum: number;
  startDate: Date;
}

export function calcThaiEpiWeek(date: Date, yearFormat: 'be' | 'ce' = 'be'): ThaiEpiWeekInfo {
  const d = new Date(date); d.setHours(0, 0, 0, 0);

  // Thailand DDC Epi Week (7-day full Sun–Sat): Week 1 starts on the Sunday containing Jan 1
  const _start = (y: number) => {
    const jan1 = createDateCE(y, 0, 1);
    const s = new Date(jan1);
    s.setDate(s.getDate() - jan1.getDay()); // Sunday on or before Jan 1
    return s;
  };

  const year = getFullYearCE(d);
  const startThis = _start(year);
  const startNext = _start(year + 1);

  let targetYear: number, targetStart: Date;
  if (d < startThis) { targetYear = year - 1; targetStart = _start(year - 1); }
  else if (d >= startNext) { targetYear = year + 1; targetStart = startNext; }
  else { targetYear = year; targetStart = startThis; }

  const weekNum = Math.floor(Math.round((d.getTime() - targetStart.getTime()) / 86400000) / 7) + 1;
  const displayYear = yearFormat === 'be' ? targetYear + 543 : targetYear;
  return {
    label: `${displayYear}-W${String(weekNum).padStart(2, '0')}`,
    yearBE: targetYear + 543,
    weekNum,
    startDate: targetStart,
  };
}

export function calcISOWeek(d: Date): string {
  const date = new Date(d); date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + 3 - (date.getDay() + 6) % 7);
  const w1 = createDateCE(getFullYearCE(date), 0, 4);
  const wn = 1 + Math.round(((date.getTime() - w1.getTime()) / 86400000 - 3 + (w1.getDay() + 6) % 7) / 7);
  return `${getFullYearCE(date)}-W${String(wn).padStart(2, '0')}`;
}

/** ISO Week key + label ปี พ.ศ. (ใช้แค่การแสดงผล, ไม่ใช้เป็น dict key) */
export function calcISOWeekBE(d: Date, yearFormat: 'be' | 'ce' = 'be'): string {
  const key = calcISOWeek(d);                 // e.g. "2024-W05"
  if (yearFormat === 'ce') return key;
  const [year, week] = key.split('-');
  return `${parseInt(year) + 543}-${week}`;   // e.g. "2567-W05"
}

// ──────────────────────────────────────────
// Date Range Helpers
// ──────────────────────────────────────────
export interface PeriodBucket {
  key: string;
  label: string;
  date: Date;
  labelMode?: DateMode | 'raw';
}

const MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MONTHS_FULL_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getPeriodLabel(date: Date, mode: DateMode, yearFormat: 'be' | 'ce' = 'be', language: 'th' | 'en' = 'th'): string {
  const year = yearFormat === 'be' ? getFullYearCE(date) + 543 : getFullYearCE(date);
  const monthsFull = language === 'en' ? MONTHS_FULL_EN : MONTHS_FULL;
  switch (mode) {
    case 'daily': return `${date.getDate()} ${monthsFull[date.getMonth()]} ${year}`;
    case 'weekly': return calcISOWeekBE(date, yearFormat);    // สัปดาห์ ISO ปี พ.ศ.
    case 'weekly_epi': return calcThaiEpiWeek(date, yearFormat).label;
    case 'monthly': return `${monthsFull[date.getMonth()]} ${year}`;
    case 'quarterly': {
      const q = Math.floor(date.getMonth() / 3) + 1;
      if (language === 'th') {
        const era = yearFormat === 'be' ? 'พ.ศ.' : 'ค.ศ.';
        return `ไตรมาสที่ ${q} ${era} ${year}`;
      } else {
        const era = yearFormat === 'be' ? 'B.E.' : 'C.E.';
        return `Q${q} ${era} ${year}`;
      }
    }
    case 'quarterly_fiscal': {
      const m = date.getMonth();
      const fYear = (m >= 9) ? getFullYearCE(date) + 1 : getFullYearCE(date);
      const displayYear = yearFormat === 'be' ? fYear + 543 : fYear;
      let fQuarter = 1;
      if (m >= 0 && m <= 2) fQuarter = 2;
      else if (m >= 3 && m <= 5) fQuarter = 3;
      else if (m >= 6 && m <= 8) fQuarter = 4;
      else if (m >= 9 && m <= 11) fQuarter = 1;
      if (language === 'th') {
        return `ไตรมาสที่ ${fQuarter} (ปีงบฯ ${displayYear})`;
      } else {
        return `Fiscal Q${fQuarter} (${displayYear})`;
      }
    }
    case 'yearly': {
      if (language === 'en') {
        return yearFormat === 'be' ? `B.E. ${year}` : `Year ${year}`;
      }
      return yearFormat === 'be' ? `ปี พ.ศ. ${year}` : `ปี ค.ศ. ${year}`;
    }
    case 'yearly_fiscal': {
      const m = date.getMonth();
      const fYear = (m >= 9) ? getFullYearCE(date) + 1 : getFullYearCE(date);
      const displayYear = yearFormat === 'be' ? fYear + 543 : fYear;
      if (language === 'th') {
        return `ปีงบประมาณ ${displayYear}`;
      } else {
        return `Fiscal Year ${displayYear}`;
      }
    }
  }
}

export function getWeekRange(date: Date, type: 'iso' | 'epi', language: 'th' | 'en' = 'th'): string {
  const start = new Date(date); start.setHours(0, 0, 0, 0);
  if (type === 'epi') {
    start.setDate(start.getDate() - start.getDay());
  } else {
    const day = start.getDay();
    start.setDate(start.getDate() - day + (day === 0 ? -6 : 1));
  }
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const monthsShort = language === 'en' ? MONTHS_SHORT_EN : MONTHS_SHORT;
  const fmt = (d: Date) => `${d.getDate()} ${monthsShort[d.getMonth()]}`;
  return `${fmt(start)} - ${fmt(end)}`;
}

/** สร้าง array ของ PeriodBucket ครบทุกช่วง (ไม่มีรู) */
export function generatePeriods(startDate: Date, endDate: Date, mode: DateMode, yearFormat: 'be' | 'ce' = 'be', language: 'th' | 'en' = 'th'): PeriodBucket[] {
  if (startDate.getTime() > endDate.getTime()) return [];
  const periods: PeriodBucket[] = [];
  const seen = new Set<string>();
  
  const current = new Date(startDate); current.setHours(0, 0, 0, 0);
  const end = new Date(endDate); end.setHours(23, 59, 59, 999);

  // Align dates to the start of their respective periods to ensure boundaries are inclusive
  if (mode === 'weekly') {
    const currentDay = current.getDay();
    current.setDate(current.getDate() - currentDay + (currentDay === 0 ? -6 : 1));

    const endDay = end.getDay();
    end.setDate(end.getDate() - endDay + (endDay === 0 ? -6 : 1));
  } else if (mode === 'weekly_epi') {
    const currentDay = current.getDay();
    current.setDate(current.getDate() - currentDay);

    const endDay = end.getDay();
    end.setDate(end.getDate() - endDay);
  } else if (mode === 'monthly') {
    current.setDate(1);
    end.setDate(1);
  } else if (mode === 'quarterly' || mode === 'quarterly_fiscal') {
    const currentQStart = Math.floor(current.getMonth() / 3) * 3;
    current.setMonth(currentQStart, 1);
    const endQStart = Math.floor(end.getMonth() / 3) * 3;
    end.setMonth(endQStart, 1);
  } else if (mode === 'yearly' || mode === 'yearly_fiscal') {
    if (mode === 'yearly_fiscal') {
      if (current.getMonth() >= 9) {
        current.setMonth(9, 1);
      } else {
        setFullYearCE(current, getFullYearCE(current) - 1);
        current.setMonth(9, 1);
      }
      if (end.getMonth() >= 9) {
        end.setMonth(9, 1);
      } else {
        setFullYearCE(end, getFullYearCE(end) - 1);
        end.setMonth(9, 1);
      }
    } else {
      current.setMonth(0, 1);
      end.setMonth(0, 1);
    }
  }

  current.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);

  while (current <= end) {
    const key = toDateKey(current, mode);
    if (!seen.has(key)) {
      periods.push({ key, label: getPeriodLabel(current, mode, yearFormat, language), date: new Date(current) });
      seen.add(key);
    }
    // ขยับ
    if (mode === 'daily') {
      current.setDate(current.getDate() + 1);
    } else if (mode === 'weekly' || mode === 'weekly_epi') {
      current.setDate(current.getDate() + 7);
    } else if (mode === 'monthly') {
      current.setMonth(current.getMonth() + 1);
      current.setDate(1);
    } else if (mode === 'quarterly' || mode === 'quarterly_fiscal') {
      current.setMonth(current.getMonth() + 3);
      current.setDate(1);
    } else if (mode === 'yearly') {
      setFullYearCE(current, getFullYearCE(current) + 1);
      current.setMonth(0, 1);
    } else if (mode === 'yearly_fiscal') {
      setFullYearCE(current, getFullYearCE(current) + 1);
      current.setMonth(9, 1);
    }
  }
  return periods;
}

// ──────────────────────────────────────────
// Internal Helpers
// ──────────────────────────────────────────
function _validateDate(d: Date): Date | null {
  if (isNaN(d.getTime())) return null;
  // เช็คและซ่อมเฉพาะถ้าค่าปีถูกบันทึกมาตรงๆ เป็น พ.ศ. (ในแบบ CE context)
  let ceYear = getFullYearCE(d);
  if (ceYear > 2400) {
    setFullYearCE(d, ceYear - 543);
    ceYear = getFullYearCE(d);
  }
  // ตรวจสอบและกรองปีที่กว้างเกินไป (เช่น พิมพ์ผิดเป็นปี 206 หรือ 2999)
  if (ceYear < 1900 || ceYear > 2100) {
    return null;
  }
  return d;
}

function _fromExcelSerial(n: number): Date | null {
  // ใช้ createDateCE แทน new Date เพื่อเลี่ยง timezone/calendar bug (ปัดเศษระดับนาทีก่อน floor ป้องกันค่าก่อนเที่ยงคืนเช่น 23:59:56 ถอยวันผิด)
  if (n > 20000) {
    const daysSinceEpoch = Math.floor(Math.round((n - 25569) * 1440) / 1440);
    return _validateDate(createDateCE(1970, 0, 1 + daysSinceEpoch));
  }
  if (Number.isInteger(n) && n >= 1900 && n <= 2100) return createDateCE(n, 0, 1);
  if (Number.isInteger(n) && n >= 2443 && n <= 2643) return createDateCE(n - 543, 0, 1); // Support B.E. numeric years (1900 to 2100 CE)
  return null;
}

function _tryExcelSerial(s: string): Date | null {
  if (/^\d{5}(?:\.\d+)?$/.test(s)) return _fromExcelSerial(parseFloat(s));
  return null;
}

/** YYYYMMDD — 8 หลักติดกัน ไม่มี separator รองรับทั้ง ค.ศ. และ พ.ศ. */
function _tryCompact(s: string): Date | null {
  if (!/^\d{8}$/.test(s)) return null;
  let y = parseInt(s.slice(0, 4));
  const mo = parseInt(s.slice(4, 6));
  const d  = parseInt(s.slice(6, 8));
  // กรองค่าเดือน/วันที่เป็นไปไม่ได้
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // แปลงปี พ.ศ. → ค.ศ. อัตโนมัติ
  if (y > 2400) y -= 543;
  const dt = createDateCE(y, mo - 1, d);
  if (getFullYearCE(dt) !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return _validateDate(dt);
}

function _tryYearStr(s: string): Date | null {
  const m = s.match(/^(\d{4})$/);
  if (!m) return null;
  let y = parseInt(m[1]);
  if (y > 2400) y -= 543;
  return _validateDate(createDateCE(y, 0, 1));
}

function _tryISO(s: string): Date | null {
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (!m) return null;
  let y = parseInt(m[1]);
  const mo = parseInt(m[2]);
  const day = parseInt(m[3]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  if (y > 2400) y -= 543;
  const dt = createDateCE(y, mo - 1, day);
  if (getFullYearCE(dt) !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== day) return null;
  return _validateDate(dt);
}

function _tryThai(s: string): Date | null {
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/);
  if (!m) return null;
  const day = parseInt(m[1]);
  const mo = parseInt(m[2]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  let y = parseInt(m[3]);
  if (y < 100) y += 2000;
  if (y > 2400) y -= 543;
  const dt = createDateCE(y, mo - 1, day);
  if (getFullYearCE(dt) !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== day) return null;
  return _validateDate(dt);
}

function _tryNative(s: string): Date | null {
  if (!/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(s)) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : _validateDate(d);
}

function _tryMonthStr(s: string): Date | null {
  const m = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (!m) return null;
  let y = parseInt(m[1]);
  const mo = parseInt(m[2]);
  if (mo < 1 || mo > 12) return null;
  if (y > 2400) y -= 543;
  return _validateDate(createDateCE(y, mo - 1, 1));
}

function _tryWeekStr(s: string, mode?: DateMode): Date | null {
  const m = s.match(/^(\d{4})[-_]W(\d{1,2})$/i) || s.match(/^W(\d{1,2})$/i);
  if (!m) return null;
  let y = getFullYearCE(new Date());
  let w: number;
  if (m.length === 3) {
    y = parseInt(m[1]);
    w = parseInt(m[2]);
  } else {
    w = parseInt(m[1]);
  }
  if (isNaN(w) || w < 1 || w > 53) return null;
  if (y > 2400) y -= 543;
  if (mode === 'weekly_epi') {
    const jan1 = createDateCE(y, 0, 1);
    const d = createDateCE(y, 0, 1 - jan1.getDay() + (w - 1) * 7);
    return _validateDate(d);
  }
  const d = createDateCE(y, 0, 4 + (w - 1) * 7);
  return _validateDate(d);
}

function _localDateStr(d: Date): string {
  return `${getFullYearCE(d)}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface WideTimeHeaderInfo {
  date: Date;
  labelMode: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'raw';
}

/**
 * ตรวจจับและแปลงชื่อคอลัมน์เวลาสำหรับ Wide Matrix อย่างเข้มงวด
 * ป้องกันไม่ให้คอลัมน์ข้อความทั่วไป (เช่น "หมายเหตุ", "Station 1") ถูกตีความเป็นวันที่
 */
export function parseWideTimeHeader(col: string, mode?: DateMode): WideTimeHeaderInfo | null {
  const s = String(col || '').trim();
  if (!s) return null;

  // กรณีหัวคอลัมน์มีวงเล็บต่อท้าย เช่น "2026-05-01 (W01)" หรือ "01/05/2026 (W18)"
  const parenMatch = s.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  const candidate = parenMatch ? parenMatch[1].trim() : s;
  const hasParenWeek = !!(parenMatch && /^W\d{1,2}$/i.test(parenMatch[2].trim()));

  const dayDate =
    _tryExcelSerial(candidate) ??
    _tryISO(candidate) ??
    _tryCompact(candidate) ??
    _tryThai(candidate);
  if (dayDate) {
    return { date: dayDate, labelMode: hasParenWeek ? 'weekly' : 'daily' };
  }

  const monthDate = _tryMonthStr(candidate);
  if (monthDate) {
    return { date: monthDate, labelMode: 'monthly' };
  }

  const yearDate = _tryYearStr(candidate);
  if (yearDate) {
    return { date: yearDate, labelMode: 'yearly' };
  }

  const weekDate = _tryWeekStr(s, mode) ?? (parenMatch ? _tryWeekStr(candidate, mode) : null);
  if (weekDate) {
    return { date: weekDate, labelMode: 'raw' };
  }

  return null;
}

export function isValidWideTimeHeader(col: string): boolean {
  return parseWideTimeHeader(col) !== null;
}
