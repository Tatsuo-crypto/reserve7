'use client'

import { useCallback, useEffect, type SetStateAction } from 'react'
import useSWR from 'swr'

type DietUpdates = { unreadMemberIds: string[]; unreadCount: number }
const EMPTY_IDS: string[] = []

async function fetchUpdates(url: string): Promise<DietUpdates> {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) throw new Error('未確認情報を取得できませんでした。')
    const data = await response.json()
    const unreadMemberIds = Array.from(new Set<string>((data.unreadMemberIds || []).filter((id: unknown) => typeof id === 'string')))
    return { unreadMemberIds, unreadCount: unreadMemberIds.length }
}

export default function useDietUpdates(enabled: boolean) {
    const { data, error, mutate, isLoading } = useSWR(enabled ? '/api/admin/diet-updates' : null, fetchUpdates, {
        refreshInterval: 15_000,
        revalidateOnFocus: true,
        revalidateOnReconnect: true,
    })
    const refresh = useCallback(() => mutate(), [mutate])
    const setUnreadMemberIds = useCallback((value: SetStateAction<string[]>) => {
        void mutate(current => {
            const ids = typeof value === 'function' ? value(current?.unreadMemberIds || EMPTY_IDS) : value
            return { unreadMemberIds: ids, unreadCount: ids.length }
        }, { revalidate: false })
    }, [mutate])

    useEffect(() => {
        if (!enabled) return
        const reload = () => { void refresh() }
        window.addEventListener('reserve7:diet-updates-changed', reload)
        return () => window.removeEventListener('reserve7:diet-updates-changed', reload)
    }, [enabled, refresh])

    return { unreadMemberIds: data?.unreadMemberIds || EMPTY_IDS, unreadCount: data?.unreadCount || 0, setUnreadMemberIds, refresh, error, isLoading }
}
