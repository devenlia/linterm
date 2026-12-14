# Contributing to LinTerm

Thanks for helping! Bug reports, ideas and pull requests are welcome.

## Development setup

Requirements: Node.js ≥ 22; for the native module `node-pty` also `python3`, `make` and `g++`.

```bash
npm install        # also builds the native modules for Electron
npm run dev        # start the app with hot reload
npm run check      # type check, linter, unit and integration tests
npm run test:e2e   # end-to-end tests of the real app (headless)
```

No real SSH or RDP server is needed for the tests – the project brings its own test servers (`tests/support/`).

## Pull requests

- Keep changes focused; one topic per pull request.
- `npm run check` and `npm run test:e2e` must pass (CI runs both).
- Add or update tests for new behavior.
- **Docs:** describe new features and changed behavior for users in [`docs/guide/`](docs/guide/) in the same pull request. `cd docs && npm install && npm run dev` starts a local preview, `npm run build` checks the links.
- **Texts:** write UI texts in English with `t('…')` and add the German translation to `src/shared/locales/de.ts` – a unit test fails if one is missing. Keep the tone neutral and professional (full sentences, no casual phrases, formal “Sie” in German); see “UI texts: professional tone” in [CLAUDE.md](CLAUDE.md).

## Releases

Maintainers create a GitHub release with a tag like `v1.2.3`. The release workflow builds the packages for Linux, Windows and macOS and attaches them to the release; the version is taken from the tag.

After every push to `main` that changes more than docs (and once an hour as a fallback), a workflow builds a development version (for example `1.1.3-dev.42.gabc1234`) and publishes it as the pre-release [`dev`](https://github.com/devenlia/linterm/releases/tag/dev), which replaces the previous one ([`dev-release.yml`](.github/workflows/dev-release.yml)). If a platform cannot be built (for example no macOS runner is available), the other platforms are still published and the release notes name the missing one. It is for testing only and is never offered by the update notice.
