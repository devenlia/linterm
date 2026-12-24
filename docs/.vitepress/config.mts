import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfigWithTheme } from 'vitepress'
import type { DocsThemeConfig, DocsVersion } from './versions'

// User documentation for LinTerm Community Edition, published on GitHub Pages by .github/workflows/docs.yml.
// Pages live in docs/guide/. The README and screenshots in docs/screenshots/ are shared with GitHub.
//
// scripts/build-site.mjs builds the site once per LinTerm version: the pages, screenshots and
// sidebar.json come from that version, this folder (.vitepress) always comes from the current
// checkout. It passes the versions in DOCS_VERSIONS and the one to build in DOCS_VERSION.
// Without these variables (npm run dev, npm run build) this is the development version.

const SITE = 'https://devenlia.github.io'
const DEV: DocsVersion = { id: 'dev', label: 'Development version', base: '/linterm/dev/', kind: 'dev' }

const versions: DocsVersion[] = process.env.DOCS_VERSIONS ? JSON.parse(process.env.DOCS_VERSIONS) : [DEV]
const current = versions.find((v) => v.id === (process.env.DOCS_VERSION ?? DEV.id))
if (!current) throw new Error(`Unknown documentation version ${process.env.DOCS_VERSION}`)
const latest = versions.find((v) => v.kind === 'latest')

interface SidebarGroup {
  text: string
  items: { text: string; link: string }[]
}

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Pages in the sidebar. Version 1.3.0 has no sidebar.json and gets the current one without later pages. */
function sidebar(): SidebarGroup[] {
  const own = join(docsDir, 'sidebar.json')
  const file = existsSync(own) ? own : process.env.DOCS_FALLBACK_SIDEBAR
  if (!file) throw new Error('sidebar.json is missing')
  const groups: SidebarGroup[] = JSON.parse(readFileSync(file, 'utf8'))
  if (file === own) return groups
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => existsSync(join(docsDir, `${i.link}.md`))) }))
    .filter((g) => g.items.length > 0)
}

export default defineConfigWithTheme<DocsThemeConfig>({
  lang: 'en-US',
  title: 'LinTerm Community Edition',
  description: 'User documentation for LinTerm Community Edition, the SSH, SFTP and RDP client for Linux, Windows and macOS.',
  base: current.base,
  cleanUrls: true,
  lastUpdated: true,
  head: [
    ['link', { rel: 'icon', type: 'image/png', href: `${current.base}logo.png` }],
    // Search engines should only list the documentation of the latest release
    ...(current.kind === 'latest' ? [] : [['meta', { name: 'robots', content: 'noindex' }] as [string, Record<string, string>]])
  ],
  themeConfig: {
    docsVersion: current,
    latestVersion: latest && { ...latest, base: SITE + latest.base },
    logo: '/logo.png',
    nav: [
      {
        text: current.label,
        // Full URLs: every version is a site of its own, so the router must not handle these links
        items: versions.map((v) => ({ text: v.label, link: SITE + v.base, target: '_self', noIcon: true }))
      },
      { text: 'Guide', link: '/guide/installation', activeMatch: '/guide/' },
      { text: 'Download', link: 'https://github.com/devenlia/linterm/releases/latest' },
      { text: 'Changelog', link: 'https://github.com/devenlia/linterm/blob/main/CHANGELOG.md' }
    ],
    sidebar: { '/guide/': sidebar() },
    socialLinks: [{ icon: 'github', link: 'https://github.com/devenlia/linterm' }],
    // Released documentation is frozen, so only the development version can be edited
    editLink:
      current.kind === 'dev'
        ? {
            pattern: 'https://github.com/devenlia/linterm/edit/main/docs/:path',
            text: 'Edit this page on GitHub'
          }
        : undefined,
    search: { provider: 'local' },
    outline: { level: [2, 3] },
    footer: {
      message: 'Released under the MIT License.',
      copyright: '© 2026 Devenlia'
    }
  }
})
