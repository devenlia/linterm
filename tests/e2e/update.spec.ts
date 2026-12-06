import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import pkg from '../../package.json'
import { launch, tempUserData } from './helpers'

/** Stands in for the GitHub API: answers with the given tag and counts the requests. */
async function fakeUpdateServer(tag: string): Promise<{ url: string; requests: () => number; close: () => Promise<void> }> {
  let count = 0
  const server: Server = createServer((_req, res) => {
    count++
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ tag_name: tag }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases/latest`,
    requests: () => count,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

async function savedSetting(userData: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(join(userData, 'settings.json'), 'utf8')).updateCheck
  } catch {
    return undefined
  }
}

test('asks at the first start and only looks for updates after the user agreed', async () => {
  const server = await fakeUpdateServer('v99.0.0')
  const ud = tempUserData({})
  const { app, page, errors } = await launch(ud, { LINTERM_UPDATE_URL: server.url })
  try {
    await expect(page.getByText('Look for updates automatically?')).toBeVisible()
    // Nothing was sent before the user decided
    expect(server.requests()).toBe(0)

    await page.getByRole('button', { name: 'Look for updates', exact: true }).click()
    await expect(page.getByText('LinTerm 99.0.0 is available')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download' })).toBeVisible()
    expect(server.requests()).toBe(1)
    await expect.poll(() => savedSetting(ud)).toBe('on')
    expect(errors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})

test('“Not now” is remembered and nothing is sent – checking by hand still works', async () => {
  const server = await fakeUpdateServer('v99.0.0')
  const ud = tempUserData({})
  {
    const { app, page, errors } = await launch(ud, { LINTERM_UPDATE_URL: server.url })
    try {
      await page.getByRole('button', { name: 'Not now' }).click()
      await expect(page.getByText('Look for updates automatically?')).toHaveCount(0)
      await expect.poll(() => savedSetting(ud)).toBe('off')
      expect(errors).toEqual([])
    } finally {
      await app.close()
    }
  }
  // Second start: no question, no request
  const { app, page, errors } = await launch(ud, { LINTERM_UPDATE_URL: server.url })
  try {
    await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
    await expect(page.getByText('Look for updates automatically?')).toHaveCount(0)
    expect(server.requests()).toBe(0)

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('update-check-now').click()
    await expect(page.getByText('LinTerm 99.0.0 is available')).toBeVisible()
    expect(server.requests()).toBe(1)
    expect(errors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})

test('checking by hand reports when LinTerm is up to date', async () => {
  const server = await fakeUpdateServer(`v${pkg.version}`)
  const { app, page, errors } = await launch(tempUserData(), { LINTERM_UPDATE_URL: server.url })
  try {
    await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('update-check-now').click()
    await expect(page.getByText('LinTerm is up to date')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})
