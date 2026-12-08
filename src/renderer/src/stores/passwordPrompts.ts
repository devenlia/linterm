import { create } from 'zustand'
import { api } from '@/lib/util'

/** SSH terminal panes that show a password prompt (reported by the main process) */
export const usePasswordPrompts = create<{ panes: ReadonlySet<string> }>(() => ({ panes: new Set() }))

api.ssh.onPasswordPrompt((paneId, active) => {
  const panes = new Set(usePasswordPrompts.getState().panes)
  if (active) panes.add(paneId)
  else panes.delete(paneId)
  usePasswordPrompts.setState({ panes })
})

api.ssh.onShellClosed((paneId) => {
  const { panes } = usePasswordPrompts.getState()
  if (!panes.has(paneId)) return
  const next = new Set(panes)
  next.delete(paneId)
  usePasswordPrompts.setState({ panes: next })
})
