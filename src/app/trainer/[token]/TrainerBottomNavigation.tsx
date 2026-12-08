'use client'

import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { type IconName } from '@/components/ui/icons'
import { FloatingBottomNav, FloatingNavItem } from '@/components/ui/FloatingBottomNav'

type TrainerNavItem = {
  id: 'shifts' | 'reservations' | 'attendance' | 'schedule' | 'materials'
  label: string
  href: string
  iconName: IconName
}

export default function TrainerBottomNavigation() {
  const params = useParams()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const token = params?.token as string | undefined

  if (!token) return null

  const basePath = `/trainer/${token}`
  const items: TrainerNavItem[] = [
    { id: 'shifts', label: 'シフト', href: `${basePath}/shifts`, iconName: 'clock' },
    { id: 'materials', label: '資料', href: `${basePath}/materials`, iconName: 'documentText' },
    { id: 'reservations', label: '店舗予約', href: basePath, iconName: 'calendar' },
    { id: 'schedule', label: '担当予定', href: `${basePath}?view=mine`, iconName: 'user' },
    { id: 'attendance', label: '出退勤', href: `${basePath}/attendance`, iconName: 'checkCircle' },
  ]

  return (
    <FloatingBottomNav label="トレーナーの下部メニュー">
        {items.map(item => {
          const isActive = item.id === 'reservations' || item.id === 'schedule'
            ? pathname === basePath && (searchParams.get('view') === 'mine') === (item.id === 'schedule')
            : pathname.startsWith(item.href)

          return <FloatingNavItem key={item.id} href={item.href} label={item.label} icon={item.iconName} active={isActive} />
        })}
    </FloatingBottomNav>
  )
}
