# Visual Regression Matrix

## Supported platforms

- Windows (`*-chromium-win32.png`)
- Ubuntu/Linux (`*-chromium-linux.png`)

## Local commands

- Smoke e2e: `npm run e2e:smoke`
- Visual e2e (current OS): `npm run e2e:visual`
- Update visual snapshots (current OS): `npm run e2e:visual:update`

## Linux snapshots from Windows (Docker)

- Verify against Linux baseline: `npm run e2e:visual:linux:docker`
- Update Linux baseline: `npm run e2e:visual:linux:docker:update`

## CI behavior

- `frontend-quality` runs smoke and queue behavior tests on Ubuntu 24.04.
- `visual-regression` runs visual snapshot tests for each OS in matrix:
  - `windows-latest`
  - `ubuntu-24.04`
- Each job checks for matching files in `tests/e2e/visual-regression.spec.ts-snapshots`. Without a baseline it skips screenshot comparisons.

## Baseline maintenance rule

- Any visual UI change must update snapshots for all target platforms that are enabled in CI.
