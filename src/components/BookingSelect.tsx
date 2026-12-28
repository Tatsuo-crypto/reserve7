import type { SelectHTMLAttributes } from 'react'
import Icon from './ui/icons'

// Safari の標準スタイルに高さを縮められないよう、見た目だけ共通化する。
export default function BookingSelect(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select {...props} className="block h-12 w-full min-w-0 appearance-none rounded-lg border border-border-strong bg-surface-raised pl-3 pr-8 focus:border-brand-500 focus:ring-2 focus:ring-brand-500" />
      <Icon name="chevronDown" size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" />
    </div>
  )
}
