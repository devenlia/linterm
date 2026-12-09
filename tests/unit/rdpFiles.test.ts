import { describe, expect, it } from 'vitest'
import { RDP_SAVE_DEPTH_MAX, remoteFileParts, topLevelCount } from '@shared/rdpFiles'

describe('remoteFileParts', () => {
  it('splits the folder path of an entry', () => {
    expect(remoteFileParts('report.pdf')).toEqual(['report.pdf'])
    expect(remoteFileParts('image.png', 'docs\\images')).toEqual(['docs', 'images', 'image.png'])
  })

  it('never leaves the target folder', () => {
    expect(remoteFileParts('evil.txt', '..\\..\\Users')).toEqual(['_', '_', 'Users', 'evil.txt'])
    expect(remoteFileParts('..')).toEqual(['_'])
    expect(remoteFileParts('x', 'C:\\Windows')).toEqual(['C_', 'Windows', 'x'])
    expect(remoteFileParts('passwd', '/etc')).toEqual(['etc', 'passwd'])
    expect(remoteFileParts('a/b.txt')).toEqual(['a_b.txt'])
  })

  it('replaces characters and names that are not allowed on Windows', () => {
    expect(remoteFileParts('con.txt')).toEqual(['_con.txt'])
    expect(remoteFileParts('a:b?.txt')).toEqual(['a_b_.txt'])
  })

  it('rejects entries without a name or nested too deep', () => {
    expect(remoteFileParts('')).toBeNull()
    expect(remoteFileParts(' ')).toBeNull()
    expect(remoteFileParts('x', Array.from({ length: RDP_SAVE_DEPTH_MAX }, () => 'd').join('\\'))).toBeNull()
    expect(remoteFileParts('x'.repeat(300))).toBeNull()
  })
})

describe('topLevelCount', () => {
  it('counts files and folders at the root of the copied collection', () => {
    expect(topLevelCount([{ path: undefined }, { path: '' }, { path: 'docs' }, { path: 'docs\\a' }])).toBe(2)
  })
})
