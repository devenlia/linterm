import { create } from 'zustand'

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  title: string
  detail?: string
  action?: { label: string; run: () => void }
  timeout: number
}

interface ToastState {
  toasts: Toast[]
  push(t: Omit<Toast, 'id' | 'timeout'> & { timeout?: number }): number
  dismiss(id: number): void
}

let nextId = 1

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push(t) {
    const id = nextId++
    const toast: Toast = { timeout: t.kind === 'error' ? 8000 : 5000, ...t, id }
    set({ toasts: [...get().toasts, toast].slice(-5) })
    if (toast.timeout > 0) window.setTimeout(() => get().dismiss(id), toast.timeout)
    return id
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  }
}))

export const toast = {
  info: (title: string, detail?: string, action?: Toast['action']) =>
    useToasts.getState().push({ kind: 'info', title, detail, action }),
  success: (title: string, detail?: string) => useToasts.getState().push({ kind: 'success', title, detail }),
  error: (title: string, detail?: string) => useToasts.getState().push({ kind: 'error', title, detail })
}
