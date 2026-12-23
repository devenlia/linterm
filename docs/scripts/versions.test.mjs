import assert from 'node:assert/strict'
import test from 'node:test'
import { menuEntries, newestTagPerMinor } from './versions.mjs'

test('takes the newest patch release of each minor version, newest version first', () => {
  assert.deepEqual(newestTagPerMinor(['v1.3.0', 'v1.10.0', 'v1.3.10', 'v1.3.9', 'v2.0.0']), [
    { id: '2.0', tag: 'v2.0.0' },
    { id: '1.10', tag: 'v1.10.0' },
    { id: '1.3', tag: 'v1.3.10' }
  ])
})

test('ignores tags that are not releases', () => {
  assert.deepEqual(newestTagPerMinor(['dev', 'v1.4.0-beta.1', '1.4.0', 'v1.4']), [])
})

test('puts the latest release at the root, the others below it', () => {
  const entries = menuEntries(['1.4', '1.3'], '/linterm/')
  assert.deepEqual(
    entries.map((e) => [e.id, e.base, e.kind]),
    [
      ['1.4', '/linterm/', 'latest'],
      ['dev', '/linterm/dev/', 'dev'],
      ['1.3', '/linterm/1.3/', 'old']
    ]
  )
})

test('offers only the development version without a release', () => {
  assert.deepEqual(
    menuEntries([], '/linterm/').map((e) => e.id),
    ['dev']
  )
})
