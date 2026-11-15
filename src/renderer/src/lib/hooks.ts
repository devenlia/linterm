import { useEffect, useState, type RefObject } from 'react'

/** Beobachtet die Größe eines Elements. */
export function useElementSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = (): void => {
      const width = el.clientWidth
      const height = el.clientHeight
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

/** Ziehbarer Rand zum Ändern einer Breite. */
export function startHorizontalDrag(
  e: React.PointerEvent,
  startWidth: number,
  onChange: (width: number) => void,
  onEnd: (width: number) => void,
  { min, max, invert = false }: { min: number; max: number; invert?: boolean }
): void {
  e.preventDefault()
  const startX = e.clientX
  let width = startWidth
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
  document.body.style.cursor = 'col-resize'
  const move = (ev: PointerEvent): void => {
    const delta = (ev.clientX - startX) * (invert ? -1 : 1)
    width = Math.round(Math.min(max, Math.max(min, startWidth + delta)))
    onChange(width)
  }
  const up = (): void => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', up)
    target.removeEventListener('pointercancel', up)
    document.body.style.cursor = ''
    onEnd(width)
  }
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', up)
  target.addEventListener('pointercancel', up)
}
