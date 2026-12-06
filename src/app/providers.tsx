'use client'

import { SessionProvider } from 'next-auth/react'
import { Suspense } from 'react'
import StoreTheme from './components/StoreTheme'

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchOnWindowFocus={false} refetchInterval={0}>
      <Suspense fallback={null}><StoreTheme /></Suspense>
      {children}
    </SessionProvider>
  )
}
