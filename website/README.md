# LinTerm website

The product website at `linterm.devenlia.com`: a static site built with [Astro](https://astro.build), without client-side JavaScript, cookies or requests to other servers. The user documentation is a separate site in [docs/](../docs).

```sh
cd website
npm ci
npm run dev      # http://localhost:4321
npm run check    # types
npm test         # unit tests
npm run build    # dist/
```

- The build asks GitHub for the latest release and links its packages. It fails if a package is missing.
- Screenshots come from `docs/screenshots/`. The dark versions are in `src/assets/`; the picture of the remote desktop exists only in light mode.
- Texts follow the rules for UI texts in [CLAUDE.md](../CLAUDE.md).

## Deployment

[website.yml](../.github/workflows/website.yml) checks the website in pull requests. It publishes it from `main` and after each release, but only when the repository variable `WEBSITE_DEPLOY` is `true`.

Set up the server once:

1. Create a DNS record for `linterm.devenlia.com` that points to the web server.
2. Create `/var/www/linterm.devenlia.com` and a user that owns it. In its `authorized_keys`, put `command="rrsync -wo /var/www/linterm.devenlia.com",restrict` in front of the key: the workflow copies to `./`, which this command sets to the website folder, and the key can be used for nothing else.
3. Issue a certificate, for example with `certbot certonly --webroot -w /var/www/certbot -d linterm.devenlia.com`. Until the certificate exists, enable only the first server block of [deploy/nginx.conf](deploy/nginx.conf).
4. Install [deploy/nginx.conf](deploy/nginx.conf), run `nginx -t` and reload nginx.
5. Add these settings under **Settings › Secrets and variables › Actions** of the repository:

| Name | Type | Value |
| --- | --- | --- |
| `WEBSITE_SSH_KEY` | Secret | Private key of the user |
| `WEBSITE_KNOWN_HOSTS` | Secret | Output of `ssh-keyscan <server>`, compared with the key on the server |
| `WEBSITE_SSH_TARGET` | Secret | `<user>@<server>` |
| `WEBSITE_DEPLOY` | Variable | `true` |

The server logs must be deleted after 30 days at the latest, as stated on the privacy page.
