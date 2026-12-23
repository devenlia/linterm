import { app } from 'electron'
import pkg from '../../package.json'
import { NO_POLICY, type PolicyState } from '@shared/policy'
import { startApp } from './app'
import { fixedPolicy } from './policy'

// Windows: use the AppUserModelID that the installer writes into its shortcuts (electron-builder
// appId), so the window always belongs to the pinned taskbar icon, however LinTerm was started.
if (process.platform === 'win32') app.setAppUserModelId('com.devenlia.linterm')

// Only automatic tests set restrictions here
const testPolicy = process.env.LINTERM_E2E ? process.env.LINTERM_TEST_POLICY : undefined

startApp({
  name: pkg.productName,
  version: pkg.version,
  ...(testPolicy ? { policy: fixedPolicy({ ...NO_POLICY, ...(JSON.parse(testPolicy) as Partial<PolicyState>) }) } : {})
})
