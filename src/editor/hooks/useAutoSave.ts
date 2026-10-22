import { useEffect, useRef, useState, useCallback } from 'react'

export function useAutoSave(saveFn: () => void | Promise<void>, delay: number = 400) {
  const [isSaving, setIsSaving] = useState(false)
  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const saveFnRef = useRef(saveFn)
  saveFnRef.current = saveFn

  const flushSave = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setIsSaving(true)
    try {
      await saveFnRef.current()
    } finally {
      setIsSaving(false)
    }
  }, [])

  const triggerSave = useCallback(() => {
    setIsSaving(true)
    if (timerRef.current) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(async () => {
      timerRef.current = null
      try {
        await saveFnRef.current()
      } finally {
        setIsSaving(false)
      }
    }, delay)
  }, [delay])

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        saveFnRef.current()
      }
    }
  }, [])

  return { isSaving, triggerSave, flushSave }
}
