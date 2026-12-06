'use client'

import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'

export default function StaffReservationsPage() {
  const params = useParams()
  const router = useRouter()
  const token = params?.token as string

  useEffect(() => {
    if (token) router.replace(`/trainer/${encodeURIComponent(token)}`)
  }, [router, token])

  return (
    <div className="min-h-screen bg-surface-base flex items-center justify-center">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-600 mx-auto"></div>
        <p className="mt-4 text-text-secondary">読み込み中...</p>
      </div>
    </div>
  )
}
