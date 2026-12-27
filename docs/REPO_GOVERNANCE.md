# Voodoo Loader quality checks

Run `npm ci` in `VoodooLoader.Tauri` after cloning. Its prepare script connects
Git to Husky. From the repository root, `git config --get core.hooksPath`
should print `VoodooLoader.Tauri/.husky/_`. Install Rust with rustfmt and
Clippy. Open the application subfolder in VS Code to use its recommended
extensions and format-on-save settings.

## Local workflow

- **pre-commit** runs lint-staged. ESLint fixes JS/TS, Prettier formats web
  files and rustfmt formats staged Rust files. If a file is partially staged,
  the entire commit switches to check-only mode. Fix any reported issues
  and stage the intended hunks again. Leave lint-staged's backup enabled.
- **commit-msg** checks Conventional Commit titles such as
  `fix(queue): preserve paused downloads`. Git-generated merge, revert and
  autosquash titles are accepted.
- **pre-push** runs `npm run check:prepush`: version consistency, Prettier,
  ESLint (zero warnings), TypeScript, module boundaries, Jest, production
  and Storybook builds, rustfmt, Clippy and Rust tests.

Use `npm run format` and `npm run lint:fix` in the application folder to
apply frontend fixes. For local browser tests install Chromium once with
`npx playwright install chromium`, then run `npm run e2e -- --update-snapshots=none`.
Review visual changes before intentionally updating any baseline.

## Pull requests

Use a feature branch and wait for Tauri QA before merging to master.
Frontend Quality and Rust Quality repeat the local checks. CI also runs
functional browser tests on Ubuntu and compares screenshots where a platform
baseline exists. Dependency audit blocks high/critical production npm findings.
The full npm and RustSec reports are advisory while existing findings are triaged.
Merging does not publish an application version. Releases use a separate
manual workflow.
