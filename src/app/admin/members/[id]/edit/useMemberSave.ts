import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache'

type Draft = { member: Record<string, unknown>; settings: string }

async function write(url: string, method: 'POST' | 'PATCH', body: string) {
  const response = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json' }, body,
    keepalive: body.length < 16000,
  })
  if (!response.ok) throw new Error('Save failed')
  const result = await response.json()
  if (result.success !== true && result.data?.success !== true) throw new Error('Save not confirmed')
}

// Serialize changes so a slow write or retry cannot overwrite a newer answer.
export function useMemberSave(draft: Draft | null, busy: boolean) {
  const router = useRouter()
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const latest = useRef<Draft | null>(null)
  const saved = useRef<Draft | null>(null)
  const pending = useRef<Promise<boolean> | null>(null)
  const waiting = useRef(false)

  const save = useCallback((): Promise<boolean> => {
    if (pending.current) return pending.current
    if (!saved.current || !latest.current || latest.current === saved.current) return Promise.resolve(true)
    setStatus('saving')
    const flush = async () => {
      let retried = false
      while (saved.current && latest.current && latest.current !== saved.current) {
        const next = latest.current
        const previous = saved.current
        const changes = Object.entries(next.member).filter(([key, value]) => value !== previous.member[key])
        try {
          if (changes.length) {
            await write('/api/admin/members', 'PATCH', JSON.stringify({
              memberId: next.member.memberId, ...Object.fromEntries(changes),
            }))
            saved.current = { member: next.member, settings: previous.settings }
            invalidateClientFetchCache('/api/admin/members')
          }
          if (next.settings !== previous.settings) {
            await write('/api/lifestyle/settings', 'POST', next.settings)
          }
          saved.current = next
          retried = false
        } catch {
          if (retried) {
            setStatus('error')
            return false
          }
          retried = true
          await new Promise(resolve => window.setTimeout(resolve, 700))
        }
      }
      setStatus('saved')
      return true
    }
    pending.current = flush().finally(() => { pending.current = null })
    return pending.current
  }, [])

  useEffect(() => {
    if (!draft) return
    latest.current = draft
    if (!saved.current) {
      saved.current = draft
      return
    }
    if (saved.current === draft) return
    setStatus('saving')
    const timer = window.setTimeout(save, 700)
    return () => window.clearTimeout(timer)
  }, [draft, save])

  // Body links, the fixed app header and bottom navigation all share this guard.
  useEffect(() => {
    const isDirty = () => latest.current !== saved.current || !!pending.current
    const guard = (event: MouseEvent) => {
      if (event.defaultPrevented || !(event.target instanceof Element) || event.button !== 0 ||
          event.metaKey || event.shiftKey || event.altKey || event.ctrlKey) return
      const link = event.target.closest('a[href]') as HTMLAnchorElement | null
      const back = event.target.closest('header button[aria-label="戻る"]')
      if (!back && (!link || link.target || link.origin !== window.location.origin)) return
      if (!busy && !isDirty() && !waiting.current) return
      event.preventDefault()
      event.stopPropagation()
      if (busy || waiting.current) return
      waiting.current = true
      void save().then(ok => {
        waiting.current = false
        if (!ok) return
        if (back) router.back()
        else if (link) router.push(link.pathname + link.search + link.hash)
      })
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!busy && !isDirty()) return
      event.preventDefault()
      event.returnValue = ''
      void save()
    }
    const onHidden = () => { if (document.hidden) void save() }
    document.addEventListener('click', guard, true)
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      document.removeEventListener('click', guard, true)
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [busy, router, save])

  useEffect(() => () => { void save() }, [save])
  return { status, save }
}
