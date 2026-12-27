# Voodoo Loader

Voodoo Loader is a cross-platform desktop download manager built with Tauri v2, React 19, and TypeScript.

## What It Does

- Downloads HTTP(S), FTP, BitTorrent v1 .torrent files (with file selection) and btih magnets using a private local aria2c process. BitTorrent shares data while downloading; seeding ends on completion. Queue state (including source URLs and torrent metadata) is stored locally in the app data folder. Protect this file like your download history; private links can contain credentials. Restarted transfers wait for explicit resume.
- Supports queue controls: start, pause, stop, retry, remove, priority.
- Supports drag-and-drop reorder, bulk actions, tray controls and optional launch at login.
- Incomplete downloads use per-task .vl-* working folders inside the destination. Removing a task from the list alone keeps its data.
- Shows progress, speed, ETA, and logs in one desktop UI.
- Configures parallelism, split size and User-Agent for new downloads.

## Tech Stack

- Tauri v2 (Rust backend + desktop shell)
- React 19 + TypeScript
- Webpack
- Redux Toolkit
- Playwright, Jest, React Testing Library, Storybook

## Project Layout

- App source: `VoodooLoader.Tauri/`
- Rust backend: `VoodooLoader.Tauri/src-tauri/`
- E2E tests: `VoodooLoader.Tauri/tests/e2e/`

## Run Locally

Prerequisites:

- Node.js 22+
- Rust toolchain
- Tauri prerequisites for your OS
- For debug builds, set `VOODOO_ARIA2C` to the absolute path of a trusted aria2c 1.37.0 executable (Linux also checks `/usr/bin/aria2c`). Release packages include the engine. Run `node scripts/test-engine.cjs` from the app directory with the variable set to test real loopback transfers.

Commands:

```bash
cd VoodooLoader.Tauri
npm ci
npm run tauri dev
```

## Build

Production build:

```bash
cd VoodooLoader.Tauri
npm run build
```

Portable build (Windows local script):

```bash
cd VoodooLoader.Tauri
npm run release:portable
```

## Releases

Only manual runs of [Publish desktop release](.github/workflows/version-release.yml)
on `master` publish Windows and Ubuntu builds. A push never replaces release files.
See [beta testing and release procedure](docs/RELEASES_RU.md).

## Quality Checks

```bash
cd VoodooLoader.Tauri
npm run lint
npm run typecheck
npm run test
npm run e2e:visual
```

