export const links = {
  docs: 'https://devenlia.github.io/linterm/',
  github: 'https://github.com/devenlia/linterm',
  releases: 'https://github.com/devenlia/linterm/releases/latest',
  changelog: 'https://github.com/devenlia/linterm/blob/main/CHANGELOG.md',
  security: 'https://github.com/devenlia/linterm/blob/main/SECURITY.md',
  architecture: 'https://github.com/devenlia/linterm/blob/main/ARCHITECTURE.md',
  checks: 'https://github.com/devenlia/linterm/actions/workflows/ci.yml',
  contributing: 'https://github.com/devenlia/linterm/blob/main/CONTRIBUTING.md',
  license: 'https://github.com/devenlia/linterm/blob/main/LICENSE',
  imprint: 'https://devenlia.com/impressum.html',
  privacyDe: 'https://devenlia.com/datenschutz.html'
} as const

export const guide = (page: string): string => `${links.docs}guide/${page}`
