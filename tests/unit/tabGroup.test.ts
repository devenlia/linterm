import { describe, expect, it } from 'vitest'
import { pinnedFirst, tabsToClose } from '@shared/tabGroup'

const pinned =
  (...ids: string[]) =>
  (id: string): boolean =>
    ids.includes(id)

describe('pinnedFirst', () => {
  it('moves pinned tabs to the front and keeps the order otherwise', () => {
    expect(pinnedFirst(['a', 'b', 'c', 'd'], pinned('d', 'b'))).toEqual(['b', 'd', 'a', 'c'])
    expect(pinnedFirst(['a', 'b'], pinned())).toEqual(['a', 'b'])
  })
})

describe('tabsToClose', () => {
  const tabs = ['p', 'a', 'b', 'c', 'd']

  it('closes the others or only one side, never the tab itself', () => {
    expect(tabsToClose(tabs, 'b', 'others', pinned())).toEqual(['p', 'a', 'c', 'd'])
    expect(tabsToClose(tabs, 'b', 'left', pinned())).toEqual(['p', 'a'])
    expect(tabsToClose(tabs, 'b', 'right', pinned())).toEqual(['c', 'd'])
  })

  it('keeps pinned tabs', () => {
    expect(tabsToClose(tabs, 'b', 'others', pinned('p'))).toEqual(['a', 'c', 'd'])
    expect(tabsToClose(tabs, 'a', 'left', pinned('p'))).toEqual([])
    expect(tabsToClose(['p', 'q', 'a'], 'p', 'right', pinned('p', 'q'))).toEqual(['a'])
  })

  it('returns nothing at the ends and for unknown tabs', () => {
    expect(tabsToClose(tabs, 'p', 'left', pinned())).toEqual([])
    expect(tabsToClose(tabs, 'd', 'right', pinned())).toEqual([])
    expect(tabsToClose(tabs, 'x', 'others', pinned())).toEqual([])
  })
})
