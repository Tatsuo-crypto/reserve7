'use client'

import { useEffect, useRef, useState } from 'react'
import Icon from '@/components/ui/icons'
import { getReservationStore } from '@/lib/reservation-store'

export default function TrainerStoreMenu({ stores, value, onChange }: {
  stores: ReadonlyArray<{ id: string; name: string }>
  value: string
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = getReservationStore(value)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])

  return <div ref={root} className="relative flex min-h-11 items-center">
    <button ref={trigger} type="button" aria-label={`店舗を選択：${selected?.name || ''}`} aria-expanded={open} aria-controls="trainer-store-menu"
      onClick={() => setOpen(current => !current)}
      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 ${selected?.badgeClass || 'border-border-subtle text-text-secondary'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${selected?.dotClass || ''}`} />
      <span>{selected?.name || stores.find(store => store.id === value)?.name}</span>
      <Icon name="chevronDown" size={12} />
    </button>
    {open && <div id="trainer-store-menu" aria-label="店舗" className="absolute left-0 top-full z-50 min-w-32 rounded-[16px] border border-border-subtle bg-surface-raised p-1.5 shadow-lg">
      {stores.map(store => {
        const appearance = getReservationStore(store.id)
        return <button key={store.id} type="button" aria-pressed={value === store.id}
          className="flex min-h-11 w-full items-center gap-2 rounded-full px-3 text-left text-[11px] text-text-secondary hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
          onClick={() => { onChange(store.id); setOpen(false); trigger.current?.focus() }}>
          <span className={`h-1.5 w-1.5 rounded-full ${appearance?.dotClass || ''}`} />
          <span className="flex-1">{appearance?.name || store.name}</span>
          {value === store.id && <Icon name="check" size={12} />}
        </button>
      })}
    </div>}
  </div>
}
