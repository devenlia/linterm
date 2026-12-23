import type { DefaultTheme } from 'vitepress'

/** One version of the documentation, as listed by scripts/versions.mjs */
export interface DocsVersion {
  /** `dev` or `<major>.<minor>` */
  id: string
  label: string
  /** Path of this version on the site */
  base: string
  kind: 'latest' | 'dev' | 'old'
}

export interface DocsThemeConfig extends DefaultTheme.Config {
  docsVersion: DocsVersion
  latestVersion?: DocsVersion
}
