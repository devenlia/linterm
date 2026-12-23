import { useState } from 'react'
import { DEFAULT_SERIAL_OPTIONS, portLabel } from '@shared/serial'
import { useDialogs, type SerialDialogRequest } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { connOfTerm, rememberSerialDevice, serialTermOf, updateSerial, useTabs } from '@/stores/tabs'
import { SerialPortFields, TerminalInputFields } from '../SerialFields'
import { Button, Modal } from '../ui'
import { t } from '@shared/i18n'

/** Settings of a serial port: before it is opened for the first time, or to change them */
export function SerialDialog() {
  const req = useDialogs((s) => s.serialDialog)
  return req ? <SerialForm key={req.mode === 'tab' ? req.termId : req.port.path} req={req} /> : null
}

function SerialForm({ req }: { req: SerialDialogRequest }) {
  const conn = req.mode === 'tab' ? connOfTerm(req.termId) : undefined
  const path = req.mode === 'tab' ? (conn?.serial?.path ?? '') : req.port.path
  const [options, setOptions] = useState(
    () => conn?.serial?.options ?? (req.mode === 'tab' ? undefined : useSettings.getState().settings.serialDevices[req.port.deviceKey]) ?? DEFAULT_SERIAL_OPTIONS
  )
  const close = (): void => useDialogs.getState().setSerialDialog(null)
  const submit = (): void => {
    close()
    if (req.mode === 'tab') return void updateSerial(req.termId, options)
    rememberSerialDevice(req.port.deviceKey, options)
    if (req.mode === 'open') return void useTabs.getState().openSerial(req.port, options)
    const open = serialTermOf((c) => !c.sessionId && c.serial?.path === path)
    if (open) void updateSerial(open, options)
  }
  const name = req.mode === 'tab' ? '' : req.port.name

  return (
    <Modal
      open
      onClose={close}
      width={460}
      title={req.mode === 'open' ? t('Open serial port {port}', { port: portLabel(path) }) : t('Settings for {port}', { port: portLabel(path) })}
      description={name || undefined}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="serial-form" data-testid="serial-dialog-submit">
            {req.mode === 'open' ? t('Open') : t('Apply')}
          </Button>
        </>
      }
    >
      <form
        id="serial-form"
        className="flex flex-col gap-3.5"
        data-testid="serial-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <SerialPortFields value={options} onChange={setOptions} />
        <div className="h-px bg-line" />
        <TerminalInputFields value={options} onChange={setOptions} />
        {!conn?.sessionId ? (
          <p className="text-xs text-fg-3">{t('The settings are saved for this device.')}</p>
        ) : (
          <p className="text-xs text-fg-3">{t('The settings apply until the connection is closed. To change them permanently, edit the session.')}</p>
        )}
      </form>
    </Modal>
  )
}
