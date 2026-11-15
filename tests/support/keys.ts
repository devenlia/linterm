import { utils } from 'ssh2'

type Opts = { passphrase?: string; cipher?: string; rounds?: number; comment?: string }

/**
 * ssh2s generateKeyPairSync erzeugt gelegentlich (~0,3 %) einen fehlerhaften Schlüssel.
 * Für stabile Tests wird jeder Schlüssel geprüft und notfalls neu erzeugt.
 */
export function genKey(opts: Opts = {}): { private: string; public: string } {
  for (let i = 0; i < 20; i++) {
    const k = utils.generateKeyPairSync('ed25519', opts as never)
    const priv = utils.parseKey(k.private, opts.passphrase)
    const pub = utils.parseKey(k.public)
    if (!(priv instanceof Error) && !(pub instanceof Error)) return k
  }
  throw new Error('Konnte keinen gültigen Testschlüssel erzeugen')
}
