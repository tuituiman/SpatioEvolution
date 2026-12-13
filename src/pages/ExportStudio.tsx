import React, { useState, useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../store/useAppStore'
import { useTranslation } from '../hooks/useTranslation'
import { WidgetInspectorPanel } from '../components/inspector/WidgetInspectorPanel'
import { exportMapAsImage, exportOnlyMapAsImage, exportTimelineAsVideo, type VideoFormat, type VideoResolution } from '../core/mapExporter'
import { updateBaseMapVisibility } from '../map/mapController'
import {
  Image as ImageIcon,
  Video as VideoIcon,
  Download,
  Loader2,
  ArrowLeft,
  CheckCircle2,
  Settings,
  X,
  Plus,
  Copy
} from 'lucide-react'

export function ExportStudio() {
  const {
    isWidgetInspectorOpen,
    setIsWidgetInspectorOpen,
    showBaseMap,
    setShowBaseMap,
    canvasSettings,
    setCanvasSettings,
    periods,
    notify,
    selectedWidgetId,
    loadCanvasTemplate,
    mapReady,
    currentStep,
    adminLevel,
  } = useAppStore(useShallow(s => ({
    isWidgetInspectorOpen: s.isWidgetInspectorOpen,
    setIsWidgetInspectorOpen: s.setIsWidgetInspectorOpen,
    showBaseMap: s.showBaseMap,
    setShowBaseMap: s.setShowBaseMap,
    canvasSettings: s.canvasSettings,
    setCanvasSettings: s.setCanvasSettings,
    periods: s.periods,
    notify: s.notify,
    selectedWidgetId: s.selectedWidgetId,
    loadCanvasTemplate: s.loadCanvasTemplate,
    mapReady: s.mapReady,
    currentStep: s.currentStep,
    adminLevel: s.adminLevel,
  })))
  const { t, language } = useTranslation()
  const isTh = language === 'th'

  // Image export resolution
  const [imgScale, setImgScale] = useState<number>(2) // Default 2x for HD
  const [isExportingImage, setIsExportingImage] = useState(false)
  const [imageExportSuccess, setImageExportSuccess] = useState(false)
  const [isExportingTransparent, setIsExportingTransparent] = useState(false)
  const [isCopyingTransparent, setIsCopyingTransparent] = useState(false)
  const [transparentExportSuccess, setTransparentExportSuccess] = useState(false)

  // Video export parameters
  const [videoResolution, setVideoResolution] = useState<VideoResolution>('1080p')
  const [startStepIndex, setStartStepIndex] = useState<number>(0)
  const [endStepIndex, setEndStepIndex] = useState<number>(periods.length > 0 ? periods.length - 1 : 0)
  const [localSpeedPreset, setLocalSpeedPreset] = useState<'slow' | 'normal' | 'fast' | 'very-fast'>('normal')
  const [videoFormat, setVideoFormat] = useState<VideoFormat>(() => (canvasSettings.transparentBg ? 'gif' : 'mp4'))
  const [videoTransparent, setVideoTransparent] = useState<boolean>(() => Boolean(canvasSettings.transparentBg))
  const [videoMapOnly, setVideoMapOnly] = useState<boolean>(false)
  const [isRecordingVideo, setIsRecordingVideo] = useState(false)
  const [videoProgress, setVideoProgress] = useState<{ current: number; total: number; phase: 'capture' | 'record' } | null>(null)
  const [videoExportSuccess, setVideoExportSuccess] = useState(false)
  const [lastSavedFormat, setLastSavedFormat] = useState<string>('')
  const videoAbortRef = useRef<AbortController | null>(null)
  const prevShowBaseMapRef = useRef<boolean | null>(null)

  useEffect(() => {
    return () => {
      videoAbortRef.current?.abort()
    }
  }, [])

  // Export Settings Panel State
  const [isExportPanelOpen, setIsExportPanelOpen] = useState(false)
  const [exportTab, setExportTab] = useState<'image' | 'video'>('image')
  const isAnyExporting = isExportingImage || isExportingTransparent || isCopyingTransparent || isRecordingVideo

  // Sync start/end step indices when periods change
  useEffect(() => {
    setStartStepIndex(0)
    setEndStepIndex(periods.length > 0 ? periods.length - 1 : 0)
  }, [periods])

  // Map visibility effect
  useEffect(() => {
    if (mapReady) {
      updateBaseMapVisibility(showBaseMap)
    }
  }, [mapReady, showBaseMap])

  // Sync videoTransparent default when canvas transparent mode toggles
  useEffect(() => {
    const isTrans = Boolean(canvasSettings.transparentBg)
    setVideoTransparent(isTrans)
    if (isTrans) {
      setVideoFormat(prev => (prev === 'mp4' ? 'gif' : prev))
    }
  }, [canvasSettings.transparentBg])

  // Default to empty canvas, user can click presets to load templates

  // Get FPS and step delays for speed presets
  const getSpeedSettings = (preset: 'slow' | 'normal' | 'fast' | 'very-fast') => {
    switch (preset) {
      case 'slow':
        return { stepDurationMs: 1200, fps: 1 }
      case 'fast':
        return { stepDurationMs: 500, fps: 3 }
      case 'very-fast':
        return { stepDurationMs: 300, fps: 5 }
      case 'normal':
      default:
        return { stepDurationMs: 800, fps: 2 }
    }
  }

  // Handle PNG image download
  const handleExportImage = async () => {
    setIsExportingImage(true)
    setImageExportSuccess(false)
    try {
      const activePeriod = periods.length > 0 ? periods[currentStep] : null
      const dataUrl = await exportMapAsImage('spatio-capture-area', imgScale, Boolean(canvasSettings.transparentBg))

      const link = document.createElement('a')
      link.download = `SpatioMap_${activePeriod ? activePeriod.label.replace(/\s+/g, '_') : 'Capture'}_${adminLevel}_${imgScale}x.png`
      link.href = dataUrl
      link.click()

      setImageExportSuccess(true)
      notify('success', isTh ? 'ดาวน์โหลดรูปแผนที่สำเร็จ!' : 'Map image downloaded!')
    } catch (err: any) {
      console.error(err)
      notify('error', isTh ? `ไม่สามารถส่งออกรูปแผนที่ได้: ${err.message || err}` : `Failed to export image: ${err.message || err}`)
    } finally {
      setIsExportingImage(false)
    }
  }

  // Handle PNG transparent image download (map only)
  const handleExportTransparentImage = async () => {
    setIsExportingTransparent(true)
    setTransparentExportSuccess(false)
    try {
      const activePeriod = periods.length > 0 ? periods[currentStep] : null
      const dataUrl = await exportOnlyMapAsImage(imgScale)

      const link = document.createElement('a')
      link.download = `SpatioMap_Only_${activePeriod ? activePeriod.label.replace(/\s+/g, '_') : 'Capture'}_${adminLevel}_${imgScale}x.png`
      link.href = dataUrl
      link.click()

      setTransparentExportSuccess(true)
      notify('success', isTh ? 'ดาวน์โหลดรูปแผนที่แบบไม่มีพื้นหลังสำเร็จ!' : 'Transparent map downloaded!')
    } catch (err: any) {
      console.error(err)
      notify('error', isTh ? `ไม่สามารถส่งออกแผนที่ได้: ${err.message || err}` : `Failed to export map: ${err.message || err}`)
    } finally {
      setIsExportingTransparent(false)
    }
  }

  // Handle PNG transparent image copy to clipboard
  const handleCopyTransparentImage = async () => {
    setIsCopyingTransparent(true)
    try {
      const dataUrl = await exportOnlyMapAsImage(imgScale)

      // แปลง base64 เป็น Blob โดยตรงเพื่อหลีกเลี่ยงนโยบายความปลอดภัย (CSP) หรือข้อจำกัดการ fetch ในเบราว์เซอร์
      const arr = dataUrl.split(',')
      const mimeMatch = arr[0].match(/:(.*?);/)
      const mime = mimeMatch ? mimeMatch[1] : 'image/png'
      const bstr = atob(arr[1])
      let n = bstr.length
      const u8arr = new Uint8Array(n)
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n)
      }
      const blob = new Blob([u8arr], { type: mime })

      await navigator.clipboard.write([
        new ClipboardItem({
          [blob.type]: blob
        })
      ])
      notify('success', isTh ? 'คัดลอกรูปแผนที่โปร่งใสไปยัง Clipboard สำเร็จ!' : 'Transparent map copied to clipboard!')
    } catch (err: any) {
      console.error(err)
      notify('error', isTh ? `ไม่สามารถคัดลอกรูปแผนที่ได้: ${err.message || err}` : `Failed to copy map image: ${err.message || err}`)
    } finally {
      setIsCopyingTransparent(false)
    }
  }

  // Handle Video timeline recording
  const handleExportVideo = async () => {
    const safeStart = Math.max(0, Math.min(startStepIndex, Math.max(0, periods.length - 1)))
    const safeEnd = Math.max(0, Math.min(endStepIndex, Math.max(0, periods.length - 1)))
    if (safeStart > safeEnd) {
      notify('error', isTh ? 'ช่วงเริ่มต้นต้องน้อยกว่าช่วงสิ้นสุด' : 'Start period must be before end period')
      return
    }

    const abortCtrl = new AbortController()
    videoAbortRef.current = abortCtrl
    setIsRecordingVideo(true)
    setVideoExportSuccess(false)

    const { stepDurationMs, fps } = getSpeedSettings(localSpeedPreset)
    const stepsToRecord = safeEnd - safeStart + 1
    setVideoProgress({ current: 0, total: stepsToRecord, phase: 'capture' })

    try {
      const { blob, filenameExtension } = await exportTimelineAsVideo({
        mapElementId: 'spatio-capture-area',
        fps,
        stepDurationMs,
        resolution: videoResolution,
        startStepIndex: safeStart,
        endStepIndex: safeEnd,
        transparent: videoTransparent,
        mapOnly: videoMapOnly,
        format: videoFormat,
        signal: abortCtrl.signal,
        onProgress: (current, total, phase) => {
          setVideoProgress({ current, total, phase })
        }
      })

      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const startLabel = periods[safeStart]?.label.replace(/\s+/g, '_') || 'Start'
      const endLabel = periods[safeEnd]?.label.replace(/\s+/g, '_') || 'End'
      const modeSuffix = `${videoMapOnly ? '_MapOnly' : ''}${videoTransparent ? '_Transparent' : ''}`
      link.download = `SpatioTimeline_${startLabel}_to_${endLabel}_${videoResolution}${modeSuffix}.${filenameExtension}`
      link.href = url
      link.click()

      setTimeout(() => URL.revokeObjectURL(url), 60_000)

      setLastSavedFormat(filenameExtension.toUpperCase())
      setVideoExportSuccess(true)
      notify('success', isTh ? `ดาวน์โหลดวิดีโอสำเร็จ (${filenameExtension.toUpperCase()})` : `Video downloaded (${filenameExtension.toUpperCase()})`)
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        notify('info', isTh ? 'ยกเลิกการบันทึกวิดีโอแล้ว' : 'Video export cancelled')
      } else {
        console.error(err)
        notify('error', isTh ? `ไม่สามารถบันทึกวิดีโอได้: ${err.message || err}` : `Failed to export video: ${err.message || err}`)
      }
    } finally {
      if (videoAbortRef.current === abortCtrl) {
        videoAbortRef.current = null
      }
      setIsRecordingVideo(false)
      setVideoProgress(null)
    }
  }

  const goBackToMap = () => {
    if ((window as any).setActivePage) {
      (window as any).setActivePage('explorer')
    }
  }

  return (
    <>
      {/* Top Left: Add Object Button */}
      <button
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          window.dispatchEvent(new CustomEvent('open-canvas-context-menu', {
            detail: { x: rect.left, y: rect.bottom + 10 }
          }))
        }}
        className="absolute top-4 left-4 z-[1300] bg-slate-900/80 backdrop-blur border border-slate-700 text-white p-2 rounded-lg shadow-lg hover:bg-slate-800 transition-colors flex items-center gap-2 font-bold text-sm cursor-pointer"
      >
        <Plus size={16} /> {isTh ? 'เพิ่ม Object' : 'Add Object'}
      </button>

      {/* Top Right: Export Panel Toggle */}
      <button
        onClick={() => setIsExportPanelOpen(!isExportPanelOpen)}
        className="absolute top-4 right-4 z-[1300] bg-indigo-600/90 backdrop-blur border border-indigo-500 text-white px-4 py-2 rounded-lg shadow-lg hover:bg-indigo-500 transition-colors flex items-center gap-2 font-bold text-sm cursor-pointer"
      >
        <Download size={16} /> Export
      </button>

      {/* Export Settings Floating Window */}
      {isExportPanelOpen && (
        <div className="absolute top-16 right-4 z-[1400] w-80 bg-slate-900/95 backdrop-blur-md border border-slate-700 rounded-xl shadow-2xl overflow-hidden font-sans text-slate-200 animate-fade-in">
          {/* Header */}
          <div className="p-3 bg-slate-800/80 border-b border-slate-700 flex items-center justify-between select-none">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Download size={16} className="text-indigo-400" />
              Export Settings
            </h3>
            <button
              onClick={() => setIsExportPanelOpen(false)}
              className="p-1 hover:bg-slate-700 rounded transition-colors text-slate-400 hover:text-white"
            >
              <X size={14} />
            </button>
          </div>

          {/* Content */}
          <div className="p-4 flex flex-col gap-4 max-h-[70vh] overflow-y-auto">
            {/* Presets Layout */}
            <div className="flex flex-col gap-1.5 border-b border-slate-800/60 pb-3">
              <span className="text-[11px] font-bold text-slate-400">
                {language === 'th' ? 'เทมเพลตกระดาน (Presets)' : 'Board Layout Presets'}
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  disabled={isAnyExporting}
                  onClick={() => loadCanvasTemplate('standard')}
                  className="px-1 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[10px] font-bold rounded-lg transition-colors border border-slate-700 cursor-pointer text-center text-slate-200"
                >
                  {t('studio_preset_standard')}
                </button>
                <button
                  disabled={isAnyExporting}
                  onClick={() => loadCanvasTemplate('split')}
                  className="px-1 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[10px] font-bold rounded-lg transition-colors border border-slate-700 cursor-pointer text-center text-slate-200"
                >
                  {t('studio_preset_split')}
                </button>
                <button
                  disabled={isAnyExporting}
                  onClick={() => loadCanvasTemplate('blank')}
                  className="px-1 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[10px] font-bold rounded-lg transition-colors border border-slate-700 cursor-pointer text-center text-slate-200"
                >
                  {t('studio_preset_blank')}
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex bg-slate-800 p-1 rounded-lg">
              <button
                disabled={isAnyExporting}
                className={`flex-1 flex items-center justify-center gap-2 py-1.5 text-xs font-bold rounded-md transition-colors disabled:opacity-50 ${exportTab === 'image' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                onClick={() => setExportTab('image')}
              >
                <ImageIcon size={14} /> {isTh ? 'รูปภาพ (Image)' : 'Image'}
              </button>
              <button
                disabled={isAnyExporting}
                className={`flex-1 flex items-center justify-center gap-2 py-1.5 text-xs font-bold rounded-md transition-colors disabled:opacity-50 ${exportTab === 'video' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                onClick={() => setExportTab('video')}
              >
                <VideoIcon size={14} /> {isTh ? 'วิดีโอ (Video)' : 'Video'}
              </button>
            </div>

            {exportTab === 'image' ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-slate-400">{isTh ? 'ความละเอียดรูปภาพ' : 'Image Resolution'}</span>
                  <select
                    value={imgScale}
                    disabled={isAnyExporting}
                    onChange={(e) => setImgScale(Number(e.target.value))}
                    className="bg-slate-800 border border-slate-700 text-slate-200 rounded px-2 py-1.5 text-sm disabled:opacity-50"
                  >
                    <option value={1}>1x (Standard)</option>
                    <option value={2}>2x (High Definition)</option>
                    <option value={3}>3x (Ultra HD - Print)</option>
                    <option value={4}>4x (Maximum Quality)</option>
                  </select>
                </div>

                <button
                  onClick={handleExportImage}
                  disabled={isAnyExporting}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-700 text-white font-bold rounded-lg text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isExportingImage ? <Loader2 size={16} className="animate-spin" /> : <ImageIcon size={16} />}
                  {isExportingImage
                    ? (isTh ? 'กำลังบันทึกภาพ...' : 'Saving image...')
                    : (isTh ? 'ดาวน์โหลดรูปภาพกระดาน' : 'Download Board Image')}
                </button>

                {imageExportSuccess && (
                  <div className="text-emerald-400 flex items-center justify-center gap-1.5 bg-emerald-500/10 px-3 py-2 rounded-lg border border-emerald-500/20 text-xs font-bold">
                    <CheckCircle2 size={14} />
                    {isTh ? 'บันทึกรูปภาพสำเร็จ!' : 'Image saved!'}
                  </div>
                )}

                {/* ส่วนการเซฟเฉพาะรูปแผนที่ + ป้ายกำกับแบบไม่มีพื้นหลัง */}
                <div className="flex flex-col gap-2 border-t border-slate-800/80 pt-3 mt-1">
                  <span className="text-[11px] font-bold text-slate-400">{isTh ? 'ส่งออกเฉพาะแผนที่ (ไม่มีพื้นหลัง)' : 'Export Map Only (Transparent)'}</span>
                  <div className="flex gap-2">
                    <button
                      onClick={handleExportTransparentImage}
                      disabled={isAnyExporting}
                      className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-700 border border-slate-700 text-slate-200 font-bold rounded-lg text-[11px] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      title={isTh ? 'ดาวน์โหลดเฉพาะรูปแผนที่ที่มีความโปร่งใสเป็นไฟล์ PNG' : 'Download transparent map as PNG'}
                    >
                      {isExportingTransparent ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} className="text-teal-400" />}
                      {isExportingTransparent ? (isTh ? 'บันทึก...' : 'Saving...') : (isTh ? 'ดาวน์โหลด PNG' : 'Download PNG')}
                    </button>
                    <button
                      onClick={handleCopyTransparentImage}
                      disabled={isAnyExporting}
                      className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-700 border border-slate-700 text-slate-200 font-bold rounded-lg text-[11px] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      title={isTh ? 'คัดลอกรูปแผนที่โปร่งใสไปยัง Clipboard เพื่อกดวางในโปรแกรมอื่นได้ทันที' : 'Copy transparent map image to clipboard'}
                    >
                      {isCopyingTransparent ? <Loader2 size={12} className="animate-spin" /> : <Copy size={12} className="text-blue-400" />}
                      {isCopyingTransparent ? (isTh ? 'คัดลอก...' : 'Copying...') : (isTh ? 'คัดลอกไปบอร์ด' : 'Copy Image')}
                    </button>
                  </div>
                  {transparentExportSuccess && (
                    <div className="text-emerald-400 flex items-center justify-center gap-1.5 bg-emerald-500/10 px-3 py-1.5 rounded-lg border border-emerald-500/20 text-[10px] font-bold text-center">
                      <CheckCircle2 size={12} />
                      {isTh ? 'บันทึกแผนที่โปร่งใสสำเร็จ!' : 'Transparent map saved!'}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-slate-400">{isTh ? 'ความละเอียดวิดีโอ' : 'Video Resolution'}</span>
                  <select
                    value={videoResolution}
                    onChange={(e) => setVideoResolution(e.target.value as VideoResolution)}
                    disabled={isRecordingVideo}
                    className="bg-slate-800 border border-slate-700 text-slate-200 rounded px-2 py-1.5 text-sm"
                  >
                    <option value="original">Original</option>
                    <option value="720p">720p HD</option>
                    <option value="1080p">1080p Full HD</option>
                    <option value="2k" disabled={videoFormat === 'gif'}>2K QHD</option>
                    <option value="4k" disabled={videoFormat === 'gif'}>4K Ultra HD</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-slate-400">{isTh ? 'ความเร็วการเล่นเฟรม' : 'Frame Speed'}</span>
                  <select
                    value={localSpeedPreset}
                    onChange={(e) => setLocalSpeedPreset(e.target.value as any)}
                    disabled={isRecordingVideo}
                    className="bg-slate-800 border border-slate-700 text-slate-200 rounded px-2 py-1.5 text-sm"
                  >
                    <option value="slow">{isTh ? '🐢 ช้า (1.2s/frame)' : '🐢 Slow (1.2s/frame)'}</option>
                    <option value="normal">{isTh ? '🚶 ปกติ (0.8s/frame)' : '🚶 Normal (0.8s/frame)'}</option>
                    <option value="fast">{isTh ? '🐇 เร็ว (0.5s/frame)' : '🐇 Fast (0.5s/frame)'}</option>
                    <option value="very-fast">{isTh ? '⚡ เร็วมาก (0.3s/frame)' : '⚡ Very Fast (0.3s/frame)'}</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-bold text-slate-400">{isTh ? 'เริ่มจากรอบเวลาที่' : 'From Period'}</span>
                    <select
                      value={startStepIndex}
                      onChange={(e) => {
                        const nextStart = Number(e.target.value)
                        setStartStepIndex(nextStart)
                        if (nextStart > endStepIndex) setEndStepIndex(nextStart)
                      }}
                      disabled={isRecordingVideo}
                      className="bg-slate-800 border border-slate-700 text-slate-200 rounded px-2 py-1.5 text-xs"
                    >
                      {periods.map((p, idx) => (
                        <option key={p.key} value={idx}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-bold text-slate-400">{isTh ? 'ถึงรอบเวลาที่' : 'To Period'}</span>
                    <select
                      value={endStepIndex}
                      onChange={(e) => setEndStepIndex(Number(e.target.value))}
                      disabled={isRecordingVideo}
                      className="bg-slate-800 border border-slate-700 text-slate-200 rounded px-2 py-1.5 text-xs"
                    >
                      {periods.map((p, idx) => (
                        <option key={p.key} value={idx} disabled={idx < startStepIndex}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Video Format Selector */}
                <div className="flex flex-col gap-1.5 border-t border-slate-800/80 pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-400">
                      {isTh ? 'รูปแบบไฟล์แอนิเมชัน' : 'Animation Format'}
                    </span>
                    {videoMapOnly && (!showBaseMap || videoTransparent) && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[9px] font-bold">
                        ⚡ Fast Vector Render
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1 bg-slate-800 p-1 rounded-lg">
                    {([
                      { id: 'mp4', th: 'MP4 (เร็ว)', en: 'MP4' },
                      { id: 'gif', th: videoTransparent ? 'GIF โปร่งใส' : 'GIF', en: videoTransparent ? 'GIF Alpha' : 'GIF' },
                      { id: 'webm', th: videoTransparent ? 'WebM Alpha' : 'WebM', en: videoTransparent ? 'WebM Alpha' : 'WebM' },
                    ] as const).map(fmt => (
                      <button
                        key={fmt.id}
                        type="button"
                        disabled={isRecordingVideo}
                        onClick={() => {
                          setVideoFormat(fmt.id)
                          if (fmt.id === 'mp4') {
                            setVideoTransparent(false)
                            setCanvasSettings({ transparentBg: false })
                            if (prevShowBaseMapRef.current !== null) {
                              setShowBaseMap(prevShowBaseMapRef.current)
                              updateBaseMapVisibility(prevShowBaseMapRef.current)
                              prevShowBaseMapRef.current = null
                            }
                          } else {
                            if (prevShowBaseMapRef.current === null) {
                              prevShowBaseMapRef.current = showBaseMap
                            }
                            setVideoTransparent(true)
                            setCanvasSettings({ transparentBg: true })
                            setShowBaseMap(false)
                            updateBaseMapVisibility(false)
                            if (fmt.id === 'gif' && (videoResolution === '2k' || videoResolution === '4k')) {
                              setVideoResolution('720p')
                            }
                          }
                        }}
                        className={`py-1 px-1 text-[10.5px] font-bold rounded transition-colors cursor-pointer ${
                          videoFormat === fmt.id ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {isTh ? fmt.th : fmt.en}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Video Scope: Full Board vs Map Only */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-slate-400">
                    {isTh ? 'ขอบเขตการส่งออก' : 'Video Capture Scope'}
                  </span>
                  <div className="flex bg-slate-800 p-1 rounded-lg">
                    <button
                      type="button"
                      disabled={isRecordingVideo}
                      onClick={() => setVideoMapOnly(false)}
                      className={`flex-1 py-1 text-[11px] font-bold rounded transition-colors cursor-pointer ${!videoMapOnly ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                    >
                      {isTh ? 'ทั้งกระดาน' : 'Full Board'}
                    </button>
                    <button
                      type="button"
                      disabled={isRecordingVideo}
                      onClick={() => setVideoMapOnly(true)}
                      className={`flex-1 py-1 text-[11px] font-bold rounded transition-colors cursor-pointer ${videoMapOnly ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                    >
                      {isTh ? 'เฉพาะแผนที่' : 'Map Only'}
                    </button>
                  </div>
                </div>

                {/* Transparent Output Toggle + Compatibility Info */}
                <div className="flex flex-col gap-2 bg-slate-800/50 border border-slate-700/70 rounded-lg p-2.5">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[11px] font-bold text-slate-200">
                      {isTh ? 'พื้นหลังโปร่งใส' : 'Transparent Background'}
                    </span>
                    <input
                      type="checkbox"
                      checked={videoTransparent}
                      disabled={isRecordingVideo}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setVideoTransparent(checked)
                        setCanvasSettings({ transparentBg: checked })
                        if (checked) {
                          if (prevShowBaseMapRef.current === null) {
                            prevShowBaseMapRef.current = showBaseMap
                          }
                          setShowBaseMap(false)
                          updateBaseMapVisibility(false)
                          const nextFmt = videoFormat === 'mp4' ? 'gif' : videoFormat
                          if (videoFormat === 'mp4') setVideoFormat('gif')
                          if (nextFmt === 'gif' && (videoResolution === '2k' || videoResolution === '4k')) {
                            setVideoResolution('720p')
                          }
                        } else if (prevShowBaseMapRef.current !== null) {
                          setShowBaseMap(prevShowBaseMapRef.current)
                          updateBaseMapVisibility(prevShowBaseMapRef.current)
                          prevShowBaseMapRef.current = null
                        }
                      }}
                      className="accent-teal-500 w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <p className="text-[10px] text-teal-300/90 leading-snug">
                    {videoFormat === 'gif'
                      ? (videoTransparent
                          ? (isTh
                              ? 'GIF โปร่งใส: ลากวางลง Canva, PowerPoint, Google Slides แล้วพื้นหลังทะลุทันที'
                              : 'Transparent GIF works directly in Canva, PowerPoint, and Google Slides.')
                          : (isTh
                              ? 'GIF (พื้นหลังทึบ): ใช้ความละเอียดไม่เกิน 1080p เพื่อความเสถียรของหน่วยความจำ'
                              : 'Opaque GIF: capped at 1080p for safe memory usage.'))
                      : videoFormat === 'webm'
                        ? (videoTransparent
                            ? (isTh
                                ? 'WebM (VP9/VP8 Alpha): โปร่งใส 8-bit สำหรับ Premiere, CapCut, DaVinci, OBS'
                                : 'WebM (VP9/VP8 Alpha): 8-bit alpha for Premiere, CapCut, DaVinci, OBS.')
                            : (isTh
                                ? 'WebM (พื้นหลังทึบ): เข้ารหัสวิดีโอ WebM พร้อมพื้นหลัง'
                                : 'Opaque WebM video encoding.'))
                        : (isTh
                            ? 'MP4 (WebCodecs H.264): ความละเอียดสูง คมชัด เร็วกว่าเวลาจริง 5–10 เท่า (ไม่รองรับพื้นโปร่งใส)'
                            : 'MP4 (WebCodecs H.264): Fast offline HD/4K video (opaque background).')}
                  </p>
                </div>

                {isRecordingVideo && videoProgress && (
                  <div className="bg-indigo-500/10 border border-indigo-500/20 p-3 rounded-lg flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-indigo-400">
                      <span className="flex items-center gap-1.5">
                        <Loader2 size={14} className="animate-spin text-indigo-500" />
                        {videoProgress.phase === 'capture' ? 'Capturing...' : 'Encoding...'}
                      </span>
                      <div className="flex items-center gap-2">
                        <span>{videoProgress.current} / {videoProgress.total}</span>
                        <button
                          type="button"
                          onClick={() => videoAbortRef.current?.abort()}
                          className="px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 text-red-300 text-[10px] font-bold transition-colors cursor-pointer"
                        >
                          {isTh ? 'ยกเลิก' : 'Cancel'}
                        </button>
                      </div>
                    </div>
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-500 transition-all duration-300"
                        style={{ width: `${(videoProgress.current / videoProgress.total) * 100}%` }}
                      />
                    </div>
                  </div>
                )}

                <button
                  onClick={handleExportVideo}
                  disabled={isAnyExporting || periods.length === 0}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-700 text-white font-bold rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <VideoIcon size={16} />
                  {t('studio_btn_video_export')}
                </button>

                {videoExportSuccess && (
                  <div className="text-emerald-400 flex items-center justify-center gap-1.5 bg-emerald-500/10 px-3 py-2 rounded-lg border border-emerald-500/20 text-xs font-bold">
                    <CheckCircle2 size={14} />
                    {isTh ? 'บันทึกวิดีโอสำเร็จ!' : 'Video saved!'}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Widget Inspector Panel Floating Window */}
      {isWidgetInspectorOpen && selectedWidgetId && (
        <div className="absolute top-16 left-4 z-[1400] w-80 bg-slate-900/95 backdrop-blur-md border border-slate-700 rounded-xl shadow-2xl overflow-hidden font-sans text-slate-200 animate-fade-in">
          {/* Header */}
          <div className="p-3 bg-slate-800/80 border-b border-slate-700 flex items-center justify-between select-none">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Settings size={16} className="text-blue-400" />
              {isTh ? 'ตั้งค่า Object (Inspector)' : 'Object Settings (Inspector)'}
            </h3>
            <button
              onClick={() => setIsWidgetInspectorOpen(false)}
              className="p-1 hover:bg-slate-700 rounded transition-colors text-slate-400 hover:text-white cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>

          {/* Inspector Content */}
          <div className="p-4 max-h-[75vh] overflow-y-auto">
            <WidgetInspectorPanel />
          </div>
        </div>
      )}
    </>
  )
}
