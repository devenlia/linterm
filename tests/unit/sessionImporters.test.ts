import { describe, expect, it } from 'vitest'
import {
  decodeText,
  detectFormat,
  parseMobaXterm,
  parsePuttyReg,
  parseRdpFile,
  parseRemmina,
  parseSshConfig
} from '@shared/sessionImporters'
import { allSessions } from '@shared/tree'
import type { FolderNode, TreeNode } from '@shared/types'

const summary = (tree: TreeNode[]) =>
  allSessions(tree).map((s) => ({
    name: s.name,
    protocol: s.config.protocol,
    host: s.config.host,
    port: s.config.port,
    username: s.config.username,
    auth: s.config.auth,
    ...(s.config.keyPath ? { keyPath: s.config.keyPath } : {}),
    ...(s.config.domain ? { domain: s.config.domain } : {})
  }))

describe('decodeText', () => {
  it('decodes UTF-8, UTF-8 with BOM and UTF-16LE with and without BOM', () => {
    const text = 'full address:s:192.0.2.5\r\n'
    expect(decodeText(new TextEncoder().encode(text))).toBe(text)
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]))).toBe(text)
    const utf16 = new Uint8Array(Buffer.from(text, 'utf16le'))
    expect(decodeText(new Uint8Array([0xff, 0xfe, ...utf16]))).toBe(text)
    expect(decodeText(utf16)).toBe(text)
  })
})

describe('detectFormat', () => {
  it('recognizes the formats by their content', () => {
    expect(detectFormat('Windows Registry Editor Version 5.00\r\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\a]', 'x.reg')).toBe('putty')
    expect(detectFormat('[Bookmarks]\r\nSubRep=\r\n', 'x.mxtsessions')).toBe('mobaxterm')
    expect(detectFormat('[remmina]\nserver=a\n', 'a.remmina')).toBe('remmina')
    expect(detectFormat('full address:s:a\n', 'a.txt')).toBe('rdp')
    expect(detectFormat('Host web\n  HostName 192.0.2.1\n', 'config')).toBe('sshConfig')
    expect(detectFormat('hello', 'notes.txt')).toBeNull()
    // A registry export of another program is not a PuTTY export
    expect(detectFormat('Windows Registry Editor Version 5.00\r\n[HKEY_CURRENT_USER\\Software\\Other]', 'x.reg')).toBeNull()
  })
})

describe('OpenSSH config', () => {
  const config = `
# Global defaults
User demo

Host web1 web2
  HostName %h.example.com
  Port 2222

Host db
  HostName=192.0.2.20
  User alice
  IdentityFile "~/.ssh/id_ed25519"

Host *.internal !skip.internal
  User ops

Host *
  User root
  IdentityFile ~/.ssh/fallback

Match host bastion
  User nobody
`

  it('imports every host alias without wildcards and applies matching patterns', () => {
    const r = parseSshConfig(config)
    expect(summary(r.tree)).toEqual([
      { name: 'web1', protocol: 'ssh', host: 'web1.example.com', port: 2222, username: 'demo', auth: 'key', keyPath: '~/.ssh/fallback' },
      { name: 'web2', protocol: 'ssh', host: 'web2.example.com', port: 2222, username: 'demo', auth: 'key', keyPath: '~/.ssh/fallback' },
      { name: 'db', protocol: 'ssh', host: '192.0.2.20', port: 22, username: 'demo', auth: 'key', keyPath: '~/.ssh/id_ed25519' }
    ])
  })

  it('uses the first value as OpenSSH does and the agent when no key is set', () => {
    const r = parseSshConfig('Host a\n  User alice\nHost *\n  User root\n')
    expect(summary(r.tree)).toEqual([{ name: 'a', protocol: 'ssh', host: 'a', port: 22, username: 'alice', auth: 'agent' }])
  })

  it('skips hosts with invalid names', () => {
    expect(parseSshConfig('Host bad\n  HostName "two words"\n').tree).toEqual([])
  })
})

describe('PuTTY registry export', () => {
  const reg = [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings]',
    '"HostName"=""',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Web%20server]',
    '"HostName"="web1.example.com"',
    '"PortNumber"=dword:00000016',
    '"UserName"="alice"',
    '"Protocol"="ssh"',
    '"PublicKeyFile"="C:\\\\Users\\\\alice\\\\key.ppk"',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Switch]',
    '"HostName"="192.0.2.30"',
    '"Protocol"="telnet"',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Printer]',
    '"HostName"="192.0.2.32"',
    '"PortNumber"=dword:0000238c',
    '"Protocol"="raw"',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Console]',
    '"HostName"=""',
    '"Protocol"="serial"',
    '"SerialLine"="COM4"',
    '"SerialSpeed"=dword:0001c200',
    '"SerialDataBits"=dword:00000007',
    '"SerialStopHalfbits"=dword:00000004',
    '"SerialParity"=dword:00000002',
    '"SerialFlowControl"=dword:00000002',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Old%20Unix]',
    '"HostName"="192.0.2.33"',
    '"Protocol"="rlogin"',
    '',
    '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Inline%20user]',
    '"HostName"="demo@192.0.2.31"',
    '"PortNumber"=dword:000008ae',
    ''
  ].join('\r\n')

  it('imports SSH, Telnet and serial sessions and counts other protocols as unsupported', () => {
    const r = parsePuttyReg(reg)
    expect(summary(r.tree)).toEqual([
      { name: 'Web server', protocol: 'ssh', host: 'web1.example.com', port: 22, username: 'alice', auth: 'key', keyPath: 'C:\\Users\\alice\\key.ppk' },
      { name: 'Switch', protocol: 'telnet', host: '192.0.2.30', port: 23, username: '', auth: 'password' },
      { name: 'Printer', protocol: 'telnet', host: '192.0.2.32', port: 9100, username: '', auth: 'password' },
      { name: 'Console', protocol: 'serial', host: 'COM4', port: 1, username: '', auth: 'password' },
      { name: 'Inline user', protocol: 'ssh', host: '192.0.2.31', port: 2222, username: 'demo', auth: 'password' }
    ])
    const config = (name: string) => r.tree.flatMap((n) => (n.kind === 'session' && n.name === name ? [n.config] : []))[0]
    expect(config('Switch')?.telnetRaw).toBeUndefined()
    expect(config('Printer')?.telnetRaw).toBe(true)
    expect(config('Console')?.serial).toMatchObject({ baudRate: 115200, dataBits: 7, stopBits: 2, parity: 'even', flowControl: 'rtscts' })
    expect(r.unsupported).toBe(1)
  })
})

describe('MobaXterm export', () => {
  const moba = [
    '[Bookmarks]',
    'SubRep=',
    'ImgNum=42',
    'web1=#109#0%web1.example.com%22%alice%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10%0%0%-1%15%236,236,236%30,30,30%180,180,240%0%-1%0%%xterm%-1%-1%_Std_Colors_0_%80%24%0%1%-1%<none>%%0%1%-1#0# #-1',
    '',
    '[Bookmarks_1]',
    'SubRep=Production\\Windows',
    'ImgNum=41',
    'dc1=#91#4%192.0.2.40%3389%EXAMPLE\\alice%0%-1%-1%-1%-1%0%0%-1%%%%%0%0%%-1%%-1%-1%0%-1%0%-1%0%%0%-1%-1%0#MobaFont%10%0%0%-1%15%236,236,236%30,30,30%180,180,240%0%-1%0%%xterm%-1%-1%_Std_Colors_0_%80%24%0%1%-1%<none>%%0%1%-1#0# #-1',
    'vnc1=#128#5%192.0.2.41%5900%-1%0%0%0%%%%%%%%#MobaFont%10%0%0%-1%15%236,236,236%30,30,30%180,180,240%0%-1%0%%xterm%-1%-1%_Std_Colors_0_%80%24%0%1%-1%<none>%%0%1%-1#0# #-1',
    'files=#140#7%192.0.2.42%2222%demo%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10#0# #-1',
    ''
  ].join('\r\n')

  it('imports SSH, SFTP, RDP and VNC sessions with their folders', () => {
    const r = parseMobaXterm(moba)
    expect(summary(r.tree)).toEqual([
      { name: 'web1', protocol: 'ssh', host: 'web1.example.com', port: 22, username: 'alice', auth: 'password' },
      { name: 'dc1', protocol: 'rdp', host: '192.0.2.40', port: 3389, username: 'alice', auth: 'password', domain: 'EXAMPLE' },
      { name: 'vnc1', protocol: 'vnc', host: '192.0.2.41', port: 5900, username: '', auth: 'password' },
      { name: 'files', protocol: 'sftp', host: '192.0.2.42', port: 2222, username: 'demo', auth: 'password' }
    ])
    expect(r.unsupported).toBe(0)
    const prod = r.tree[1] as FolderNode
    expect(prod.name).toBe('Production')
    expect((prod.children[0] as FolderNode).name).toBe('Windows')
  })
})

describe('.rdp file', () => {
  it('reads address, port, username and domain', () => {
    const rdp = 'screen mode id:i:2\r\nfull address:s:rdp.example.com:3390\r\nusername:s:EXAMPLE\\alice\r\n'
    expect(summary(parseRdpFile(rdp, 'Terminal server.rdp').tree)).toEqual([
      { name: 'Terminal server', protocol: 'rdp', host: 'rdp.example.com', port: 3390, username: 'alice', auth: 'password', domain: 'EXAMPLE' }
    ])
  })

  it('counts a file without an address as unsupported', () => {
    expect(parseRdpFile('screen mode id:i:2\n', 'x.rdp')).toEqual({ tree: [], unsupported: 1 })
  })
})

describe('Remmina profile', () => {
  it('imports an RDP profile with its group', () => {
    const profile = '[remmina]\nname=Desktop\nprotocol=RDP\nserver=192.0.2.50\nusername=alice\ndomain=EXAMPLE\ngroup=Office/Windows\n'
    const r = parseRemmina(profile)
    expect(summary(r.tree)).toEqual([
      { name: 'Desktop', protocol: 'rdp', host: '192.0.2.50', port: 3389, username: 'alice', auth: 'password', domain: 'EXAMPLE' }
    ])
    expect((r.tree[0] as FolderNode).name).toBe('Office')
  })

  it('imports an SSH profile with a key file, a VNC profile, and skips other types', () => {
    const ssh = '[remmina]\nname=Shell\nprotocol=SSH\nserver=192.0.2.51:2200\nusername=demo\nssh_auth=1\nssh_privatekey=/home/demo/.ssh/id_ed25519\n'
    expect(summary(parseRemmina(ssh).tree)).toEqual([
      { name: 'Shell', protocol: 'ssh', host: '192.0.2.51', port: 2200, username: 'demo', auth: 'key', keyPath: '/home/demo/.ssh/id_ed25519' }
    ])
    expect(summary(parseRemmina('[remmina]\nprotocol=VNC\nserver=192.0.2.52\n').tree)).toEqual([
      { name: '192.0.2.52', protocol: 'vnc', host: '192.0.2.52', port: 5900, username: '', auth: 'password' }
    ])
    expect(parseRemmina('[remmina]\nprotocol=SPICE\nserver=192.0.2.52\n')).toEqual({ tree: [], unsupported: 1 })
  })
})
