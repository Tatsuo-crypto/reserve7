'use client'

import { useState, useEffect, Suspense } from 'react'
import { useStoreChange } from '@/hooks/useStoreChange'
import { useSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import ErrorMessage from '@/components/ui/ErrorMessage'
import Button from '@/components/ui/Button'
import { Reservation } from '@/types/common'

// Helper function to calculate reservation sequence for a specific client
function getReservationSequence(targetReservation: any, allReservations: any[]): number {
  // Filter reservations for the same client and sort by date
  const clientReservations = allReservations
    .filter(r => r.client?.id === targetReservation.client?.id)
    .sort((a, b) => new Date(a.startTime || a.start_time).getTime() - new Date(b.startTime || b.start_time).getTime())

  // Find the index of the target reservation and add 1 (1-based indexing)
  const index = clientReservations.findIndex(r => r.id === targetReservation.id)
  return index >= 0 ? index + 1 : 1
}

function AdminReservationsContent() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const trainerToken = searchParams.get('trainerToken')
  const [reservations, setReservations] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [monthlyUsage, setMonthlyUsage] = useState<{ [key: string]: { currentCount: number, maxCount: number, planName: string } }>({})
  const [editingReservation, setEditingReservation] = useState<any | null>(null)
  const [showEditModal, setShowEditModal] = useState(false)
  const [editFormData, setEditFormData] = useState({
    title: '',
    startTime: '',
    endTime: '',
    notes: ''
  })
  const { count: storeChangeCount } = useStoreChange()

  // Check admin access
  useEffect(() => {
    if (status === 'loading') return
    
    // Allow if valid trainer token exists
    if (trainerToken) return

    if (status === 'unauthenticated') {
      router.push('/login')
      return
    }
    if (status === 'authenticated' && session?.user?.role !== 'ADMIN') {
      router.push('/reservations')
      return
    }
  }, [status, session, router, trainerToken])

  // Fetch reservations and monthly usage
  useEffect(() => {
    const fetchReservations = async () => {
      setLoading(true)
      try {
        // Fetch reservations from the 1st day of the previous month
        const now = new Date()
        const startParams = new Date(now.getFullYear(), now.getMonth() - 1, 1) // 1st of previous month
        
        const timestamp = new Date().getTime()
        const baseUrl = trainerToken 
          ? `/api/reservations?token=${trainerToken}&_t=${timestamp}`
          : `/api/reservations?_t=${timestamp}`
        
        const url = `${baseUrl}&start=${startParams.toISOString()}`
        
        const response = await fetch(url, { cache: 'no-store' })
        if (response.ok) {
          const result = await response.json()
          const reservationsData = result.data?.reservations || []
          setReservations(reservationsData)

          // Fetch monthly usage for unique clients in BATCH
          const clientIds = reservationsData
            .map((r: any) => r.client?.id)
            .filter((id: string) => id && id !== 'blocked' && id !== 'trial' && id !== 'guest')
          
          const uniqueClients = Array.from(new Set(clientIds)) as string[]

          if (uniqueClients.length > 0) {
            try {
                const batchUrl = trainerToken
                    ? `/api/reservations/batch-usage?token=${trainerToken}`
                    : `/api/reservations/batch-usage`
                
                const batchRes = await fetch(batchUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        clientIds: uniqueClients,
                        year: now.getFullYear(),
                        month: now.getMonth() + 1
                    })
                })

                if (batchRes.ok) {
                    const batchData = await batchRes.json()
                    setMonthlyUsage(batchData.data || {})
                }
            } catch (e) {
                console.error('Failed to fetch batch usage:', e)
            }
          } else {
            setMonthlyUsage({})
          }

        } else {
          const errorData = await response.json()
          setError(`予約データを取得できませんでした。${errorData.error || '画面を再読み込みしてください。'}`)
        }
      } catch (error) {
        console.error('Fetch Error:', error)
        setError('予約データを取得できませんでした。画面を再読み込みしてください。')
      } finally {
        setLoading(false)
      }
    }

    if ((status === 'authenticated' && session?.user?.role === 'ADMIN') || trainerToken) {
      fetchReservations()
    } else if (status === 'authenticated' && session?.user?.role !== 'ADMIN' && !trainerToken) {
      setLoading(false)
    }
  }, [session, status, storeChangeCount, trainerToken])

  const handleDeleteReservation = async (reservationId: string) => {
    console.log('🔴 [DEBUG] handleDeleteReservation called with ID:', reservationId);
    // alert(`[DEBUG] 削除処理開始\nID: ${reservationId}`);

    if (!confirm(reservations.find(r => r.id === reservationId)?.title === '研修' ? '研修を削除します。この操作は取り消せません。' : '予約をキャンセルしますか？履歴に残り、管理者はキャンセル済み一覧から復元できます。')) {
      console.log('🔴 [DEBUG] User cancelled');
      return;
    }

    console.log('🔴 [DEBUG] User confirmed deletion');

    try {
      const url = trainerToken
        ? `/api/reservations/${reservationId}?token=${trainerToken}`
        : `/api/reservations/${reservationId}`
      console.log('🔴 [DEBUG] Sending DELETE request to:', url);

      const response = await fetch(url, {
        method: 'DELETE',
        credentials: 'include'
      });

      console.log('🔴 [DEBUG] Response received:', {
        status: response.status,
        ok: response.ok,
        statusText: response.statusText
      });

      if (response.ok) {
        const result = await response.json();
        console.log('🔴 [DEBUG] Delete success:', result);
        alert('削除しました。');

        setReservations(prev => prev.filter(r => r.id !== reservationId));
        window.location.reload();
      } else {
        const errorData = await response.json();
        console.error('🔴 [DEBUG] Delete error response:', errorData);
        alert(`削除できませんでした。${errorData.error || 'もう一度お試しください。'}`);
      }
    } catch (error) {
      console.error('🔴 [DEBUG] Delete exception:', error);
      alert(`削除できませんでした。${error instanceof Error ? error.message : 'もう一度お試しください。'}`);
    }
  }

  // Handle reservation edit
  const handleEdit = (reservation: any) => {
    setEditingReservation(reservation)

    // Convert UTC time to local time for datetime-local input
    const startDate = new Date(reservation.startTime || reservation.start_time)
    const endDate = new Date(reservation.endTime || reservation.end_time)

    // Format as YYYY-MM-DDTHH:MM for datetime-local input
    const formatForInput = (date: Date) => {
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hours = String(date.getHours()).padStart(2, '0')
      const minutes = String(date.getMinutes()).padStart(2, '0')
      return `${year}-${month}-${day}T${hours}:${minutes}`
    }

    setEditFormData({
      title: reservation.title || '',
      startTime: formatForInput(startDate),
      endTime: formatForInput(endDate),
      notes: reservation.memo || reservation.notes || ''
    })
    setShowEditModal(true)
  }

  // Start time change handler to preserve duration
  const handleStartTimeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newStartTime = e.target.value
    
    if (editFormData.startTime && editFormData.endTime && newStartTime) {
      const currentStart = new Date(editFormData.startTime)
      const currentEnd = new Date(editFormData.endTime)
      const newStart = new Date(newStartTime)
      
      if (!isNaN(currentStart.getTime()) && !isNaN(currentEnd.getTime()) && !isNaN(newStart.getTime())) {
        const duration = currentEnd.getTime() - currentStart.getTime()
        const newEnd = new Date(newStart.getTime() + duration)
        
        // Format new end time as YYYY-MM-DDThh:mm
        const year = newEnd.getFullYear()
        const month = String(newEnd.getMonth() + 1).padStart(2, '0')
        const day = String(newEnd.getDate()).padStart(2, '0')
        const hours = String(newEnd.getHours()).padStart(2, '0')
        const minutes = String(newEnd.getMinutes()).padStart(2, '0')
        const newEndTime = `${year}-${month}-${day}T${hours}:${minutes}`
        
        setEditFormData(prev => ({
          ...prev,
          startTime: newStartTime,
          endTime: newEndTime
        }))
        return
      }
    }
    
    setEditFormData(prev => ({ ...prev, startTime: newStartTime }))
  }

  // Handle edit form submission
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingReservation) return

    try {
      const url = trainerToken
        ? `/api/reservations/${editingReservation.id}?token=${trainerToken}`
        : `/api/reservations/${editingReservation.id}`

      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          title: editFormData.title,
          startTime: new Date(editFormData.startTime).toISOString(),
          endTime: new Date(editFormData.endTime).toISOString(),
          notes: editFormData.notes
        })
      })

      if (response.ok) {
        // Update the reservation in the list
        setReservations(prev => prev.map(r =>
          r.id === editingReservation.id
            ? {
              ...r,
              title: editFormData.title,
              startTime: new Date(editFormData.startTime).toISOString(),
              endTime: new Date(editFormData.endTime).toISOString(),
              notes: editFormData.notes,
              memo: editFormData.notes
            }
            : r
        ))
        setShowEditModal(false)
        setEditingReservation(null)
        alert('予約を更新しました。')
      } else {
        const data = await response.json()
        alert(data.error || '予約を更新できませんでした。もう一度お試しください。')
      }
    } catch (error) {
      console.error('Update error:', error)
      alert('予約を更新できませんでした。もう一度お試しください。')
    }
  }

  const formatDate = (dateString?: string) => {
    if (!dateString) return ''
    const date = new Date(dateString)
    const year = date.getFullYear()
    const month = date.getMonth() + 1
    const day = date.getDate()
    const dayNames = ['日', '月', '火', '水', '木', '金', '土']
    const dayOfWeek = dayNames[date.getDay()]
    return `${year}年${month}月${day}日（${dayOfWeek}）`
  }

  const formatTime = (timeString?: string) => {
    if (!timeString) return ''
    try {
      const date = new Date(timeString)
      return date.toLocaleTimeString('ja-JP', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      })
    } catch (error) {
      // Fallback to slice method if date parsing fails
      return timeString.slice(0, 5)
    }
  }

  // Calculate monthly reservation count up to this reservation for a client
  const getMonthlyCount = (reservation: any, allReservations: any[]) => {
    if (reservation?.client?.id === 'blocked') return '-'
    const resDate = new Date(reservation.startTime || reservation.start_time)
    const month = resDate.getMonth()
    const year = resDate.getFullYear()
    const clientId = reservation.client?.id

    const clientReservationsInMonth = allReservations
      .filter(r => {
        const d = new Date(r.startTime || r.start_time)
        return r.client?.id === clientId && d.getMonth() === month && d.getFullYear() === year && d <= resDate
      })
      .sort((a, b) => new Date(a.startTime || a.start_time).getTime() - new Date(b.startTime || b.start_time).getTime())

    return clientReservationsInMonth.length
  }

  const isPastReservation = (startTime?: string, endTime?: string) => {
    if (!endTime) return false
    const reservationDateTime = new Date(endTime)
    return reservationDateTime < new Date()
  }

  // Loading states
  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" />
        <span className="ml-3 text-sm font-semibold">認証状態を確認中...</span>
      </div>
    )
  }

  if (status === 'unauthenticated') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" />
        <span className="ml-3 text-sm font-semibold">ログインページにリダイレクト中...</span>
      </div>
    )
  }

  if (status === 'authenticated' && session?.user?.role !== 'ADMIN') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" />
        <span className="ml-3 text-sm font-semibold">予約ページにリダイレクト中...</span>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" />
        <span className="ml-3 text-sm font-semibold">予約データを読み込み中...</span>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-surface-base py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-6">
          <div className="flex items-center justify-center">
            <div className="text-center">
              <h1 className="text-xl font-semibold text-text-primary">予約</h1>
              <p className="mt-1 text-sm text-text-secondary">予約のステータス管理</p>
            </div>
          </div>
        </div>

        {/* Action Button */}
        <div className="mb-6 flex justify-center">
          <Link
            href={trainerToken ? `/admin/reservations/new?trainerToken=${trainerToken}` : '/admin/reservations/new'}
            className="bg-brand-500 text-white px-4 py-2 rounded-lg hover:bg-brand-600 transition-colors"
          >
            新規予約作成
          </Link>
        </div>

        {error && (
          <ErrorMessage message={error} className="mb-6" />
        )}

        {/* Reservations Table */}
        <div className="bg-surface-raised shadow overflow-hidden sm:rounded-lg">
          <div className="px-4 py-5 sm:p-6">
            <div className="overflow-x-auto">
              <table className="min-w-max divide-y divide-gray-200">
                <thead className="bg-gradient-to-r from-brand-50 to-brand-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-normal text-text-secondary uppercase tracking-wider min-w-[120px] border-r border-border-subtle">
                      日付
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-normal text-text-secondary uppercase tracking-wider min-w-[140px] border-r border-border-subtle">
                      時間
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-normal text-text-secondary uppercase tracking-wider min-w-[150px] border-r border-border-subtle">
                      会員名
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-normal text-text-secondary uppercase tracking-wider min-w-[120px] border-r border-border-subtle">
                      回数
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-normal text-text-secondary uppercase tracking-wider min-w-[150px] border-r border-border-subtle">
                      メモ
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-normal text-text-secondary uppercase tracking-wider min-w-[120px]">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-surface-raised divide-y divide-gray-200">
                  {reservations.map((reservation) => (
                    <tr
                      key={reservation.id}
                      className={isPastReservation(reservation.startTime || reservation.start_time, reservation.endTime || reservation.end_time)
                        ? 'bg-surface-base text-text-secondary'
                        : ''
                      }
                    >
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-normal min-w-[120px] border-r border-border-subtle">
                        <div className="bg-brand-500/15 text-brand-600 px-2 py-1 rounded-lg text-center">
                          {formatDate(reservation.startTime || reservation.start_time)}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm min-w-[140px] border-r border-border-subtle">
                        <div className="bg-surface-base text-text-primary px-2 py-1 rounded-lg text-center">
                          {formatTime(reservation.startTime || reservation.start_time)} - {formatTime(reservation.endTime || reservation.end_time)}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm min-w-[150px] border-r border-border-subtle">
                        <div className="flex items-center">
                          <div className="flex-shrink-0 h-8 w-8">
                            <div className="h-8 w-8 rounded-full bg-surface-overlay flex items-center justify-center">
                              <span className="text-sm font-normal text-text-secondary">
                                {reservation.client?.id === 'blocked' ? 'B' : (reservation.client?.fullName || reservation.client?.full_name || reservation.client_name || '-').charAt(0)}
                              </span>
                            </div>
                          </div>
                          <div className="ml-3">
                            <div className="font-normal text-text-primary">
                              {reservation.client?.id === 'blocked' ? '予約不可時間' : (reservation.client?.fullName || reservation.client?.full_name || reservation.client_name || '-')}
                            </div>
                            <div className="text-text-secondary text-xs">
                              {reservation.client?.id === 'blocked'
                                ? 'システム'
                                : reservation.client?.email === 'guest@system'
                                  ? 'Guest'
                                  : (reservation.client?.plan || reservation.client?.email || '-')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm min-w-[120px] border-r border-border-subtle">
                        {reservation.client?.id === 'blocked' ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-normal bg-surface-overlay text-text-secondary border border-border-strong">
                            予約不可
                          </span>
                        ) : (
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-normal ${
                            monthlyUsage[reservation.client.id]?.maxCount !== undefined && Number(getMonthlyCount(reservation, reservations)) >= monthlyUsage[reservation.client.id].maxCount
                              ? 'bg-state-danger-500/15 text-state-danger-700'
                              : 'bg-surface-overlay text-text-secondary'
                          }`}>
                            {`${getMonthlyCount(reservation, reservations)}/${monthlyUsage[reservation.client.id]?.maxCount ?? '-'}回（${new Date(reservation.startTime || reservation.start_time).getMonth() + 1}月）`}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-sm min-w-[150px] border-r border-border-subtle">
                        {reservation.memo || reservation.notes || '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-normal min-w-[120px]">
                        <div className="flex space-x-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleEdit(reservation);
                            }}
                            className="bg-brand-500/15 text-brand-600 hover:bg-brand-500/25 px-3 py-1 rounded-lg transition-colors"
                          >
                            変更
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleDeleteReservation(reservation.id);
                            }}
                            className="bg-red-500/15 text-red-700 hover:bg-red-500/25 px-3 py-1 rounded-lg transition-colors"
                          >
                            キャンセル
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {reservations.length === 0 && !loading && (
          <div className="text-center py-12">
            <p className="text-text-secondary">予約が見つかりません</p>
            <Link
              href={trainerToken ? `/admin/reservations/new?trainerToken=${trainerToken}` : '/admin/reservations/new'}
              className="mt-4 inline-block bg-brand-500 text-white px-4 py-2 rounded-lg hover:bg-brand-600"
            >
              新規予約を作成
            </Link>
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {showEditModal && editingReservation && (
        <div className="fixed inset-0 bg-gray-900 bg-opacity-60 z-[200] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-surface-raised shadow-xl rounded-2xl max-h-[90vh] flex flex-col border border-border-subtle">
            <div className="p-6 overflow-y-auto">
              <h3 className="text-xl font-semibold text-text-primary mb-4">
                予約の変更
              </h3>
              <form onSubmit={handleEditSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-normal text-text-secondary mb-1">
                    タイトル
                  </label>
                  <input
                    type="text"
                    value={editFormData.title}
                    onChange={(e) => setEditFormData(prev => ({
                      ...prev,
                      title: e.target.value
                    }))}
                    className="w-full px-3 py-2 border border-border-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-normal text-text-secondary mb-1">
                    開始時刻
                  </label>
                  <input
                    type="datetime-local"
                    value={editFormData.startTime}
                    onChange={handleStartTimeChange}
                    className="w-full px-3 py-2 border border-border-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-normal text-text-secondary mb-1">
                    終了時刻
                  </label>
                  <input
                    type="datetime-local"
                    value={editFormData.endTime}
                    onChange={(e) => setEditFormData(prev => ({
                      ...prev,
                      endTime: e.target.value
                    }))}
                    className="w-full px-3 py-2 border border-border-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-normal text-text-secondary mb-1">
                    メモ
                  </label>
                  <textarea
                    value={editFormData.notes}
                    onChange={(e) => setEditFormData(prev => ({
                      ...prev,
                      notes: e.target.value
                    }))}
                    rows={3}
                    className="w-full px-3 py-2 border border-border-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div className="flex justify-between space-x-3 pt-4">
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (editingReservation) {
                        setShowEditModal(false);
                        setEditingReservation(null);
                        handleDeleteReservation(editingReservation.id);
                      }
                    }}
                    className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                  >
                    {editingReservation?.title === '研修' ? '削除' : '予約をキャンセル'}
                  </Button>
                  <div className="flex space-x-3">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowEditModal(false);
                        setEditingReservation(null);
                      }}
                      className="px-4 py-2 bg-surface-overlay text-text-secondary rounded-lg hover:bg-surface-overlay transition-colors"
                    >
                      キャンセル
                    </Button>
                    <Button
                      type="submit"
                      className="px-4 py-2 bg-brand-500 text-white rounded-lg hover:bg-brand-600 transition-colors"
                    >
                      更新
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function AdminReservationsPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" />
        <span className="ml-3 text-sm font-semibold">読み込み中...</span>
      </div>
    }>
      <AdminReservationsContent />
    </Suspense>
  )
}
