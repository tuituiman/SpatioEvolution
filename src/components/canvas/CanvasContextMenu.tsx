import React, { useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  MAX_EXPORT_CHARTS,
  MAX_EXPORT_LEGENDS,
  MAX_EXPORT_MAPS,
  MAX_EXPORT_TITLES,
  useAppStore,
} from '../../store/useAppStore'
import { Map, BarChart2, Type, List, Image as ImageIcon } from 'lucide-react'
import { useTranslation } from '../../hooks/useTranslation'

interface Props {
  x: number
  y: number
  onClose: () => void
}

const TYPE_CAPS: Record<'map' | 'chart' | 'title' | 'legend' | 'logo', number> = {
  map: MAX_EXPORT_MAPS,
  chart: MAX_EXPORT_CHARTS,
  legend: MAX_EXPORT_LEGENDS,
  title: MAX_EXPORT_TITLES,
  logo: Infinity,
}

export const CanvasContextMenu: React.FC<Props> = React.memo(({ x, y, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null)
  const { canvasWidgets, addCanvasWidget, notify } = useAppStore(useShallow(s => ({
    canvasWidgets: s.canvasWidgets,
    addCanvasWidget: s.addCanvasWidget,
    notify: s.notify,
  })))
  const { language } = useTranslation()

  // Close when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [onClose])

  const getCount = (type: 'map' | 'chart' | 'title' | 'legend' | 'logo') =>
    canvasWidgets.filter(w => w.type === type).length

  const handleAdd = (type: 'map' | 'chart' | 'title' | 'legend' | 'logo', label: string) => {
    if (getCount(type) >= TYPE_CAPS[type]) {
      onClose()
      return
    }
    addCanvasWidget(type)
    notify('success', language === 'th' ? `เพิ่ม ${label} แล้ว` : `Added ${label}`)
    onClose()
  }

  const isTh = language === 'th'

  const menuItems = [
    { type: 'map' as const, icon: Map, label: isTh ? 'แผนที่สถิติ (Map)' : 'Stat Map' },
    { type: 'chart' as const, icon: BarChart2, label: isTh ? 'กราฟ Epi-Curve' : 'Epi-Curve Chart' },
    { type: 'legend' as const, icon: List, label: isTh ? 'คำอธิบายสี (Legend)' : 'Legend' },
    { type: 'title' as const, icon: Type, label: isTh ? 'กล่องหัวข้อ (Title)' : 'Title Box' },
    { type: 'logo' as const, icon: ImageIcon, label: isTh ? 'โลโก้หน่วยงาน (Logo)' : 'Organization Logo' },
  ]

  // Prevent menu from going off-screen
  const safeX = Math.max(8, Math.min(x, window.innerWidth - 264))
  const safeY = Math.max(8, Math.min(y, window.innerHeight - 300))

  return (
    <div
      ref={menuRef}
      onClick={(e) => e.stopPropagation()}
      className="no-export fixed z-[9999] w-64 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden animate-fade-in"
      style={{ left: safeX, top: safeY }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}
    >
      <div className="bg-slate-800/80 px-4 py-2 border-b border-slate-700">
        <span className="text-[10px] font-bold text-slate-300 uppercase tracking-wider">{isTh ? 'เพิ่ม Object' : 'Add Object'}</span>
      </div>
      <div className="p-1.5 flex flex-col gap-0.5">
        {menuItems.map((item) => {
          const count = getCount(item.type)
          const cap = TYPE_CAPS[item.type]
          const isLimitReached = count >= cap
          return (
            <button
              key={item.type}
              disabled={isLimitReached}
              onClick={(e) => {
                e.stopPropagation()
                handleAdd(item.type, item.label)
              }}
              className="flex items-center justify-between gap-3 w-full px-3 py-2.5 text-left text-sm font-medium text-slate-300 hover:text-white hover:bg-indigo-600 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <item.icon size={16} className="opacity-70" />
                {item.label}
              </span>
              {Number.isFinite(cap) && (
                <span className="text-[10px] text-slate-400">
                  {count}/{cap}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
})
