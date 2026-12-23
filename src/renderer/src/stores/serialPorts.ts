import { useEffect } from 'react'
import { create } from 'zustand'
import { sortPorts, type SerialPort } from '@shared/serial'
import { api } from '@/lib/util'
import { logger } from '@/lib/log'
import { useDialogs } from './dialogs'
import { useSettings } from './settings'
import { useTabs } from './tabs'

const log = logger('serial')
const POLL_MS = 2000

interface SerialPortsState {
  /** Serial ports of this computer; empty until loaded */
  ports: SerialPort[]
  refresh(): Promise<void>
}

export const useSerialPorts = create<SerialPortsState>((set, get) => ({
  ports: [],
  async refresh() {
    try {
      const ports = sortPorts(await api.serial.list())
      if (JSON.stringify(ports) !== JSON.stringify(get().ports)) set({ ports })
    } catch (err) {
      log.warn('The serial ports could not be listed', { error: err instanceof Error ? err.message : String(err) })
    }
  }
}))

/** Looks for new and removed devices while the window is visible; the system does not report them */
export function useSerialPortWatch(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    let timer = 0
    let stopped = false
    const next = async (): Promise<void> => {
      window.clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      await useSerialPorts.getState().refresh()
      if (stopped) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void next(), POLL_MS)
    }
    const onVisible = (): void => void next()
    document.addEventListener('visibilitychange', onVisible)
    void next()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
}

/** Opens a port with the settings used last for the device; asks for them the first time */
export function openSerialPort(port: SerialPort): void {
  const known = useSettings.getState().settings.serialDevices[port.deviceKey]
  if (known) useTabs.getState().openSerial(port, known)
  else useDialogs.getState().setSerialDialog({ mode: 'open', port })
}
