'use client'

import { useEffect, useState, Suspense } from 'react'
import { useParams, useRouter } from 'next/navigation'
import CalendarView from '@/components/CalendarView'
import Button from '@/components/ui/Button'
import Icon from '@/components/ui/icons'
import ConsentGate from '@/components/ConsentGate'

interface Trainer {
  id: string
  name: string
  email: string
  storeId: string
  stores?: Array<{ id: string; name: string; calendarId?: string | null }>
}

export default function TrainerDashboardPage() {
  const params = useParams()
  const router = useRouter()
  const token = params?.token as string

  const [trainer, setTrainer] = useState<Trainer | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'month' | 'timeline'>('month')
  const [calendarKey, setCalendarKey] = useState(0)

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

  const handleBackToMonth = () => {
    setCalendarKey(prev => prev + 1)
    setViewMode('month')
  }

  return (
    <ConsentGate subjectType="trainer_staff" subjectId={trainer?.id}>
    <div className="min-h-screen bg-surface-base">
      {/* Top Navigation */}
      <header className="fixed left-0 right-0 top-0 z-50 h-14 border-b border-border-subtle bg-surface-raised/95 backdrop-blur-md">
        <div className="relative mx-auto grid h-full max-w-7xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3 sm:px-4">
          {/* Left: Spacer */}
          <div className="min-w-0">
            {viewMode === 'timeline' && (
              <Button
                type="button"
                variant="ghost"
                onClick={handleBackToMonth}
                aria-label="月表示に戻る"
                title="月表示に戻る"
                className="w-11 h-11 flex items-center justify-center p-0 text-text-secondary bg-transparent border-0 shadow-none transition-colors"
              >
                <Icon name="chevronLeft" size={26} />
              </Button>
            )}
          </div>

          <div className="min-w-0 max-w-[48vw] text-center">
            <h1 className="truncate text-base font-medium text-text-primary">担当予定</h1>
            <p className="truncate text-[10px] font-normal text-text-muted">{trainer.name}</p>
          </div>

          {/* Right: Account Pill */}
          <div className="z-10 flex min-w-0 justify-end">
            <Button type="button" variant="ghost" aria-label="予約を作成" title="予約を作成"
              onClick={() => router.push(`/admin/reservations/new?trainerToken=${encodeURIComponent(token)}&trainerId=${trainer.id}&storeId=${trainer.storeId}`)}
              className="flex h-11 w-11 items-center justify-center rounded-full p-0 text-brand-600">
              <Icon name="plus" size={24} />
            </Button>
          </div>
        </div>
      </header>

      <div className="w-full pt-[4.5rem] pb-28">
        {/* Calendar Content */}
        <Suspense fallback={<div className="p-8 text-center">読み込み中...</div>}>
          <CalendarView 
            key={calendarKey}
            onViewModeChange={setViewMode}
            onBackToMonth={handleBackToMonth}
            trainerToken={token}
            personalTrainerId={trainer.id}
          />
        </Suspense>
      </div>
    </div>
    </ConsentGate>
  )
}
