'use client'

import { useEffect, useState, Suspense } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import CalendarView from '@/components/CalendarView'
import Icon from '@/components/ui/icons'
import ConsentGate from '@/components/ConsentGate'
import TrainerHeader from '@/components/trainer/TrainerHeader'
import TrainerStoreMenu from '@/components/trainer/TrainerStoreMenu'
import { RESERVATION_STORES } from '@/lib/reservation-store'

interface Trainer {
  id: string
  name: string
  email: string
  storeId: string
  stores?: Array<{ id: string; name: string; calendarId?: string | null }>
}

export default function TrainerDashboardPage() {
  const params = useParams()
  const searchParams = useSearchParams()
  const personalView = searchParams.get('view') === 'mine'
  const token = params?.token as string

  const [trainer, setTrainer] = useState<Trainer | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [calendarKey, setCalendarKey] = useState(0)
  const [selectedStoreId, setSelectedStoreId] = useState('')

  useEffect(() => {
    const fetchTrainer = async () => {
      try {
        setLoading(true)

        // Verify token and get trainer info
        const response = await fetch(`/api/auth/trainer-token?token=${token}`)
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}))
          setError(errorData.error || '無効なURLです')
          return
        }
        const data = await response.json()
        setTrainer(data.trainer)
        setSelectedStoreId(current => current || data.trainer.storeId)

      } catch (err) {
        console.error('Error fetching trainer:', err)
        setError('データを取得できませんでした。画面を再読み込みしてください。')
      } finally {
        setLoading(false)
      }
    }

    if (token) {
      fetchTrainer()
    }
  }, [token])

  if (loading) {
    return (
      <div className="min-h-screen bg-surface-base flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-600 mx-auto"></div>
          <p className="mt-4 text-text-secondary">読み込み中...</p>
        </div>
      </div>
    )
  }

  if (error || !trainer) {
    return (
      <div className="min-h-screen bg-surface-base flex items-center justify-center">
        <div className="text-center">
          <div className="mb-4 flex justify-center">
            <Icon name="warning" size={48} className="text-red-500" />
          </div>
          <h1 className="text-xl font-semibold text-text-primary mb-2">アクセスエラー</h1>
          <p className="text-text-secondary">{error || '無効なURLです'}</p>
        </div>
      </div>
    )
  }

  return (
    <ConsentGate subjectType="trainer_staff" subjectId={trainer?.id}>
    <div className="min-h-screen bg-surface-base">
      <TrainerHeader title={personalView ? '担当予定' : '店舗予約'} subtitle={trainer.name} storeId={trainer.storeId}
        left={!personalView && <TrainerStoreMenu stores={trainer.stores?.length ? trainer.stores : RESERVATION_STORES} value={selectedStoreId}
          onChange={id => { setSelectedStoreId(id); setCalendarKey(key => key + 1) }} />}
      />

      <div className="w-full pt-14 pb-28">
        {/* Calendar Content */}
        <Suspense fallback={<div className="p-8 text-center">読み込み中...</div>}>
          <CalendarView 
            key={`${personalView ? 'mine' : 'store'}:${selectedStoreId}:${calendarKey}`}
            trainerToken={token}
            personalTrainerId={personalView ? trainer.id : null}
            calendarStoreId={selectedStoreId || trainer.storeId}
            storeBookingView={!personalView}
            bookingTrainerId={trainer.id}
          />
        </Suspense>
      </div>
    </div>
    </ConsentGate>
  )
}
