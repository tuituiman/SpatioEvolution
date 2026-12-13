import React, { useEffect, useRef } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { Map, BarChart2, Type, List, Image as ImageIcon } from 'lucide-react'
import { useTranslation } from '../../hooks/useTranslation'

interface Props {
  x: number
  y: number
  onClose: () => void
}

export const CanvasContextMenu: React.FC<Props> = ({ x, y, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null)
  const { canvasWidgets, addCanvasWidget, setSelectedWidgetId, notify } = useAppStore()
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

  const findExistingId = (type: 'map' | 'chart' | 'title' | 'legend' | 'logo') =>
    type === 'logo' ? undefined : canvasWidgets.find(w => w.type === type)?.id

  const handleAdd = (type: 'map' | 'chart' | 'title' | 'legend' | 'logo', label: string) => {
    const existingId = findExistingId(type)
    if (existingId) {
      setSelectedWidgetId(existingId)
      onClose()
      return
    }
    addCanvasWidget(type)
    notify('success', language === 'th' ? `เพิ่ม ${label} แล้ว` : `Added ${label}`)
    onClose()
  }

  const isTh = language === 'th'

  const menuItems = [
    { type: 'map' as const, icon: Map, label: isTh ? 'แผนที่สถิติ (Main Map)' : 'Main Map' },
    { type: 'chart' as const, icon: BarChart2, label: isTh ? 'กราฟ Epi-Curve' : 'Epi-Curve Chart' },
    { type: 'title' as const, icon: Type, label: isTh ? 'กล่องหัวข้อ (Title)' : 'Title Box' },
    { type: 'legend' as const, icon: List, label: isTh ? 'คำอธิบายสี (Legend)' : 'Legend' },
    { type: 'logo' as const, icon: ImageIcon, label: isTh ? 'โลโก้หน่วยงาน (Logo)' : 'Organization Logo' },

  ]

  // Prevent menu from going off-screen
  const safeX = Math.max(8, Math.min(x, window.innerWidth - 264))
  const safeY = Math.max(8, Math.min(y, window.innerHeight - 300))

  return (
    <div
      ref={menuRef}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-[9999] w-64 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden animate-fade-in"
      style={{ left: safeX, top: safeY }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}
    >
      <div className="bg-slate-800/80 px-4 py-2 border-b border-slate-700">
        <span className="text-[10px] font-bold text-slate-300 uppercase tracking-wider">{isTh ? 'เพิ่ม Object' : 'Add Object'}</span>
      </div>
      <div className="p-1.5 flex flex-col gap-0.5">
        {menuItems.map((item) => {
          const alreadyExists = item.type !== 'logo' && Boolean(findExistingId(item.type))
          return (
            <button
              key={item.type}
              disabled={alreadyExists}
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
              {alreadyExists && (
                <span className="text-[10px] text-slate-400">
                  {isTh ? 'มีแล้ว' : 'Added'}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
