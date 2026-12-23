import { describe, expect, it } from 'vitest'
import { fileKind } from '@shared/fileKind'

describe('fileKind', () => {
  it.each([
    ['nginx.conf', 'config'],
    ['docker-compose.YML', 'config'],
    ['.env', 'config'],
    ['.env.production', 'config'],
    ['Dockerfile', 'config'],
    ['deploy.sh', 'script'],
    ['.bashrc', 'script'],
    ['index.html', 'code'],
    ['site.log', 'log'],
    ['syslog', 'log'],
    ['backup-2026-12.tar.gz', 'archive'],
    ['favicon.png', 'image'],
    ['server.key', 'key'],
    ['id_ed25519', 'key'],
    ['id_ed25519.pub', 'key'],
    ['README', 'text'],
    ['README.md', 'text'],
    ['app.sqlite3', 'database']
  ])('%s is a file of kind %s', (name, kind) => expect(fileKind(name)).toBe(kind))

  it('ignores the endings of rotated and saved files', () => {
    expect(fileKind('syslog.1')).toBe('log')
    expect(fileKind('access.log.2.gz')).toBe('archive')
    expect(fileKind('nginx.conf.bak')).toBe('config')
    expect(fileKind('sshd_config~')).toBe('config')
    expect(fileKind('hosts~')).toBe('config')
  })

  it('has no kind for unknown names', () => {
    for (const name of ['data', 'a.b.unknown', '.hidden', '.1', '~', '1.bak', 'constructor.constructor']) expect(fileKind(name)).toBe('other')
  })
})
