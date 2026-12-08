'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import Button from '@/components/ui/Button'
import Icon from '@/components/ui/icons'
import { getReservationStore } from '@/lib/reservation-store'
import { fetchJsonCached } from '@/lib/client-fetch-cache'

export default function TrainerHeader({ title, subtitle, trainerToken, storeId, backHref, onBack, left, right }: {
  title: string
  subtitle?: string
  trainerToken?: string
  storeId?: string
  backHref?: string
  onBack?: () => void
  left?: ReactNode
  right?: ReactNode
}) {
  const [identity, setIdentity] = useState<{ name: string; storeId: string } | null>(null)
  useEffect(() => {
    if (!trainerToken) return
    let active = true
    fetchJsonCached(`/api/auth/trainer-token?token=${encodeURIComponent(trainerToken)}`)
      .then(data => { if (active) setIdentity(data.trainer) }).catch(() => undefined)
    return () => { active = false }
  }, [trainerToken])
  const name = subtitle || identity?.name
  const store = getReservationStore(storeId || identity?.storeId)
  const backClass = 'flex h-11 w-11 items-center justify-center rounded-full p-0 text-text-secondary'
  return <header className="fixed inset-x-0 top-0 z-50 h-14 border-b border-border-subtle bg-surface-raised/95 backdrop-blur-md">
    <div className="mx-auto grid h-full max-w-7xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3 sm:px-4">
      <div className="min-w-0">
        {onBack ? <Button unstyled type="button" onClick={onBack} aria-label="戻る" title="戻る" className={backClass}><Icon name="chevronLeft" size={16} /></Button>
          : backHref ? <Link href={backHref} aria-label="戻る" title="戻る" className={backClass}><Icon name="chevronLeft" size={16} /></Link> : left || (store && <span className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium ${store.badgeClass}`}><span className={`h-1.5 w-1.5 rounded-full ${store.dotClass}`} />{store.name}</span>)}
      </div>
      <div className="min-w-0 max-w-[44vw] text-center">
        <h1 className="truncate text-sm font-medium text-text-primary">{title}</h1>
      </div>
      <div className="flex min-w-0 justify-end">{right || (name && <span data-trainer-identity title={`${name.replace(/トレーナー$/, '')}トレーナー`} className="inline-flex h-8 min-w-0 items-center rounded-full border border-border-subtle bg-surface-base px-2.5 text-[11px] font-medium text-text-secondary"><span className="truncate">{name.replace(/トレーナー$/, '')}トレーナー</span></span>)}</div>
    </div>
  </header>
}
