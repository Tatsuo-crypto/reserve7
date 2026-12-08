import TrainerBottomNavigation from './[token]/TrainerBottomNavigation'
import { Suspense } from 'react'

export default function TrainerLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      {children}
      <Suspense fallback={null}><TrainerBottomNavigation /></Suspense>
    </>
  )
}
