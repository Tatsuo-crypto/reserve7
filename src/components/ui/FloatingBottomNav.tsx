'use client'

import Link from 'next/link'
import { type ReactNode } from 'react'
import Icon, { type IconName } from '@/components/ui/icons'

export function FloatingBottomNav({ label, children, single = false }: { label: string; children: ReactNode; single?: boolean }) {
    return <nav aria-label={label} data-bottom-nav className={`ui-bottom-dock${single ? ' ui-bottom-dock-single' : ''}`}>{children}</nav>
}

type ItemProps = {
    label: string
    icon: IconName
    active: boolean
    badge?: number
} & ({ href: string; onClick?: never } | { href?: never; onClick: () => void })

export function FloatingNavItem({ label, icon, active, badge = 0, href, onClick }: ItemProps) {
    const props = {
        className: `ui-dock-item${active ? ' ui-dock-item-active' : ''}`,
        'aria-current': active ? 'page' as const : undefined,
    }
    const content = <>
        <span className="ui-dock-icon"><Icon name={icon} size={24} />{badge > 0 && <span className="ui-dock-badge" aria-label={`未読${badge}件`}>{badge > 99 ? '99+' : badge}</span>}</span>
        <span className="ui-nav-label">{label}</span>
    </>
    return href !== undefined
        ? <Link href={href} {...props}>{content}</Link>
        : <button type="button" onClick={onClick} {...props}>{content}</button>
}
