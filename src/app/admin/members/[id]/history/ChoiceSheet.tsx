import { useRef, type KeyboardEvent } from 'react'
import Icon from '@/components/ui/icons'

type ChoiceProps = {
  id: string
  title: string
  value: string
  choices: { value: string; label: string }[]
  onChange: (value: string) => void
  inputMode?: 'text' | 'numeric'
  placeholder?: string
}

export default function ChoiceSheet({ id, title, value, choices, onChange, inputMode, placeholder }: ChoiceProps) {
  const sheet = useRef<HTMLDialogElement>(null)
  const selected = choices.find(choice => choice.value === value)
  const sheetTitle = inputMode ? title + 'の候補' : title

  function showChoices(pointer: boolean) {
    const dialog = sheet.current
    if (!dialog) return
    dialog.toggleAttribute('data-pointer', pointer)
    dialog.showModal()
    const current = dialog.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    const option = current ?? dialog.querySelector<HTMLButtonElement>('[aria-pressed]')
    option?.focus({ preventScroll: true })
    option?.scrollIntoView({ block: 'nearest' })
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const rows = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = rows.indexOf(event.target as HTMLButtonElement)
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }
    if (!Object.prototype.hasOwnProperty.call(next, event.key)) return
    event.preventDefault()
    rows[(next[event.key as keyof typeof next] + rows.length) % rows.length]?.focus()
  }

  return (
    <div>
      <label htmlFor={id} className="block text-sm text-text-secondary mb-1">{title}</label>
      {inputMode ? (
        <div className="flex min-h-11 items-center rounded-xl border border-border-subtle bg-white">
          <input id={id} type="text" inputMode={inputMode} autoComplete="off" value={value} placeholder={placeholder}
            className="w-full min-w-0 flex-1 rounded-xl bg-transparent px-3 py-2 text-base text-text-primary tabular-nums"
            onChange={event => onChange(event.target.value)} />
          {inputMode === 'numeric' && <span className="pr-3 text-sm text-text-secondary">円</span>}
          {choices.length > 0 && <button type="button" aria-label={sheetTitle} aria-haspopup="dialog" aria-controls={id + '-sheet'}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-emerald-700"
            onClick={event => showChoices(event.detail > 0)}>
            <Icon name="chevronDown" size={18} />
          </button>}
        </div>
      ) : <button type="button" id={id} aria-haspopup="dialog" aria-controls={id + '-sheet'} aria-describedby={id + '-value'}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-border-subtle bg-white px-4 py-2.5 text-left text-sm text-text-primary"
        onClick={event => showChoices(event.detail > 0)}>
        <span id={id + '-value'} className="min-w-0 flex-1 whitespace-normal break-all">{selected?.label || '選択してください'}</span>
        <Icon name="chevronDown" size={16} className="shrink-0 text-text-muted" />
      </button>}
      <dialog id={id + '-sheet'} ref={sheet} aria-labelledby={id + '-title'}
        className="fixed inset-x-0 bottom-0 top-auto mx-auto mb-0 w-full max-w-md rounded-t-3xl bg-[#f2f2f7] p-0 text-text-primary shadow-xl backdrop:bg-black/30"
        onKeyDown={event => event.currentTarget.removeAttribute('data-pointer')}
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
        <div className="flex max-h-[80dvh] flex-col px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-black/20" />
          <div className="relative flex min-h-12 shrink-0 items-center justify-center">
            <h4 className="text-base font-semibold" id={id + '-title'}>{sheetTitle}</h4>
            <button type="button" className="absolute right-0 min-h-11 rounded-xl px-2 text-sm font-medium text-emerald-700"
              onClick={() => sheet.current?.close()}>閉じる</button>
          </div>
          <div className="min-h-0 divide-y divide-black/10 overflow-y-auto overscroll-contain rounded-2xl bg-white" onKeyDown={navigate}>
            {choices.map(item => (
              <button key={item.value} type="button" aria-pressed={item.value === value}
                className="flex min-h-12 w-full items-center justify-between gap-2 bg-white px-4 py-3 text-left text-[15px] active:bg-emerald-50"
                onClick={() => {
                  sheet.current?.close()
                  if (value !== item.value) onChange(item.value)
                }}>
                <span className="min-w-0 whitespace-normal break-all">{item.label}</span>
                {item.value === value && <Icon name="check" size={21} className="shrink-0 text-emerald-600" />}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </div>
  )
}
