import { describe, expect, it, vi } from 'vitest'
import {
  ActionsFileSchema,
  actionSecretId,
  actionSecretIds,
  maskedStrings,
  SECRET_MASK,
  SecretMasker,
  withoutSecretDefaults,
  type ActionDef
} from '@shared/actions'
import { ActionSecrets, type ActionSecretVault } from '../../src/main/actions/ActionSecrets'

const action = (params: ActionDef['params'], id = 'a1'): ActionDef => ({
  id,
  name: 'Test',
  description: '',
  script: 'echo hi',
  files: [],
  params,
  sudo: false
})

function collect(values: string[], holdMs = 60) {
  const out: string[] = []
  const m = new SecretMasker(values, (s) => out.push(s), holdMs)
  return { m, text: () => out.join('') }
}

describe('Secret parameters: actions file', () => {
  it('loads old files without the secret flag', () => {
    const f = ActionsFileSchema.parse({ version: 1, actions: [action([{ name: 'A', label: '', default: 'x' } as ActionDef['params'][number]])] })
    expect(f.actions[0]!.params[0]!.secret).toBeUndefined()
    expect(actionSecretIds(f.actions)).toEqual([])
  })

  it('never keeps a default value for secret parameters', () => {
    const f = withoutSecretDefaults({
      version: 1,
      actions: [action([{ name: 'TOKEN', label: '', default: 'leak', secret: true }, { name: 'HOST', label: '', default: 'h' }])]
    })
    expect(f.actions[0]!.params).toEqual([
      { name: 'TOKEN', label: '', default: '', secret: true },
      { name: 'HOST', label: '', default: 'h' }
    ])
  })

  it('vault IDs per action and parameter', () => {
    expect(actionSecretId('a1', 'TOKEN')).toBe('action:a1:TOKEN')
    expect(actionSecretIds([action([{ name: 'TOKEN', label: '', default: '', secret: true }, { name: 'X', label: '', default: '' }])])).toEqual([
      'action:a1:TOKEN'
    ])
  })
})

describe('SecretMasker', () => {
  it('masks values, also when split over several chunks', () => {
    const { m, text } = collect(['s3cr3t-value'])
    m.push('token=s3cr')
    m.push('3t-val')
    m.push('ue done\r\n')
    m.flush()
    expect(text()).toBe(`token=${SECRET_MASK} done\r\n`)
  })

  it('masks the longer value when one value starts with another', () => {
    const { m, text } = collect(['abc', 'abcdef'])
    m.push('x abc')
    m.push('def y abc z')
    m.flush()
    expect(text()).toBe(`x ${SECRET_MASK} y ${SECRET_MASK} z`)
  })

  it('masks each line of multi-line values, but not very short values', () => {
    expect(maskedStrings(['line-one\nline-two', 'ab', ''])).toEqual(['line-one\nline-two', 'line-one', 'line-two'])
    const { m, text } = collect(['line-one\nline-two', 'ab'])
    m.push('line-one\r\nline-two ab')
    m.flush()
    expect(text()).toBe(`${SECRET_MASK}\r\n${SECRET_MASK} ab`)
  })

  it('emits a held back rest after a short time', () => {
    vi.useFakeTimers()
    try {
      const { m, text } = collect(['password'], 60)
      m.push('prompt: pass')
      // At most the length of the value minus one is held back
      expect(text()).toBe('promp')
      vi.advanceTimersByTime(60)
      expect(text()).toBe('prompt: pass')
    } finally {
      vi.useRealTimers()
    }
  })

  it('passes output through unchanged without values', () => {
    const { m, text } = collect([])
    m.push('a')
    m.push('b')
    expect(text()).toBe('ab')
  })

  it('does not split surrogate pairs', () => {
    const out: string[] = []
    const m = new SecretMasker(['xyz'], (s) => out.push(s))
    m.push('a😀')
    m.flush()
    for (const chunk of out) expect(chunk).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(out.join('')).toBe('a😀')
  })
})

function fakeVault(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial))
  const vault: ActionSecretVault & { store: Map<string, string> } = {
    store,
    isSaved: async (id) => store.has(id),
    get: async (id) => store.get(id),
    set: async (id, v) => void store.set(id, v),
    remove: async (id) => void store.delete(id)
  }
  return vault
}

describe('ActionSecrets', () => {
  const a = action([
    { name: 'TOKEN', label: 'API token', default: '', secret: true },
    { name: 'PW', label: '', default: '', secret: true },
    { name: 'HOST', label: '', default: 'h' }
  ])

  it('uses entered values first, then saved ones, and saves only on request', async () => {
    const vault = fakeVault({ 'action:a1:PW': 'saved-pw' })
    const s = new ActionSecrets(vault)
    expect(await s.saved(a)).toEqual(['PW'])
    const token = await s.stage(a, { TOKEN: 'typed-token', PW: '', HOST: 'ignored' }, [])
    expect(token.ok && typeof token.value).toBe('string')
    expect(vault.store.has('action:a1:TOKEN')).toBe(false)
    expect(await s.resolve(a, token.ok ? token.value : null)).toEqual({ ok: true, value: { TOKEN: 'typed-token', PW: 'saved-pw' } })
  })

  it('saves entered values and works without a token afterwards', async () => {
    const vault = fakeVault()
    const s = new ActionSecrets(vault)
    const r = await s.stage(a, { TOKEN: 't', PW: 'p' }, ['TOKEN', 'PW'])
    expect(r.ok).toBe(true)
    expect(Object.fromEntries(vault.store)).toEqual({ 'action:a1:TOKEN': 't', 'action:a1:PW': 'p' })
    expect(await s.resolve(a, null)).toEqual({ ok: true, value: { TOKEN: 't', PW: 'p' } })
    await s.forget('a1', 'TOKEN')
    expect(await s.saved(a)).toEqual(['PW'])
  })

  it('reports a missing value without naming any value, and forgets released tokens', async () => {
    const s = new ActionSecrets(fakeVault())
    const r = await s.stage(a, { TOKEN: 'secret-1', PW: 'secret-2' }, [])
    const token = r.ok ? r.value : null
    expect((await s.resolve(a, token)).ok).toBe(true)
    s.release(token!)
    const missing = await s.resolve(a, token)
    expect(missing.ok).toBe(false)
    expect(!missing.ok && missing.error).toContain('API token')
    expect(JSON.stringify(missing)).not.toContain('secret-')
  })

  it('uses an empty value for an optional secret without a value, but not for a required one', async () => {
    const optional = action([
      { name: 'TOKEN', label: 'API token', default: '', secret: true },
      { name: 'PROXY_PW', label: 'Proxy password', default: '', secret: true, required: false }
    ])
    const s = new ActionSecrets(fakeVault({ 'action:a1:TOKEN': 't' }))
    expect(await s.resolve(optional, null)).toEqual({ ok: true, value: { TOKEN: 't', PROXY_PW: '' } })
    const s2 = new ActionSecrets(fakeVault({ 'action:a1:PROXY_PW': 'p' }))
    expect(await s2.resolve(optional, null)).toEqual({ ok: false, error: expect.stringContaining('API token') })
  })

  it('does not use a token of another action', async () => {
    const s = new ActionSecrets(fakeVault())
    const r = await s.stage(a, { TOKEN: 'x', PW: 'y' }, [])
    const other = { ...a, id: 'a2' }
    expect((await s.resolve(other, r.ok ? r.value : null)).ok).toBe(false)
  })

  it('saves a value from the editor only for secret parameters', async () => {
    const vault = fakeVault()
    const s = new ActionSecrets(vault)
    expect(await s.save(a, 'PW', 'from-editor')).toEqual({ ok: true, value: undefined })
    expect(await s.saved(a)).toEqual(['PW'])
    expect(await s.resolve(a, null)).toEqual({ ok: false, error: expect.stringContaining('API token') })
    expect((await s.save(a, 'HOST', 'x')).ok).toBe(false)
    expect((await s.save(a, 'MISSING', 'x')).ok).toBe(false)
    expect(vault.store.has('action:a1:HOST')).toBe(false)
  })

  it('reports a failed save', async () => {
    const vault = fakeVault()
    vault.set = async () => {
      throw new Error('The password was not saved because the master password was not entered.')
    }
    const r = await new ActionSecrets(vault).stage(a, { TOKEN: 'x' }, ['TOKEN'])
    expect(r).toEqual({ ok: false, error: 'The password was not saved because the master password was not entered.' })
  })
})
