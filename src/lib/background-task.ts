import { waitUntil } from '@vercel/functions'

type BackgroundTask = () => Promise<void>

export function runBackgroundTask(label: string, task: BackgroundTask) {
  const promise = Promise.resolve().then(task).catch(error => {
    console.error(`[background:${label}] failed`, error)
  })

  waitUntil(promise)
  return promise
}

