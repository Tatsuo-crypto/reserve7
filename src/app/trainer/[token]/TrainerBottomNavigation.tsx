'use client'

import { useParams, usePathname } from 'next/navigation'
import { type IconName } from '@/components/ui/icons'
import { FloatingBottomNav, FloatingNavItem } from '@/components/ui/FloatingBottomNav'

type TrainerNavItem = {
  id: 'shifts' | 'reservations' | 'attendance' | 'members' | 'materials'
  label: string
  href: string
  iconName: IconName
}

export default function TrainerBottomNavigation() {
  const params = useParams()
  const pathname = usePathname()
  const token = params?.token as string | undefined

  if (!token) return null

  const basePath = `/trainer/${token}`
  const items: TrainerNavItem[] = [
    { id: 'shifts', label: 'シフト管理', href: `${basePath}/shifts`, iconName: 'clock' },
    { id: 'materials', label: '資料', href: `${basePath}/materials`, iconName: 'documentText' },
    { id: 'reservations', label: '担当予定', href: basePath, iconName: 'calendar' },
    { id: 'members', label: '会員', href: `${basePath}/members`, iconName: 'userGroup' },
    { id: 'attendance', label: '出勤', href: `${basePath}/attendance`, iconName: 'checkCircle' },
  ]

  return (
    <FloatingBottomNav label="トレーナーの下部メニュー">
        {items.map(item => {
          const isActive = item.id === 'reservations'
            ? pathname === basePath
            : pathname.startsWith(item.href)

          return <FloatingNavItem key={item.id} href={item.href} label={item.label} icon={item.iconName} active={isActive} />
        })}
    </FloatingBottomNav>
  )
}
