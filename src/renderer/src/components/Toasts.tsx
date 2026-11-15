import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { t } from '@shared/i18n'
import { cn } from '@/lib/util'
import { useToasts } from '@/stores/toasts'

export function Toasts() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[200] flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((item) => (
        <div
          key={item.id}
          className="animate-toast pointer-events-auto flex items-start gap-2.5 rounded-xl bg-elevated/95 p-3 shadow-[var(--shadow-pop)] backdrop-blur-xl"
        >
          {item.kind === 'error' ? (
            <AlertCircle size={17} className="mt-px shrink-0 text-danger" />
          ) : item.kind === 'success' ? (
            <CheckCircle2 size={17} className="mt-px shrink-0 text-success" />
          ) : (
            <Info size={17} className="mt-px shrink-0 text-accent" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">{item.title}</div>
            {item.detail && <div className="mt-0.5 text-xs break-words whitespace-pre-line text-fg-2">{item.detail}</div>}
          </div>
          {item.action && (
            <button
              type="button"
              className="shrink-0 rounded-md px-2 py-0.5 text-[13px] font-medium text-accent hover:bg-hover"
              onClick={() => {
                item.action!.run()
                dismiss(item.id)
              }}
            >
              {item.action.label}
            </button>
          )}
          <button type="button" aria-label={t('Close')} className={cn('shrink-0 rounded p-0.5 text-fg-3 hover:text-fg')} onClick={() => dismiss(item.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
