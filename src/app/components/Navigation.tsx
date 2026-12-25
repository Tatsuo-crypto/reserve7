'use client'

import { useSession, signOut } from 'next-auth/react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { getStoreDisplayName } from '@/lib/auth-utils'
import Link from 'next/link'
import { Suspense, useEffect, useState } from 'react'
import StoreSwitcher from './StoreSwitcher'
import Button from '@/components/ui/Button'
import Icon, { type IconName } from '@/components/ui/icons'

function NavigationContent() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [pageTitleOverride, setPageTitleOverride] = useState<string | null>(null)

  // Determine if we should show a back button instead of a menu button
  const isSubPage = pathname !== '/dashboard' && pathname !== '/admin/members' && pathname !== '/admin/analytics'
  const [isMenuOpen, setIsMenuOpen] = useState(false)

  // Helper to get only last name
  const formatName = (fullName: string | null | undefined, role: string | undefined) => {
    if (!fullName) return ''
    // Split by space (both half-width and full-width) and take the first part
    const lastName = fullName.split(/[\s　]+/)[0]
    if (role === 'ADMIN') return lastName
    if (role === 'TRAINER') return lastName
    if (role === 'MEMBER') return `${lastName}様`
    return lastName
  }

  const handleLogout = async () => {
    await signOut({ redirect: false })
    router.push('/')
  }

  useEffect(() => {
    setPageTitleOverride(null)
    const handleTitleOverride = (event: Event) => {
      const title = (event as CustomEvent<{ title?: string | null }>).detail?.title
      setPageTitleOverride(title || null)
    }
    window.addEventListener('reserve7:page-title', handleTitleOverride)
    return () => window.removeEventListener('reserve7:page-title', handleTitleOverride)
  }, [pathname])

  // Determine page title based on pathname and tab
  const getPageTitle = () => {
    const tab = searchParams.get('tab')
    
    // Member detail pages
    if (pathname?.startsWith('/admin/members/')) {
       if (/^\/admin\/members\/[^/]+$/.test(pathname)) {
         return '会員'
       }
       const name = searchParams.get('name')
       return name ? `${name}様` : '会員詳細'
    }

    if (pathname === '/dashboard') {
      if (tab === 'diet') return 'ダイエット管理'
      if (tab === 'sales') return '売上集計'
      if (tab === 'members') return '会員管理'
      if (tab === 'others') return 'その他設定'
      return '予約状況'
    }
    
    if (pathname?.startsWith('/admin/analytics')) return '売上集計'
    if (pathname?.startsWith('/admin/marketing')) return '集客'
    if (pathname?.startsWith('/admin/sales')) return '売上管理'
    if (pathname?.startsWith('/admin/payroll')) return '給与計算'
    if (pathname?.startsWith('/admin/karte')) return pageTitleOverride || 'カルテ'
    if (pathname?.startsWith('/admin/materials')) return '資料管理'
    if (pathname?.startsWith('/admin/mail-settings')) return '配信'
    if (pathname?.startsWith('/admin/calendar')) return '予約'
    if (pathname?.startsWith('/admin/reservations')) return '予約'
    if (pathname?.startsWith('/admin/diet-plan')) {
      // 会員選択中は「ダイエット詳細」という汎用ラベルではなく本人の名前を出す
      const name = searchParams.get('name')
      return name || 'ダイエット詳細'
    }
    if (pathname?.startsWith('/admin/members')) return '会員管理'
    if (pathname?.startsWith('/admin/trainers')) return 'トレーナー管理'
    if (pathname?.startsWith('/admin/stores')) return '店舗管理'
    if (pathname?.startsWith('/admin/shifts')) return 'シフト管理'
    if (pathname?.startsWith('/admin/online-lesson')) return 'オンライン管理'
    return 'T&J GYM'
  }

  const handleBack = () => {
    router.back()
  }

  const getActiveTab = () => {
    if (pathname?.startsWith('/admin/members')) return 'members'
    if (pathname?.startsWith('/admin/analytics')) return 'sales'
    return searchParams.get('tab') || (pathname === '/dashboard' ? 'home' : '')
  }

  const menuItems: { id: string, label: string, href: string, iconName: IconName }[] = [
    { id: 'sales', label: '売上', href: '/admin/analytics', iconName: 'chartBar' },
    { id: 'diet', label: 'ダイエット', href: '/dashboard?tab=diet', iconName: 'heart' },
    { id: 'home', label: '予約', href: `/dashboard?tab=home&_t=${Date.now()}`, iconName: 'calendar' },
    { id: 'members', label: '会員', href: '/admin/members', iconName: 'userGroup' },
    { id: 'others', label: 'その他', href: '/dashboard?tab=others', iconName: 'listMenu' },
  ]

  const activeTab = getActiveTab()

  // Don't show global navigation on client pages (they have their own headers)
  if (pathname && (pathname.startsWith('/client/') || pathname.startsWith('/trainer/') || (pathname === '/admin/reservations/new' && searchParams.get('trainerToken')))) {
    return null
  }

  return (
    <header className="fixed left-0 right-0 top-0 z-50 h-14 border-b border-border-subtle bg-surface-raised/95 backdrop-blur-md">
      <div className="relative mx-auto grid h-full max-w-7xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3 sm:px-4">
        {/* Left: Store Switcher or Back Button */}
        <div className="z-10 flex min-w-0 justify-start">
          {isSubPage ? (
            <Button
              type="button"
              variant="ghost"
              onClick={handleBack}
              className="w-11 h-11 flex items-center justify-center p-0 text-text-secondary bg-transparent border-0 shadow-none transition-colors hover:text-text-primary"
              aria-label="戻る"
            >
              <Icon name="chevronLeft" size={26} />
            </Button>
          ) : session?.user?.role === 'ADMIN' ? (
            <StoreSwitcher defaultStoreName={getStoreDisplayName(session.user.email)} />
          ) : null}
        </div>

        {/* Center: Dynamic Page Title */}
        <div className="flex min-w-0 max-w-[48vw] items-center justify-center">
          <h1 className="truncate text-xl font-normal text-text-primary">
            {getPageTitle()}
          </h1>
        </div>

        {/* Right: Menu / Account Pill */}
        <div className="z-10 relative flex min-w-0 justify-end">
          {session?.user?.role === 'ADMIN' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setIsMenuOpen((value) => !value)}
                className="w-11 h-11 flex items-center justify-center p-0 text-text-secondary bg-transparent border-0 shadow-none transition-colors hover:text-text-primary"
                aria-label="メニュー"
              >
                <Icon name="menu" size={22} />
              </Button>

              {isMenuOpen && (
                <div className="absolute right-0 top-12 w-52 overflow-hidden rounded-2xl border border-border-subtle bg-surface-raised shadow-xl animate-fadeIn">
                  <div className="py-1">
                    {menuItems.map((item) => {
                      const isActive = activeTab === item.id
                      return (
                        <Link
                          key={item.id}
                          href={item.href}
                          onClick={() => setIsMenuOpen(false)}
                          className={`flex items-center gap-3 px-4 py-3 text-sm font-normal transition-colors ${
                            isActive
                              ? 'bg-brand-500/10 text-brand-500'
                              : 'text-text-secondary hover:bg-surface-overlay hover:text-text-primary'
                          }`}
                        >
                          <Icon name={item.iconName} size={18} />
                          <span className="whitespace-nowrap">{item.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                  <div className="border-t border-border-subtle py-1">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setIsMenuOpen(false)
                        handleLogout()
                      }}
                      className="flex w-full items-center justify-start gap-3 rounded-none px-4 py-3 text-sm font-normal text-text-secondary hover:bg-surface-overlay hover:text-text-primary"
                    >
                      <Icon name="logout" size={18} />
                      <span className="whitespace-nowrap">ログアウト</span>
                    </Button>
                  </div>
                </div>
              )}
            </>
          ) : session?.user ? (
             <Button
               type="button"
               variant="ghost"
               onClick={handleLogout}
               className="min-w-0 max-w-full h-9 px-2.5 flex items-center gap-1 bg-surface-base rounded-full border-0 shadow-none transition-colors"
             >
               <span className="truncate text-xs font-normal text-text-secondary">
                 {formatName(session.user.name, session.user.role)}
               </span>
               <div className={`hidden shrink-0 px-2 py-0.5 rounded-full text-[11px] font-normal whitespace-nowrap sm:block ${
                 session.user.role === 'TRAINER' ? 'bg-brand-500 text-white' : 'bg-surface-overlay text-text-primary'
               }`}>
                 {session.user.role === 'TRAINER' ? 'トレーナー' : '会員'}
               </div>
             </Button>
          ) : null}
        </div>

      </div>
    </header>
  )
}

export default function Navigation() {
  return (
    <Suspense fallback={null}>
      <NavigationContent />
    </Suspense>
  )
}
