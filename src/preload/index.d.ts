import type { LinTermApi } from '../shared/api'

declare global {
  interface Window {
    linterm: LinTermApi
  }
}

export {}
