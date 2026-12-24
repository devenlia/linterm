import { defineConfig } from 'astro/config'

export default defineConfig({
  site: 'https://linterm.devenlia.com',
  trailingSlash: 'never',
  build: {
    // /pricing instead of /pricing/, nginx adds the extension (deploy/nginx.conf)
    format: 'file',
    // One external stylesheet, so that the Content-Security-Policy needs no 'unsafe-inline'
    inlineStylesheets: 'never'
  }
})
