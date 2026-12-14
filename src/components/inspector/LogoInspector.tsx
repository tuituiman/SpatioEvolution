import React, { useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../store/useAppStore'
import type { LogoWidgetConfig, TitleWidgetConfig } from '../../store/useAppStore'
import { UploadCloud, Trash2 } from 'lucide-react'
import { useTranslation } from '../../hooks/useTranslation'

interface Props { widgetId: string }

const safeHex = (val: string, fallback = '#334155') => {
  const s = (val || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return fallback
}

export const LogoInspector: React.FC<Props> = ({ widgetId }) => {
  const { language } = useTranslation()
  const isTh = language === 'th'
  const { widgetConfig, setWidgetConfig, logoUrl, setLogoUrl, notify } = useAppStore(useShallow(s => ({
    widgetConfig: s.widgetConfigs[widgetId] as LogoWidgetConfig | undefined,
    setWidgetConfig: s.setWidgetConfig,
    logoUrl: s.logoUrl,
    setLogoUrl: s.setLogoUrl,
    notify: s.notify,
  })))
  const config = widgetConfig ?? ({} as LogoWidgetConfig)
  const activeLogoUrl = config.imageUrl !== undefined ? (config.imageUrl || null) : logoUrl
  const setC = (patch: Partial<LogoWidgetConfig>) => setWidgetConfig(widgetId, patch as any)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) { notify('error', isTh ? 'รองรับเฉพาะไฟล์รูปภาพ' : 'Only image files are supported'); return }
    const reader = new FileReader()
    reader.onload = ev => {
      if (!useAppStore.getState().canvasWidgets.some(w => w.id === widgetId)) return
      if (ev.target?.result) {
        const dataUrl = ev.target.result as string
        setC({ imageUrl: dataUrl })
        const st = useAppStore.getState()
        const logoWidgets = st.canvasWidgets.filter(w => w.type === 'logo')
        if (logoWidgets.length <= 1) {
          setLogoUrl(dataUrl)
        }
        notify('success', isTh ? 'อัปโหลดโลโก้เสร็จ!' : 'Logo uploaded!')
      }
    }
    reader.onerror = () => {
      notify('error', isTh ? 'ไม่สามารถอ่านไฟล์รูปภาพได้' : 'Failed to read image file')
    }
    reader.readAsDataURL(file)
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Upload */}
      <div className="bg-slate-950/30 border border-slate-800 p-3 rounded-xl space-y-3">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{isTh ? '🖼️ รูปโลโก้' : '🖼️ Logo Image'}</span>

        {activeLogoUrl ? (
          <div className="space-y-2">
            <div className="w-full h-24 rounded-lg overflow-hidden bg-slate-900 border border-slate-700 flex items-center justify-center">
              <img src={activeLogoUrl} alt="Logo preview"
                style={{ opacity: config.opacity ?? 1 }}
                className="w-full h-full object-contain" />
            </div>
            <div className="flex gap-2">
              <button onClick={() => fileRef.current?.click()}
                className="flex-1 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-300 hover:text-white text-[10px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all">
                <UploadCloud size={11} /> {isTh ? 'เปลี่ยนรูป' : 'Change'}
              </button>
              <button onClick={() => {
                setC({ imageUrl: '' })
                const st = useAppStore.getState()
                const otherUsesGlobalLogo = st.canvasWidgets.some(w => {
                  if (w.type === 'logo' && w.id !== widgetId) {
                    const cfg = st.widgetConfigs[w.id] as LogoWidgetConfig | undefined
                    return cfg?.imageUrl === undefined
                  }
                  if (w.type === 'title') {
                    const tCfg = st.widgetConfigs[w.id] as TitleWidgetConfig | undefined
                    return Boolean(tCfg?.showLogo)
                  }
                  return false
                })
                if (!otherUsesGlobalLogo) {
                  setLogoUrl(null)
                }
              }}
                className="py-1.5 px-3 bg-red-950/30 hover:bg-red-900/30 border border-red-900/50 rounded text-red-400 hover:text-red-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-all">
                <Trash2 size={11} /> {isTh ? 'ลบ' : 'Remove'}
              </button>
            </div>
          </div>
        ) : (
          <button onClick={() => fileRef.current?.click()}
            className="w-full py-6 border-2 border-dashed border-slate-700 hover:border-blue-500/60 rounded-xl flex flex-col items-center justify-center gap-2 text-slate-500 hover:text-blue-400 cursor-pointer transition-all">
            <UploadCloud size={20} />
            <span className="text-[10px] font-semibold">{isTh ? 'คลิกเพื่ออัปโหลดโลโก้' : 'Click to upload logo'}</span>
            <span className="text-[9px] opacity-60">PNG, JPG, SVG, WebP</span>
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/*" onChange={handleUpload} className="hidden" />
      </div>

      {/* Display Settings */}
      {activeLogoUrl && (
        <>
          <div className="bg-slate-950/30 border border-slate-800 p-3 rounded-xl space-y-3">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{isTh ? '⚙️ การแสดงผล' : '⚙️ Display'}</span>


            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความโปร่งใส:' : 'Opacity:'} {Math.round((config.opacity ?? 1) * 100)}%</label>
              <input type="range" min={10} max={100} value={Math.round((config.opacity ?? 1) * 100)}
                onChange={e => setC({ opacity: Number(e.target.value) / 100 })}
                className="w-full accent-blue-500 cursor-pointer" />
            </div>
          </div>

          <div className="bg-slate-950/30 border border-slate-800 p-3 rounded-xl space-y-3">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{isTh ? '🔲 ขอบรูป (Border)' : '🔲 Border'}</span>

            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความโค้งมน:' : 'Border Radius:'} {config.borderRadius ?? 0}px</label>
              <input type="range" min={0} max={64} value={config.borderRadius ?? 0}
                onChange={e => setC({ borderRadius: Number(e.target.value) })}
                className="w-full accent-blue-500 cursor-pointer" />
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'ความหนาเส้นขอบ:' : 'Border Width:'} {config.borderWidth ?? 0}px</label>
              <input type="range" min={0} max={12} value={config.borderWidth ?? 0}
                onChange={e => setC({ borderWidth: Number(e.target.value) })}
                className="w-full accent-blue-500 cursor-pointer" />
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[10px] font-semibold text-slate-400">{isTh ? 'สีขอบ:' : 'Border Color:'}</label>
              <input type="color" value={safeHex(config.borderColor || '#334155', '#334155')}
                onChange={e => setC({ borderColor: e.target.value })}
                className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent" />
            </div>
          </div>

        </>
      )}
    </div>
  )
}
