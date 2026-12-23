import { SESSION_COLORS, type SessionColor } from '@shared/types'
import { t } from '@shared/i18n'
import { cn, SESSION_COLOR_HEX, SESSION_COLOR_LABEL } from '@/lib/util'

/** Row of session colors. With `standard`, "Default" comes first; it stands for this color and is selected without a `value`. */
export function ColorPicker({
  label,
  value,
  onChange,
  standard,
  size = 18
}: {
  /** Name of the group; leave out inside a `Field` with `group`, which has one */
  label?: string
  value: SessionColor | undefined
  onChange: (color: SessionColor | undefined) => void
  standard?: SessionColor
  size?: number
}) {
  return (
    <div role={label ? 'group' : undefined} aria-label={label} className="flex items-center gap-2">
      {standard && (
        <button
          type="button"
          aria-pressed={!value}
          onClick={() => onChange(undefined)}
          className={cn(
            'mr-1 flex h-6 items-center gap-1.5 rounded-full pr-2.5 pl-1.5 text-xs transition-colors',
            value ? 'bg-hover text-fg-2 hover:bg-active hover:text-fg' : 'bg-selected ring-[1.5px] ring-accent ring-inset'
          )}
        >
          <span className="h-3.5 w-3.5 rounded-full" style={{ background: SESSION_COLOR_HEX[standard] }} />
          {t('Default')}
        </button>
      )}
      {SESSION_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={t(SESSION_COLOR_LABEL[c])}
          aria-pressed={value === c}
          title={t(SESSION_COLOR_LABEL[c])}
          onClick={() => onChange(c)}
          className={cn(
            'rounded-full transition-transform hover:scale-110',
            value === c && 'outline-2 outline-offset-2 outline-accent'
          )}
          style={{ width: size, height: size, background: SESSION_COLOR_HEX[c] }}
        />
      ))}
    </div>
  )
}
