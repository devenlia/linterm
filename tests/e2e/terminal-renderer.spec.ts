import type { Page } from '@playwright/test'
import { expect, launch, quitApp, tempUserData, terminalText, test } from './helpers'

interface RendererHooks {
  panes(): { paneId: string }[]
  renderer(paneId: string): 'webgl' | 'dom' | 'none'
  rendererRefreshes(): number
}

function hooks(page: Page): Promise<{ renderer: string; refreshes: number }> {
  return page.evaluate(() => {
    const lt = (globalThis as unknown as { __linterm: RendererHooks }).__linterm
    const pane = lt.panes()[0]
    return { renderer: pane ? lt.renderer(pane.paneId) : 'none', refreshes: lt.rendererRefreshes() }
  })
}

test('terminal redraws its glyphs after resume and recovers from a lost GPU context', async () => {
  const { app, page, errors } = await launch(tempUserData())
  await page.getByTestId('empty-local').click()
  await expect.poll(async () => (await terminalText(page)).trimEnd(), { timeout: 10_000 }).toMatch(/[$%#>]$/)

  const start = await hooks(page)
  // Headless environments without any WebGL support use the DOM renderer, which needs no recovery
  test.skip(start.renderer !== 'webgl', 'WebGL is not available in this environment')

  // System resumes from sleep: the glyph textures are rebuilt
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.emit('resume')
  })
  await expect.poll(async () => (await hooks(page)).refreshes).toBeGreaterThan(start.refreshes)

  // The GPU context is lost and not restored: the terminal falls back and then creates the GPU renderer again
  // getContext returns the renderer's existing context, and null for 2D canvases
  const lost = await page.evaluate<boolean>(`(() => {
    const gl = [...document.querySelectorAll('.terminal-host canvas')].map((c) => c.getContext('webgl2')).find((c) => c !== null)
    const ext = gl?.getExtension('WEBGL_lose_context')
    ext?.loseContext()
    return !!ext
  })()`)
  expect(lost).toBe(true)
  await expect.poll(async () => (await hooks(page)).renderer, { timeout: 10_000 }).toBe('dom')
  await expect.poll(async () => (await hooks(page)).renderer, { timeout: 10_000 }).toBe('webgl')

  // The terminal still works afterwards
  await page.keyboard.type('echo AFTER-$((20+1))')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('AFTER-21')

  expect(errors).toEqual([])
  await quitApp(app, page)
})
