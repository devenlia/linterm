import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { focusActiveTerminal, focusLoginForm } from '@/lib/focus'
import { anyModalOpen } from '@/stores/dialogs'
import { activeTermId } from '@/stores/tabs'

/** Same structure as `Modal`, but as a card inside the tab: the rest of the app stays usable */
export function LoginCard({
  termId,
  onClose,
  title,
  description,
  icon,
  footer,
  children
}: {
  termId: string
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  footer?: ReactNode
  children?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()

  // Only the active tab takes the focus: a login in another tab must not catch what is being typed
  useEffect(() => {
    if (activeTermId() === termId && !anyModalOpen()) focusLoginForm(termId)
  }, [termId])

  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      if (el?.contains(document.activeElement)) focusActiveTerminal()
    }
  }, [])

  return (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby={titleId}
      data-login-form={termId}
      data-testid="login-form"
      className="animate-sheet m-auto flex w-[min(400px,100%)] shrink-0 flex-col rounded-xl border border-line-strong bg-elevated text-fg"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onClose()
      }}
    >
      <div className="flex items-start gap-3 px-5 pt-5 pb-3">
        {icon && <div className="mt-0.5 shrink-0">{icon}</div>}
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[15px] font-semibold break-words">
            {title}
          </h2>
          {description && <div className="mt-1 text-[13px] break-words text-fg-2">{description}</div>}
        </div>
      </div>
      <div className="px-5 pb-4">{children}</div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>
    </div>
  )
}
