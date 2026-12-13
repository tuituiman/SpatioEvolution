import { useCallback } from 'react'
import { useAppStore } from '../store/useAppStore'
import { th, type TranslationKey } from '../locales/th'
import { en } from '../locales/en'

const dictionaries = {
  th,
  en
}

export function useTranslation() {
  const language = useAppStore(state => state.language)
  const dict = dictionaries[language] || dictionaries.th

  const t = useCallback((key: TranslationKey, params?: Record<string, string | number>): string => {
    let val = dict[key] || th[key] || key
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        val = val.replace(new RegExp(`{${escaped}}`, 'g'), () => String(v))
      })
    }
    return val
  }, [dict])

  return { t, language }
}
