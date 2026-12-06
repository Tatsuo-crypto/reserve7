import type { SelectHTMLAttributes } from 'react'
import Icon from './icons'

export default function FilterSelect({ className = '', children, disabled, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`group relative inline-flex h-11 min-w-0 items-center ${disabled ? 'opacity-50' : ''} ${className}`}>
      {/* The visible field is compact; the native control keeps a 44px touch target. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 inset-y-1.5 rounded-full border border-border-subtle bg-surface-raised transition-colors group-focus-within:border-brand-500/50 group-focus-within:ring-2 group-focus-within:ring-brand-500/15" />
      <select {...props} disabled={disabled} className="ui-filter-select relative block h-full w-full appearance-none rounded-full border-0 !bg-transparent pl-3 pr-8 font-normal text-text-secondary outline-none focus:outline-none disabled:cursor-not-allowed">
        {children}
      </select>
      <Icon name="chevronDown" size={12} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-muted" />
    </span>
  )
}
