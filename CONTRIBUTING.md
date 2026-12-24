# Contributing to LinTerm

Bug reports, ideas and pull requests are welcome. [ARCHITECTURE.md](ARCHITECTURE.md) gives an overview of how the app is built.

## Development setup

Requirements: Node.js ≥ 22; for the native module `node-pty` also `python3`, `make` and `g++`.

```bash
npm install          # also builds the native modules for Electron
npm run dev          # start the app with hot reload
npm run check        # type check, linter, unit and integration tests
npm run test:e2e     # end-to-end tests of the real app (Playwright, headless)
npm run dist:linux   # build .deb and .AppImage
npm run dist:win     # Windows: installer (needs Wine) and ZIP
npm run dist:mac     # macOS: ZIP for Intel and Apple Silicon
npm run dist:all     # everything
npm run logo         # regenerate icons from build/logo.svg
```

**Cross-building on Linux:** the Windows installer and the program icon need [Wine](https://www.winehq.org/); without Wine only the ZIP is built. macOS apps are ad-hoc signed with [rcodesign](https://github.com/indygreg/apple-platform-rs) if it is installed (`cargo install apple-codesign`); unsigned apps do not start on Apple Silicon. The release workflow builds all three systems on their own runners.

## Tests

No real SSH or RDP server is needed. The project brings its own test servers in `tests/support/`: a small SSH server (`testServer.ts`, with SFTP, sudo emulation and real command execution) and an emulated RDP server (`fakeRdp.ts`) that speaks X.224 and TLS and checks that IronRDP starts the login. There are also a small VNC server (`fakeVnc.ts`), a Telnet server (`fakeTelnet.ts`) and a virtual serial port (`serialDevice.ts`, Linux only).

The end-to-end tests run without a visible window (`--ozone-platform=headless`) and always in English. `LINTERM_E2E_VISIBLE=1` shows the windows; `LINTERM_E2E_EXE=release/linux-unpacked/linterm` tests the packaged app; build it with `LINTERM_NO_FUSES=1` for that, because the Electron fuses of release builds turn off the inspector that Playwright uses.

## Pull requests

- Keep changes focused; one topic per pull request.
- `npm run check` and `npm run test:e2e` must pass. CI runs both on Linux and Windows for every pull request. On macOS it runs them for every push to `main`, and for pull requests only if they change macOS-specific code; otherwise the `macOS` check is shown as skipped and does not block the merge. The list of paths is in [`ci.yml`](.github/workflows/ci.yml): extend it when you add code that behaves differently on macOS. Maintainers can start the workflow by hand to test any branch on all three systems.
- Add or update tests for new behavior.
- **Docs:** describe new features and changed behavior for users in [`docs/guide/`](docs/guide/) in the same pull request. The docs are built with [VitePress](https://vitepress.dev/): `cd docs && npm install && npm run dev` starts a local preview, `npm run build` checks the links. New pages are added to [`docs/sidebar.json`](docs/sidebar.json). `npm run docs:screenshots` retakes the screenshots with example data and the test servers (Linux only); `npm run docs:screenshots -- -g palette` retakes only some of them. If a change needs no documentation, state the reason in the pull request.
- **Texts:** write UI texts in English with `t('…')`, with placeholders such as `t('Connecting to {target} …', { target })`, and add the German translation to [`src/shared/locales/de.ts`](src/shared/locales/de.ts). A unit test fails if a translation is missing or no longer used, or if placeholders do not match. Keep the tone neutral and professional (full sentences, no casual phrases, formal “Sie” in German); see “UI texts: professional tone” in [CLAUDE.md](CLAUDE.md).

## Documentation versions

The [documentation site](https://devenlia.github.io/linterm/) shows the latest release, the development version (`main`, under `/dev/`) and older minor versions (under `/<major>.<minor>/`, from 1.3 on). [`docs.yml`](.github/workflows/docs.yml) builds and publishes all of them after every change to the docs on `main` and after every release. `cd docs && npm run build:site` does the same locally; it needs all tags (`git fetch --tags`).

- The release tag is the frozen documentation of a version. Each minor version has one entry, built from its newest tag. Pages, screenshots and the sidebar come from the tag, the design and the version menu from `main`.
- To correct the documentation of a released version, create the branch `docs/<major>.<minor>` (for example `docs/1.3`) from its newest tag, commit the correction there and in `main`, and start the workflow "Docs" by hand on `main`. The branch is used instead of the tag until a newer patch release of that version exists; for a later correction, merge the new tag into the branch.

## Website

The product website is in [`website/`](website/) and separate from the documentation. [website/README.md](website/README.md) describes the setup and the deployment.

## Releases

Before a release, the documentation on `main` must describe all changes since the last release, because the release tag freezes it.

Maintainers create a GitHub release with a tag like `v1.2.3`. The workflow [`release.yml`](.github/workflows/release.yml) builds the packages for Linux, Windows and macOS on GitHub's runners and attaches them to the release (about 15 minutes); the version is taken from the tag. Official macOS releases are signed with a Developer ID and notarized; the workflow needs the secrets listed at the top of [`build.yml`](.github/workflows/build.yml) for that. Without them, for example in a fork, the Mac app is only ad-hoc signed.

After every push to `main` that changes more than docs (and once an hour as a fallback), a workflow builds a development version (for example `1.1.3-dev.42.gabc1234`) and publishes it as the pre-release [`dev`](https://github.com/devenlia/linterm/releases/tag/dev), which replaces the previous one ([`dev-release.yml`](.github/workflows/dev-release.yml)). If a platform cannot be built (for example no macOS runner is available), the other platforms are still published and the release notes name the missing one. Development builds are for testing only and are never offered by the update notice. A development build shows the notice when a regular release is newer than the version it is based on.
