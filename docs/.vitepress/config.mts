import { defineConfig } from 'vitepress'

// User documentation for LinTerm, published on GitHub Pages by .github/workflows/docs.yml.
// Pages live in docs/guide/. The README and screenshots in docs/screenshots/ are shared with GitHub.
export default defineConfig({
  lang: 'en-US',
  title: 'LinTerm',
  description: 'User documentation for LinTerm, the SSH, SFTP and RDP client for Linux, Windows and macOS.',
  base: '/linterm/',
  cleanUrls: true,
  lastUpdated: true,
  head: [['link', { rel: 'icon', type: 'image/png', href: '/linterm/logo.png' }]],
  themeConfig: {
    logo: '/logo.png',
    nav: [
      { text: 'Guide', link: '/guide/installation', activeMatch: '/guide/' },
      { text: 'Download', link: 'https://github.com/devenlia/linterm/releases/latest' },
      { text: 'Changelog', link: 'https://github.com/devenlia/linterm/blob/main/CHANGELOG.md' }
    ],
    sidebar: {
      '/guide/': [
        {
          text: 'Getting started',
          items: [
            { text: 'Installation', link: '/guide/installation' },
            { text: 'First steps', link: '/guide/first-steps' },
            { text: 'Keyboard shortcuts', link: '/guide/shortcuts' }
          ]
        },
        {
          text: 'Sessions',
          items: [
            { text: 'Session tree', link: '/guide/sessions' },
            { text: 'Import and export', link: '/guide/import-export' },
            { text: 'Shared session files', link: '/guide/shared-sessions' }
          ]
        },
        {
          text: 'Connections',
          items: [
            { text: 'Saved credentials', link: '/guide/credentials' },
            { text: 'SSH and terminal', link: '/guide/ssh' },
            { text: 'File browser (SFTP)', link: '/guide/files' },
            { text: 'Remote desktop (RDP)', link: '/guide/rdp' },
            { text: 'Local terminal', link: '/guide/local-terminal' }
          ]
        },
        {
          text: 'Automation',
          items: [{ text: 'Actions', link: '/guide/actions' }]
        },
        {
          text: 'Reference',
          items: [
            { text: 'Passwords and security', link: '/guide/security' },
            { text: 'Settings', link: '/guide/settings' },
            { text: 'Logs', link: '/guide/logs' },
            { text: 'FAQ', link: '/guide/faq' }
          ]
        }
      ]
    },
    socialLinks: [{ icon: 'github', link: 'https://github.com/devenlia/linterm' }],
    editLink: {
      pattern: 'https://github.com/devenlia/linterm/edit/main/docs/:path',
      text: 'Edit this page on GitHub'
    },
    search: { provider: 'local' },
    outline: { level: [2, 3] },
    footer: {
      message: 'Released under the MIT License.',
      copyright: '© 2026 Devenlia'
    }
  }
})
