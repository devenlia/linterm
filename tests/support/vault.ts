import type { SecretsOptions } from '../../src/main/store/Secrets'
import type { MasterPasswordRequest, MasterPasswordResponse } from '@shared/types'

/** Small scrypt parameters so that tests stay fast */
export const TEST_KDF = { N: 1024, r: 8, p: 1 }
export const TEST_MASTER_PASSWORD = 'test-master-password'

/** Options for `Secrets` that answer every master password prompt automatically. */
export function autoUnlock(
  answer: (request: MasterPasswordRequest) => MasterPasswordResponse = () => ({ action: 'submit', password: TEST_MASTER_PASSWORD })
): SecretsOptions & { requests: MasterPasswordRequest[] } {
  const requests: MasterPasswordRequest[] = []
  return {
    requests,
    kdf: TEST_KDF,
    prompt: async (request) => {
      requests.push(request)
      return answer(request)
    }
  }
}
