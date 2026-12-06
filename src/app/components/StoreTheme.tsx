'use client'

import { useEffect, useState } from 'react'
import { useParams, usePathname, useSearchParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useStoreChange } from '@/hooks/useStoreChange'
import { fetchJsonCached } from '@/lib/client-fetch-cache'
import { getReservationStore } from '@/lib/reservation-store'

type StoreIdentity = { storeId?: string }
type TokenIdentity = { trainer?: StoreIdentity; user?: StoreIdentity }

export default function StoreTheme() {
  const pathname = usePathname()
  const params = useParams()
  const searchParams = useSearchParams()
  const { data: session } = useSession()
  const { currentStoreId } = useStoreChange()
  const routeToken = typeof params?.token === 'string' ? params.token : null
  const trainerToken = searchParams.get('trainerToken') || (/^\/(trainer|staff)\//.test(pathname) ? routeToken : null)
  const memberToken = pathname.startsWith('/client/') ? routeToken : null
  const identityUrl = trainerToken
    ? `/api/auth/trainer-token?token=${encodeURIComponent(trainerToken)}`
    : memberToken ? `/api/auth/token?token=${encodeURIComponent(memberToken)}` : null
  const [identity, setIdentity] = useState<{ url: string; storeId?: string } | null>(null)

  useEffect(() => {
    if (!identityUrl) return
    let cancelled = false
    fetchJsonCached<TokenIdentity>(identityUrl, undefined, 30_000)
      .then(data => {
        if (!cancelled) setIdentity({ url: identityUrl, storeId: data.trainer?.storeId || data.user?.storeId })
      })
      .catch(() => {
        if (!cancelled) setIdentity({ url: identityUrl })
      })
    return () => { cancelled = true }
  }, [identityUrl])

  const bookingStore = pathname === '/admin/reservations/new' ? getReservationStore(searchParams.get('storeId')) : null
  // Token pages belong to their viewer, not to an administrator's remembered store.
  const viewerStore = identityUrl
    ? getReservationStore(identity?.url === identityUrl ? identity.storeId : null)
    : getReservationStore(currentStoreId) || getReservationStore(session?.user?.email)
  const theme = (bookingStore || viewerStore)?.theme || 'green'

  useEffect(() => {
    document.documentElement.dataset.storeTheme = theme
    return () => { delete document.documentElement.dataset.storeTheme }
  }, [theme])

  return null
}
