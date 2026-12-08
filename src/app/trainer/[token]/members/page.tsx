'use client'

import { useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'

export default function TrainerMembersPage() {
  const params = useParams()
  const router = useRouter()
  useEffect(() => {
    if (params?.token) router.replace(`/trainer/${encodeURIComponent(String(params.token))}`)
  }, [params?.token, router])
  return null
}
