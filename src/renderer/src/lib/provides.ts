import type { AppFunction } from '@shared/appFunctions'
import { api } from './util'

/** Whether the function exists here (see shared/appFunctions.ts). It does not change while the window is open. */
export const provides = (fn: AppFunction): boolean => !api.missing.includes(fn)
