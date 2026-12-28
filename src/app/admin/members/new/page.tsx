'use client'

import { useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import Button from '@/components/ui/Button'
import { useStoreChange } from '@/hooks/useStoreChange'
import { getUserStoreId } from '@/lib/auth-utils'
import Link from 'next/link'

type StoreOption = {
  id: string
  name: string
}

type TrialReceipt = { receipt: string; name: string; date: string }

export default function NewMemberPage() {
  const { data: session, status } = useSession()
  const { currentStoreId } = useStoreChange()
  const preferredStoreId = currentStoreId || getUserStoreId(session?.user?.email ?? '')
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [duplicates, setDuplicates] = useState<{ id: string; full_name: string }[]>([])
  const [allowDuplicateName, setAllowDuplicateName] = useState(false)
  const [stores, setStores] = useState<StoreOption[]>([])
  const [receipts, setReceipts] = useState<TrialReceipt[]>([])
  const [receipt, setReceipt] = useState('')
  const [receiptError, setReceiptError] = useState(false)
  const selectedReceipt = receipts.find(item => item.receipt === receipt)
  const [formData, setFormData] = useState({
    fullName: '',
    storeId: '',
  })

  useEffect(() => {
    if (status === 'loading') return
    if (status === 'unauthenticated') {
      router.push('/login')
      return
    }
    if (status === 'authenticated' && session?.user?.role !== 'ADMIN') {
      router.push('/dashboard')
    }
  }, [status, session, router])

  useEffect(() => {
    if (status !== 'authenticated') return
    const fetchStores = async () => {
      try {
        const response = await fetch('/api/admin/stores')
        if (!response.ok) throw new Error()

        const result = await response.json()
        const data = result.data || result
        const storesList: StoreOption[] = data.stores || []
        setStores(storesList)

        if (!storesList.length) setError('店舗情報を読み込めませんでした。')
      } catch {
        setError('店舗情報を読み込めませんでした。')
      }
    }

    fetchStores()
  }, [status])

  useEffect(() => {
    const store = stores.find(item => item.id === preferredStoreId) ?? stores[0]
    if (store) setFormData(prev => ({ ...prev, storeId: store.id }))
  }, [stores, preferredStoreId])

  useEffect(() => {
    if (!formData.storeId || session?.user?.role !== 'ADMIN') return
    setReceipt('')
    setReceipts([])
    setReceiptError(false)
    setDuplicates([])
    setAllowDuplicateName(false)
    const controller = new AbortController()
    const query = new URLSearchParams({ storeId: formData.storeId })
    const fetchReceipts = async () => {
      try {
        const response = await fetch(`/api/admin/marketing/receipts?${query}`, {
          cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) throw new Error()
        const result = await response.json()
        if (!Array.isArray(result.receipts)) throw new Error()
        if (!controller.signal.aborted) setReceipts(result.receipts)
      } catch {
        if (!controller.signal.aborted) setReceiptError(true)
      }
    }
    fetchReceipts()
    return () => controller.abort()
  }, [formData.storeId, session?.user?.role])

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target
    if (name === 'receipt') setReceipt(value)
    else setFormData(prev => ({ ...prev, [name]: value }))
    setError('')
    setDuplicates([])
    setAllowDuplicateName(false)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (loading) return

    const fullName = (selectedReceipt?.name ?? formData.fullName).trim()
    if (!fullName) {
      setError('氏名を入力してください。')
      return
    }
    if (!formData.storeId) {
      setError('店舗を選択してください。')
      return
    }

    setLoading(true)
    setError('')

    try {
      // Keep the new record, its date editor and the booking calendar in the selected store.
      if (formData.storeId !== preferredStoreId && stores.some(store => store.id === formData.storeId)) {
        document.cookie = `admin_store_preference=${formData.storeId}; path=/; max-age=31536000`
        window.dispatchEvent(new Event('storeChange'))
      }
      const response = await fetch('/api/admin/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          receipt: selectedReceipt?.receipt,
          manualTrial: selectedReceipt ? undefined : true,
          allowDuplicateName,
          storeId: formData.storeId,
          plan: null,
          monthlyFee: 0,
          startMonth: null,
          status: 'active',
          onlineReminderEnabled: true,
          pushNotificationEnabled: false,
        }),
      })

      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(result.error || '会員を登録できませんでした。')
        setDuplicates(result.duplicates || [])
        return
      }

      const member = result.data?.member || result.member
      if (!member?.id) {
        setError('登録後の会員情報を取得できませんでした。')
        return
      }

      router.push(`/admin/members/${member.id}/edit`)
    } catch {
      setError('会員を登録できませんでした。もう一度お試しください。')
    } finally {
      setLoading(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-text-secondary">
        読み込み中...
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-surface-base px-4 pb-28 pt-6">
      <main className="mx-auto max-w-md">
        <div className="mb-6 text-center">
          <h1 className="text-xl font-medium text-text-primary">体験者を登録</h1>
        </div>

        <form onSubmit={handleSubmit} className="rounded-3xl border border-border-subtle bg-surface-raised p-5">
          {error && (
            <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600">
              {error}
            </div>
          )}
          {duplicates.length > 0 && (
            <div className="mb-4 space-y-3 text-sm">
              {duplicates.map(member => (
                <Link key={member.id} href={`/admin/members/${member.id}/${selectedReceipt ? 'edit' : 'history'}`} className="block text-brand-600">
                  {member.full_name}{selectedReceipt ? 'の体験申込みを確認' : 'の契約・復帰を設定'}
                </Link>
              ))}
              <label className="flex items-center gap-2 text-text-secondary"><input type="checkbox" checked={allowDuplicateName} onChange={event => setAllowDuplicateName(event.target.checked)} />同姓同名の別人として登録する</label>
            </div>
          )}

          <div className="space-y-4">
            <Field label="店舗">
              <select
                name="storeId"
                value={formData.storeId}
                onChange={handleChange}
                disabled={loading}
                className="h-12 w-full rounded-2xl border border-border-subtle bg-surface-base px-4 text-base text-text-primary outline-none focus:border-brand-500"
                required
              >
                <option value="">選択してください</option>
                {stores.map(store => (
                  <option key={store.id} value={store.id}>{store.name}</option>
                ))}
              </select>
            </Field>

            {receipts.length > 0 && (
              <Field label="体験申込み">
                <select
                  name="receipt"
                  value={receipt}
                  onChange={handleChange}
                  disabled={loading}
                  className="h-12 w-full min-w-0 truncate rounded-2xl border border-border-subtle bg-surface-base px-3 text-base text-text-primary outline-none focus:border-brand-500"
                >
                  <option value="">手入力</option>
                  {receipts.map(item => (
                    <option key={item.receipt} value={item.receipt}>{item.date}　{item.name}　{item.receipt}</option>
                  ))}
                </select>
              </Field>
            )}
            {receiptError && <p role="alert" className="text-sm text-red-600">体験申込みを取得できませんでした。氏名を手入力できます。</p>}

            <Field label="氏名">
              <input
                type="text"
                name="fullName"
                value={selectedReceipt?.name ?? formData.fullName}
                readOnly={!!selectedReceipt}
                disabled={loading}
                onChange={handleChange}
                autoComplete="name"
                className="h-12 w-full rounded-2xl border border-border-subtle bg-surface-base px-4 text-base text-text-primary outline-none focus:border-brand-500 read-only:text-text-secondary"
                placeholder="山田 太郎"
                required
              />
            </Field>
          </div>

          <div className="mt-6 flex gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => router.back()}
              className="h-12 flex-1 rounded-2xl"
            >
              キャンセル
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={loading}
              className="h-12 flex-1 rounded-2xl"
            >
              {loading ? '登録中...' : '登録'}
            </Button>
          </div>
        </form>
      </main>
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-normal text-text-secondary">{label}</span>
      {children}
    </label>
  )
}
