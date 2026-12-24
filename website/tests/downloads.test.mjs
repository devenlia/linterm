import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toDownloads } from '../src/lib/downloads.mjs'

const release = (tag, names) => ({
  tag_name: tag,
  assets: names.map((name) => ({ name, browser_download_url: `https://github.com/devenlia/linterm/releases/download/${tag}/${name}` }))
})
const names = (product, deb, v) => [
  `${product}-${v}-linux-x86_64.AppImage`,
  `${product}-${v}-mac-arm64.dmg`,
  `${product}-${v}-mac-arm64.zip`,
  `${product}-${v}-mac-x64.dmg`,
  `${product}-${v}-mac-x64.zip`,
  `${product}-${v}-windows-x64-setup.exe`,
  `${product}-${v}-windows-x64.zip`,
  `${deb}_${v}_amd64.deb`
]

test('finds every package, also after a change of the product name', () => {
  for (const [product, deb] of [['LinTerm', 'linterm'], ['LinTerm-Community-Edition', 'linterm-community']]) {
    const { version, systems } = toDownloads(release('v1.4.0', names(product, deb, '1.4.0')))
    assert.equal(version, '1.4.0')
    assert.deepEqual(systems.map((s) => s.name), ['Windows', 'Linux', 'macOS'])
    const files = systems.flatMap((s) => s.files.map((f) => f.url.split('/').pop()))
    assert.deepEqual(files, [
      `${product}-1.4.0-windows-x64-setup.exe`,
      `${product}-1.4.0-windows-x64.zip`,
      `${deb}_1.4.0_amd64.deb`,
      `${product}-1.4.0-linux-x86_64.AppImage`,
      `${product}-1.4.0-mac-arm64.dmg`,
      `${product}-1.4.0-mac-x64.dmg`
    ])
  }
})

test('stops the build when a package is missing', () => {
  const incomplete = release('v1.4.0', names('LinTerm', 'linterm', '1.4.0').filter((n) => !n.endsWith('.deb')))
  assert.throws(() => toDownloads(incomplete), /_amd64\.deb/)
})

test('rejects download addresses outside the repository', () => {
  const r = release('v1.4.0', names('LinTerm', 'linterm', '1.4.0'))
  r.assets.forEach((a) => (a.browser_download_url = 'https://example.com/' + a.name))
  assert.throws(() => toDownloads(r), /Unexpected download address/)
})
