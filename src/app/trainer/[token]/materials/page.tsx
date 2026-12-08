'use client'

import { useParams } from 'next/navigation'
import TrainerHeader from '@/components/trainer/TrainerHeader'
import MaterialsList from '@/components/materials/MaterialsList'

export default function TrainerMaterialsPage() {
  const params = useParams()
  const token = params?.token as string

  return (
    <div className="min-h-screen bg-surface-base pb-28">
      <TrainerHeader title="資料" trainerToken={token} />

      <main className="mx-auto max-w-lg px-3 pb-4 pt-[4.5rem] sm:px-4">
        <MaterialsList endpoint={`/api/trainer/materials?token=${encodeURIComponent(token)}`} />
      </main>
    </div>
  )
}
