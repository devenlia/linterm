# LinTerm – notes for Claude

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks (`npm run check`, `npm run test:e2e`) and the rules for UI texts and translations.

## Branches, pull requests and releases

- **Larger changes and any change in behavior go on a new branch**, never directly on `main`. That includes features, bug fixes that change what the app does, security fixes, and changes to settings, file formats or the release workflow.
  - Name the branch after the topic, e.g. `fix/sftp-download-names` or `feature/session-import`.
  - Commit there, push the branch and open a pull request against `main` (`gh pr create`, using [the PR template](.github/pull_request_template.md)).
  - In the PR description, write what changed for users, so it can go into the release notes.
- **Every branch gets its own git worktree.** Several agents may work in this repository at the same time, so never switch branches or edit files in the main checkout (it stays on `main` and belongs to the user) or in another agent's worktree.
  - Create it next to the main checkout from the latest `main`: `git fetch origin && git worktree add -b fix/sftp-download-names ../LinTerm-fix-sftp-download-names origin/main`, then run `npm install` inside it (`node_modules` and native modules are not shared).
  - Do all edits, checks, commits and pushes from inside that worktree.
  - Only touch branches and worktrees you created yourself. Before you create one, check `git worktree list` and `git branch -a` so you do not reuse a name another agent is working on.
  - After the PR is merged, and only when the user asks for cleanup, remove your worktree (`git worktree remove ../LinTerm-<topic>`) and the local branch (`git branch -D <branch>`; `-D` because PRs are squash merged).
- **Never merge pull requests.** The maintainer reviews and merges them.
- **Make releases only when the maintainer explicitly asks for that release.** Without that, do not bump the version in `package.json`, edit the version headings in `CHANGELOG.md`, create or push tags, or create GitHub releases. Approval covers one release only, not later ones. This rule is about versioned releases: the rolling pre-release `dev` is created automatically by [dev-release.yml](.github/workflows/dev-release.yml) after every push to `main` (with an hourly fallback) and needs no approval (never create, edit or delete it by hand). When asked:
  - Release only what is merged on `main`, and only after `npm run check` passes and CI on `main` is green.
  - The documentation must be complete: before the release commit, compare `docs/guide/` with all changes since the last release and add what is missing (in a pull request, merged before the release). The release tag freezes the documentation of that version.
  - In one commit `Release x.y.z`, bump the version (`npm version x.y.z --no-git-tag-version`, updates `package.json` and `package-lock.json`) and add a `## x.y.z` section to `CHANGELOG.md` that describes the changes for users.
  - Push to `main`, then create the GitHub release with the tag `vx.y.z` (`gh release create`) using the changelog section as notes. The release workflow builds and attaches the packages; check that it succeeds. Also check that the new version is shown as the latest release on the [documentation site](https://devenlia.github.io/linterm/).
- Small changes that do not change behavior (typos, docs, comments) may go directly to `main`, but only when the user asks for a commit.
- Before every commit and every PR that changes the app (source code, tests, dependencies, build or release configuration), `npm run check` must pass. Run `npm run test:e2e` too when the change touches the UI, IPC, SSH, SFTP or RDP. If a check fails or was skipped, say so in the PR – never hide it.
- Changes that do not affect the app (docs such as README, CLAUDE.md, CONTRIBUTING.md, issue/PR templates) need no checks.
- Commit messages: English, one line summary in the style of the history (`Area: what changed`, e.g. `SFTP: reject unsafe file names from the server when downloading`), body only when the reason is not obvious.

## Language

- This is a public English project. UI texts, docs, commit messages, PR texts, issue replies and **new code comments** are in English.
- Older code still has German comments. Translate them only in lines you touch anyway – no repo-wide translation PRs mixed with other changes.
- German appears only in `src/shared/locales/de.ts` (see CONTRIBUTING.md).

## UI texts: professional tone

Every text the user sees (labels, hints, dialogs, toasts, error messages, the first-start notices) must read like professional enterprise software. Apply this to every new or changed text, in both languages:

- **Neutral and factual.** No casual phrases, jokes, exclamation marks or chatty asides ("Nothing protects you from mistakes", "Tip:", "Hello!"). Do not speak about the user's feelings or intentions.
- **Errors:** say what happened, then what to do. Full sentences: "Connection to {where} was refused. Verify that an SSH server is running on port {port}." Possible causes as a sentence ("The key may be locked in the agent."), not as a question in parentheses ("(key locked?)").
- **Instructions** in the imperative without "please": "Enter a name.", "Select a key file." – "Please try again." is fine after a failed login.
- **No shorthand** like "Empty = ask when connecting" or "0 = off" in sentences; write "Leave empty to be asked when connecting". Use "for example" / "e.g.", not dashes, to add details.
- **Consistent terms:** session, host, key, passphrase, keyring, sudo mode, action, attached files; "Select" (not "Choose") for picking files or items; "Incorrect" (not "Wrong") password/passphrase; "&" only in fixed names such as "SSH & Keys".
- **Sentence case** for labels and buttons, "…" (with a space) for entries that open a dialog.
- **German** (`de.ts`): always the formal "Sie" form, never "du". Use the same terms as the rest of `de.ts` (Sitzung – never “Session” –, Schlüsselbund, Host-Schlüssel, Anmeldung) and German quotes „…“.
- Privacy and update notices: state precisely what is and is not sent or done, without marketing language.

## Security baseline

LinTerm handles SSH keys, passwords and remote sessions. Treat every change as security relevant.

- **Electron hardening stays on.** Never weaken `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` or the preload-only API ([src/main/app.ts](src/main/app.ts)). No `remote` module, no `webSecurity: false`, no loading remote content into the app window.
- **IPC:** every channel is declared in [src/shared/api.ts](src/shared/api.ts), exposed via [src/preload/index.ts](src/preload/index.ts) and registered in [src/main/ipc.ts](src/main/ipc.ts) with `handle`/`on` **and a zod schema for every argument** (with sensible size limits). The renderer is untrusted; the main process validates everything.
- **Secrets** (passwords, passphrases, sudo passwords, private key contents) stay in the main process; stored ones only via [Secrets](src/main/store/Secrets.ts). Never send them to the renderer, never log them, never put them in error messages, toasts, test snapshots or files on disk in plain text.
- **Data from servers is untrusted:** file names, paths, terminal output, host keys and RDP data. Validate before using it in file system paths (no `..`, no absolute paths, stay inside the target folder), shell commands or the UI.
- **Shell commands** sent to a remote host: quote every value (no string concatenation of user or server input). Never run local commands through a shell when `execFile`/`spawn` with an argument array works.
- **Host key verification** (`verifyHostKey` in [KnownHosts.ts](src/main/ssh/KnownHosts.ts), for SSH and RDP) must never be skipped or silently accepted.
- `shell.openExternal` only for `http(s)` URLs.
- **No telemetry, no tracking, no network calls** that the user did not start (no update pings, analytics or crash uploads without an explicit, opt-in setting and a PR that says so).
- **Security fixes:** follow [SECURITY.md](SECURITY.md). Do not describe exploit details in public issues, commit messages or PR titles before the fix is released – describe the fix, not how to attack unpatched versions. Ask the user before pushing a security fix branch.

## Code quality

- TypeScript strict: no `any`, no `@ts-ignore`/`@ts-expect-error`, no `eslint-disable` without a comment explaining why.
- Validate all data loaded from disk with the zod schemas in [src/shared/types.ts](src/shared/types.ts) / [src/shared/actions.ts](src/shared/actions.ts) via `JsonFile`.
- Follow the existing structure: `main` (Node, connections, files), `preload` (bridge only), `renderer` (React UI, zustand stores), `shared` (types, schemas, pure logic). Pure logic belongs in `shared` so it can be unit tested.
- Keep changes focused. No drive-by refactors, reformatting or renames in a bug fix PR.
- Handle errors visibly: no empty `catch` blocks except where failure is harmless and a comment says so.
- Cross-platform: the app ships for Linux, Windows and macOS. Use `node:path`, no hard-coded `/` or `~`, think of CRLF, case-insensitive file systems and Windows path rules.

## Tests

- Every bug fix gets a regression test that fails without the fix. Every new feature gets unit tests and, for user flows, an e2e test.
- Tests never use real servers, real credentials or the network. Use the test servers in [tests/support/](tests/support/).
- Do not delete, skip or weaken existing tests to make a change pass. If a test is wrong, explain why in the PR.

## User data and compatibility

- Files in the user data folder (`sessions.json`, `settings.json`, `actions.json`, `known_hosts.json`, `trusted_commands.json`, `secrets.json`, `window.json`, `workspace.json`) are a public contract. Changes must stay **backward compatible**: new fields optional with defaults, old files still load, never silently drop user data. If a format really has to change, add a migration with a test.
- Never change the app ID `com.devenlia.linterm.community`, the product name or the user data location – that would lose users' sessions.

## Dependencies

- Add a dependency only when it clearly pays off. Mention in the PR why it is needed.
- Only licenses compatible with MIT (MIT, ISC, BSD, Apache-2.0, …). No GPL/AGPL/unknown licenses; ask if unsure.
- Prefer maintained, widely used packages. Commit `package-lock.json` changes together with `package.json`, install with `npm install`, never edit the lock file by hand.
- Runtime code for the main process that cannot be bundled (native modules like `node-pty`) goes into `dependencies`; everything else into `devDependencies` (Vite bundles it).
- Security updates of dependencies go on a branch like `chore/security-updates` with the affected packages and versions in the PR.

## Licensing, privacy and content

- LinTerm is MIT licensed. Do not copy code, icons, fonts or images from sources whose license is unclear or incompatible; note the source and license in the PR when you use third-party material.
- No personal data in code, tests, screenshots, docs or commits: use `example.com`, `192.0.2.x`/`198.51.100.x` (documentation IP ranges), and generic user names like `alice` or `demo`. Generate test keys in tests, never commit real keys.
- No company names, trademarks or logos of others in the UI or docs beyond plain factual mentions (e.g. "SSH", "RDP", "Windows").

## Docs

- **Every pull request that changes what users see or do updates [docs/guide/](docs/guide/) in the same pull request**, including screenshots that no longer match (and [README.md](README.md) if its short feature list or a screenshot no longer fits). `main` is published as the documentation of the development version, so it must always be complete. If no documentation change is needed, state the reason in the pull request. Also describe the change for users in the PR so it can go into the release notes.
- The website shows one documentation per minor version: the latest release at the root, `main` under `/dev/`, older versions under `/<major>.<minor>/`. The release tag is the frozen state; never copy docs into version folders. New pages go into [docs/sidebar.json](docs/sidebar.json). How to correct the docs of a released version is described in [CONTRIBUTING.md](CONTRIBUTING.md#documentation-versions).
- The docs are a VitePress site (`docs/`, own `package.json`), published on GitHub Pages by [docs.yml](.github/workflows/docs.yml). `cd docs && npm ci && npm run build` must pass when you change them; it fails on dead links. After changes to `docs/.vitepress/` or `docs/scripts/`, `npm test` and `npm run build:site` (all versions) must pass as well. Write them like the UI texts: neutral, factual, imperative, with the same terms and the exact labels the app shows. Screenshots go into `docs/screenshots/` and use only example data (see above); they are taken by `npm run docs:screenshots` ([tests/docs/screenshots.spec.ts](tests/docs/screenshots.spec.ts)), so add or change them there. Commit only the pictures that show a change.
- Keep [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the issue/PR templates in sync when workflows or checks change, and [ARCHITECTURE.md](ARCHITECTURE.md) when the internals it describes change. The README stays a short overview with links to the docs.
