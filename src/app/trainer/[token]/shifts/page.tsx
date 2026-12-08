'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import TrainerShiftPage from '../TrainerShiftPage'
import TrainerHeader from '@/components/trainer/TrainerHeader'

export default function ShiftsPage() {
  const token = String(useParams()?.token || '')
  const [trainer, setTrainer] = useState<{ name: string; id: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/auth/trainer-token?token=${encodeURIComponent(token)}`, { signal: controller.signal })
      .then(async response => { if (response.ok) return response.json(); throw new Error('認証できませんでした') })
      .then(data => setTrainer(data.trainer)).catch(() => undefined)
    return () => controller.abort()
  }, [token])
  return <div className="min-h-screen bg-surface-base pb-28">
    <TrainerHeader title="シフト" subtitle={trainer?.name} trainerToken={token} />
    <main className="mx-auto max-w-3xl px-3 pt-[4.5rem] sm:px-4"><TrainerShiftPage token={token} trainerName={trainer?.name} /></main>
  </div>
}
