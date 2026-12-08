'use client'

import { useEffect, useState } from 'react'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Icon from '@/components/ui/icons'

type MaterialItem = {
  id: string
  title: string
  description: string | null
  materialType: 'pdf' | 'image' | 'video' | 'link'
  openUrl: string
}

const TYPE_LABELS: Record<MaterialItem['materialType'], string> = {
  pdf: 'PDF',
  image: '画像',
  video: '動画',
  link: 'リンク',
}

function typeIcon(type: MaterialItem['materialType']) {
  if (type === 'video') return 'video'
  if (type === 'image') return 'photo'
  if (type === 'pdf') return 'documentText'
  return 'share'
}

export function MaterialRow({ item, variant = 'default' }: { item: MaterialItem; variant?: 'default' | 'trainer' }) {
  if (variant === 'trainer') return (
    <a href={item.openUrl} target="_blank" rel="noreferrer" data-material-row
      className="flex min-h-16 items-start gap-3 py-4 text-text-primary transition-colors hover:bg-surface-overlay/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
        <Icon name={typeIcon(item.materialType) as any} size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[13px] font-medium leading-5 [overflow-wrap:anywhere]">{item.title}</span>
        <span className="mt-1 block text-[10px] leading-4 text-text-muted">{TYPE_LABELS[item.materialType]}</span>
        {item.description && <span className="mt-1 block break-words text-xs font-normal leading-5 text-text-secondary [overflow-wrap:anywhere]">{item.description}</span>}
      </span>
      <Icon name="chevronRight" size={14} className="mt-2 shrink-0 text-text-muted" />
    </a>
  )
  return (
    <a
      href={item.openUrl}
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-between gap-3 rounded-xl bg-surface-base px-3 py-3 active:scale-[0.99]"
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-overlay text-text-secondary">
          <Icon name={typeIcon(item.materialType) as any} size={18} />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-text-primary">{item.title}</div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className="shrink-0 rounded-full bg-surface-overlay px-2 py-0.5 text-xs text-text-secondary">
              {TYPE_LABELS[item.materialType]}
            </span>
            {item.description && (
              <span className="truncate text-xs text-text-muted">{item.description}</span>
            )}
          </div>
        </div>
      </div>
      <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
    </a>
  )
}

export default function MaterialsList({
  endpoint,
  limit,
  title = '資料',
  preview = false,
  onOpenAll,
  variant = 'default',
}: {
  endpoint: string
  limit?: number
  title?: string
  preview?: boolean
  onOpenAll?: () => void
  variant?: 'default' | 'trainer'
}) {
  const [items, setItems] = useState<MaterialItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    const fetchMaterials = async () => {
      setLoading(true)
      setError(false)
      try {
        const url = limit ? `${endpoint}${endpoint.includes('?') ? '&' : '?'}limit=${limit}` : endpoint
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) throw new Error('Failed to fetch materials')
        const data = await res.json()
        if (!cancelled) setItems(data.materials || [])
      } catch (error) {
        if (!cancelled) setError(true)
        console.error('Failed to fetch materials:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchMaterials()
    return () => { cancelled = true }
  }, [endpoint, limit, reloadKey])

  if (variant === 'trainer') return (
    <section aria-label="共有資料" data-trainer-materials>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-text-primary">共有資料</h2>
        {!loading && !error && <span className="text-xs tabular-nums text-text-muted">{items.length}件</span>}
      </div>
      <div className="border-y border-border-subtle">
        {loading ? <div role="status" className="flex items-center justify-center gap-2 py-10 text-xs text-text-muted"><Icon name="refresh" size={14} className="animate-spin" />読み込み中…</div>
          : error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 py-5"><p className="text-xs text-text-secondary">資料を取得できませんでした</p><Button type="button" variant="secondary" size="sm" onClick={() => setReloadKey(key => key + 1)} className="gap-1.5"><Icon name="refresh" size={14} />再読込</Button></div>
          : items.length === 0 ? <div className="flex flex-col items-center gap-3 py-10 text-xs text-text-muted"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-overlay"><Icon name="documentText" size={20} /></span><p>共有された資料はありません</p></div>
          : <div className="divide-y divide-border-subtle">{items.map(item => <MaterialRow key={item.id} item={item} variant="trainer" />)}</div>}
      </div>
    </section>
  )

  if (!loading && preview && items.length === 0) return null

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-left text-xl font-semibold text-text-primary">
          <span className="h-5 w-1 rounded-full bg-brand-500" />
          <span>{title}</span>
        </h2>
        {preview && items.length > 0 && onOpenAll && (
          <Button type="button" variant="ghost" size="sm" onClick={onOpenAll} className="px-2 text-text-secondary">
            すべて
            <Icon name="chevronRight" size={14} />
          </Button>
        )}
      </div>

      <Card padding="sm" className="!p-3">
        {loading ? (
          <div className="py-6 text-center text-xs text-text-muted">読み込み中...</div>
        ) : items.length === 0 ? (
          <div className="py-6 text-center text-sm text-text-muted">資料はありません</div>
        ) : (
          <div className="space-y-2">
            {items.map(item => (
              <MaterialRow key={item.id} item={item} />
            ))}
          </div>
        )}
      </Card>
    </section>
  )
}
