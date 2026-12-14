import { useState, useEffect, useCallback, lazy, Suspense } from 'react'
import { Sidebar } from './components/layout/Sidebar'
import { Explorer }    from './pages/Explorer'
import { Settings }    from './pages/Settings'
import { locationResolver } from './data/locationResolver'
import { useAppStore } from './store/useAppStore'

const ExportStudio = lazy(() => import('./pages/ExportStudio').then(m => ({ default: m.ExportStudio })))

export type PageId = 'explorer' | 'export' | 'settings'

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('explorer')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const hydrateFromDB = useAppStore(s => s.hydrateFromDB)
  const theme = useAppStore(s => s.theme)
  const language = useAppStore(s => s.language)

  useEffect(() => {
    // โหลดข้อมูลพื้นที่จิ๋ว (จังหวัด/อำเภอ/ตำบล) ทันทีที่เข้าแอป
    locationResolver.init()
    ;(window as any).setActivePage = setActivePage

    // Restore ข้อมูลจาก IndexedDB (ป้องกันข้อมูลหายเมื่อ refresh)
    hydrateFromDB()

    // รับ event จาก persistence.ts เมื่อ storage quota เต็ม
    const handleStorageQuota = (e: Event) => {
      const detail = (e as CustomEvent).detail
      const isTh = useAppStore.getState().language === 'th'
      const msg = isTh
        ? (detail?.messageTh || detail?.message || '⚠️ พื้นที่จัดเก็บข้อมูลเต็ม')
        : (detail?.messageEn || '⚠️ Storage quota exceeded')
      useAppStore.getState().notify('error', msg)
    }
    window.addEventListener('spatio:storage-quota', handleStorageQuota)
    return () => {
      window.removeEventListener('spatio:storage-quota', handleStorageQuota)
      delete (window as any).setActivePage
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggleSidebar = useCallback(() => setSidebarCollapsed(p => !p), [])

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
    } else if (theme === 'light') {
      root.classList.remove('dark')
    } else {
      const mql = window.matchMedia('(prefers-color-scheme: dark)')
      const apply = () => {
        if (mql.matches) root.classList.add('dark')
        else root.classList.remove('dark')
      }
      apply()
      mql.addEventListener('change', apply)
      return () => mql.removeEventListener('change', apply)
    }
  }, [theme])

  return (
    <div className="flex h-full w-full bg-spatio-bg overflow-hidden">
      {/* Sidebar Navigation */}
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        collapsed={sidebarCollapsed}
        onToggle={handleToggleSidebar}
      />

      {/* Main Content Area — ไม่มี TopBar */}
      <main className="flex-1 overflow-hidden relative min-w-0">
        <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-sm font-semibold text-spatio-muted">{language === 'th' ? 'กำลังโหลด...' : 'Loading...'}</div>}>
          {/* Keep Explorer mounted for export so that map can be captured */}
          {(activePage === 'explorer' || activePage === 'export') && (
            <div className="w-full h-full relative">
              <Explorer isExportMode={activePage === 'export'} />
              {activePage === 'export' && <ExportStudio />}
            </div>
          )}
          {activePage === 'settings' && <Settings />}
        </Suspense>
      </main>
    </div>
  )
}
