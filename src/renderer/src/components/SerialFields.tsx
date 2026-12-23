import { useState } from 'react'
import {
  BAUD_RATE_MAX,
  BAUD_RATES,
  DATA_BITS,
  FLOW_CONTROLS,
  LINE_DELAY_MAX_MS,
  PARITIES,
  STOP_BITS,
  type FlowControl,
  type Parity,
  type SerialOptions,
  type TerminalInput
} from '@shared/serial'
import { Checkbox, Field, Input, Select } from './ui'
import { t, tk } from '@shared/i18n'

const PARITY_LABELS: Record<Parity, string> = { none: tk('None'), even: tk('Even'), odd: tk('Odd'), mark: tk('Mark'), space: tk('Space') }
export const FLOW_LABELS: Record<FlowControl, string> = { none: tk('None'), rtscts: 'RTS/CTS', xonxoff: 'XON/XOFF' }

/** Speed, data format and flow control of a serial port */
export function SerialPortFields({ value, onChange }: { value: SerialOptions; onChange: (v: SerialOptions) => void }) {
  const listed = (BAUD_RATES as readonly number[]).includes(value.baudRate)
  const [custom, setCustom] = useState(!listed)
  const [text, setText] = useState(String(value.baudRate))
  const set = (patch: Partial<SerialOptions>): void => onChange({ ...value, ...patch })
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Speed (baud)')}>
          <Select
            value={custom ? 'custom' : value.baudRate}
            data-testid="serial-baud"
            onChange={(e) => {
              const own = e.target.value === 'custom'
              setCustom(own)
              if (own) setText(String(value.baudRate))
              else set({ baudRate: Number(e.target.value) })
            }}
          >
            {BAUD_RATES.map((rate) => (
              <option key={rate} value={rate}>
                {rate}
              </option>
            ))}
            <option value="custom">{t('Other speed')}</option>
          </Select>
        </Field>
        {custom ? (
          <Field label={t('Other speed (baud)')}>
            <Input
              value={text}
              inputMode="numeric"
              data-testid="serial-baud-custom"
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '')
                setText(digits)
                const rate = Number(digits)
                if (rate >= 50 && rate <= BAUD_RATE_MAX) set({ baudRate: rate })
              }}
              onBlur={() => setText(String(value.baudRate))}
            />
          </Field>
        ) : (
          <Field label={t('Flow control')}>
            <FlowSelect value={value} set={set} />
          </Field>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label={t('Data bits')}>
          <Select value={value.dataBits} data-testid="serial-data-bits" onChange={(e) => set({ dataBits: Number(e.target.value) as SerialOptions['dataBits'] })}>
            {DATA_BITS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Parity')}>
          <Select value={value.parity} data-testid="serial-parity" onChange={(e) => set({ parity: e.target.value as Parity })}>
            {PARITIES.map((p) => (
              <option key={p} value={p}>
                {t(PARITY_LABELS[p])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Stop bits')}>
          <Select value={value.stopBits} data-testid="serial-stop-bits" onChange={(e) => set({ stopBits: Number(e.target.value) as SerialOptions['stopBits'] })}>
            {STOP_BITS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {custom && (
        <Field label={t('Flow control')}>
          <FlowSelect value={value} set={set} />
        </Field>
      )}
    </>
  )
}

function FlowSelect({ value, set }: { value: SerialOptions; set: (patch: Partial<SerialOptions>) => void }) {
  return (
    <Select value={value.flowControl} data-testid="serial-flow" onChange={(e) => set({ flowControl: e.target.value as FlowControl })}>
      {FLOW_CONTROLS.map((f) => (
        <option key={f} value={f}>
          {t(FLOW_LABELS[f])}
        </option>
      ))}
    </Select>
  )
}

/** What the keys send, for serial and Telnet connections */
export function TerminalInputFields<T extends TerminalInput>({ value, onChange }: { value: T; onChange: (v: T) => void }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Enter key sends')}>
          <Select value={value.newline} data-testid="input-newline" onChange={(e) => onChange({ ...value, newline: e.target.value as TerminalInput['newline'] })}>
            <option value="cr">CR</option>
            <option value="lf">LF</option>
            <option value="crlf">CR+LF</option>
          </Select>
        </Field>
        <Field label={t('Backspace key sends')}>
          <Select value={value.backspace} data-testid="input-backspace" onChange={(e) => onChange({ ...value, backspace: e.target.value as TerminalInput['backspace'] })}>
            <option value="del">DEL (127)</option>
            <option value="bs">BS (^H)</option>
          </Select>
        </Field>
      </div>
      <Field label={t('Pause after each pasted line (ms)')} hint={t('For devices that lose characters when long text is pasted.')}>
        <Input
          value={String(value.lineDelayMs)}
          inputMode="numeric"
          data-testid="input-line-delay"
          onChange={(e) => onChange({ ...value, lineDelayMs: Math.min(LINE_DELAY_MAX_MS, Number(e.target.value.replace(/\D/g, ''))) })}
        />
      </Field>
      <Checkbox checked={value.localEcho} onChange={(v) => onChange({ ...value, localEcho: v })} label={t('Show typed characters (local echo)')} />
    </>
  )
}
