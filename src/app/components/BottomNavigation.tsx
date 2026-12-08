'use client'

import React from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { type IconName } from '@/components/ui/icons'
import { FloatingBottomNav, FloatingNavItem } from '@/components/ui/FloatingBottomNav'
import useDietUpdates from '@/hooks/useDietUpdates'

const BottomNavigationContent = () => {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { data: session } = useSession()
  const { unreadCount: dietUnreadCount } = useDietUpdates(session?.user?.role === 'ADMIN')
  
  // 管理者以外、または会員用画面（/client/...）、トレーナー画面（/trainer/...）では表示しない
  if (
    session?.user?.role !== 'ADMIN' ||
    pathname.startsWith('/client') ||
    pathname.startsWith('/trainer') ||
    !!searchParams.get('trainerToken')
  ) return null;

  // AU-1: ダイエットタブから会員を開いている間は、下部ナビをその会員用のタブ
  // (体重/グラフ/ホーム/目標/カロリー設定)に差し替える。実体は /admin/diet-plan 側で
  // 描画するので、ここでは共通ナビを引っ込めるだけにする。
  if (pathname.startsWith('/admin/diet-plan') && searchParams.get('userId')) return null;

  // 現在のタブを取得
  let activeTab = searchParams.get('tab') || (pathname === '/dashboard' ? 'home' : '');
  if (pathname.startsWith('/admin/')) {
    activeTab = 'others';
    if (pathname.startsWith('/admin/members')) activeTab = 'members';
    if (['analytics', 'sales', 'payroll', 'capacity', 'demographics', 'business-report'].some(page => pathname.startsWith(`/admin/${page}`))) activeTab = 'sales';
    if (['karte', 'calendar', 'reservations'].some(page => pathname.startsWith(`/admin/${page}`))) activeTab = 'home';
    if (pathname.startsWith('/admin/diet-plan')) activeTab = 'diet';
  }
  if (pathname === '/reservations') activeTab = 'home';

  const navItems: { id: string, label: string, iconName: IconName }[] = [
    { id: 'sales', label: '売上', iconName: 'chartBar' },
    { id: 'diet', label: 'ダイエット', iconName: 'heart' },
    { id: 'home', label: '予約', iconName: 'calendar' },
    { id: 'members', label: '会員', iconName: 'userGroup' },
    { id: 'others', label: 'その他', iconName: 'listMenu' },
  ];

  return (
    <FloatingBottomNav label="管理者の下部メニュー">
        {navItems.map((item) => {
          // 遷移先URLの決定
          let href = `/dashboard?tab=${item.id}${item.id === 'home' ? `&_t=${Date.now()}` : ''}`;
          if (item.id === 'members') href = '/admin/members';
          if (item.id === 'sales') href = '/admin/analytics';

          const isActive = activeTab === item.id;

          return <FloatingNavItem key={item.id} href={href} label={item.label} icon={item.iconName} active={isActive} badge={item.id === 'diet' ? dietUnreadCount : 0} />;
        })}
    </FloatingBottomNav>
  );
}

const BottomNavigation = () => {
  return (
    <React.Suspense fallback={null}>
      <BottomNavigationContent />
    </React.Suspense>
  );
}

export default BottomNavigation;
