import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from '@/lib/util'
import { useToasts } from '@/stores/toasts'

export function Toasts() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[200] flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="animate-toast pointer-events-auto flex items-start gap-2.5 rounded-xl bg-elevated/95 p-3 shadow-[var(--shadow-pop)] backdrop-blur-xl"
        >
          {t.kind === 'error' ? (
            <AlertCircle size={17} className="mt-px shrink-0 text-danger" />
          ) : t.kind === 'success' ? (
            <CheckCircle2 size={17} className="mt-px shrink-0 text-success" />
          ) : (
            <Info size={17} className="mt-px shrink-0 text-accent" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">{t.title}</div>
            {t.detail && <div className="mt-0.5 text-xs break-words whitespace-pre-line text-fg-2">{t.detail}</div>}
          </div>
          {t.action && (
            <button
              type="button"
              className="shrink-0 rounded-md px-2 py-0.5 text-[13px] font-medium text-accent hover:bg-hover"
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Schließen" className={cn('shrink-0 rounded p-0.5 text-fg-3 hover:text-fg')} onClick={() => dismiss(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
