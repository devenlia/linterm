import { defineConfig } from '@playwright/test'

const ci = !!process.env.CI

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  // GitHub's runners are slower and sometimes stall briefly; retry there so a hiccup does not fail the build.
  // Tests that only pass on retry are still reported as "flaky".
  retries: ci ? 2 : 0,
  // "github" shows failed and flaky tests as annotations directly in the pull request
  reporter: ci ? [['github'], ['list']] : [['list']],
  use: { trace: 'retain-on-failure' }
})
