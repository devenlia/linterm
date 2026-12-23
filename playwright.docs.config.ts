import { defineConfig } from '@playwright/test'

// Takes the screenshots of the documentation (npm run docs:screenshots), see tests/docs/screenshots.spec.ts
export default defineConfig({
  testDir: 'tests/docs',
  timeout: 90_000,
  workers: 3,
  fullyParallel: true,
  reporter: [['list']]
})
