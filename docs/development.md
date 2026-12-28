# Development

## Set up

Use Windows x64 and the Node.js version in `.nvmrc`. The C# helpers use the .NET Framework 4 compiler that comes with Windows 11.

```powershell
npm ci
npm start
```

`npm start` builds the app and, on the first run, its Windows collectors. The first command that needs the Electron runtime downloads it. For a local build without starting Pacer, run `npm run build`.

**This runs the real app.** It reads your signed-in provider tools, and saving **Local agents** edits your real agent profiles. Quit an installed Pacer and its collectors first. Both copies use local ports 4317 and 4318, and they can compete for the same shortcuts. Development history and settings go in `build/`. Delete `build/collectors` after you change collector source so that the next start rebuilds it.

## Find your way around

| Folder | Contents |
| --- | --- |
| `src/` | The Electron app. `main.cjs` starts it, and `ui/` holds the React views |
| `src/pace/`, `src/usage/` | Schedules, budgets and history |
| `src/agents/` | Advice, the `pacer` command and agent links |
| `src/mobile/` | Phone sharing, pairing and controls |
| `collectors/` | Code that reads the provider tools on [Windows](../collectors/windows/README.md) and macOS |
| `platform/windows/` | The installer and [native helpers](../platform/windows/README.md) |
| `tests/` | Tests and made-up readings, grouped by feature |
| `tools/` | Build, packaging, screenshots and the repository check |

`tools/runtime.json` lists the source files that ship. Add a new app file there. The build stops if a listed file is missing.

Git ignores all generated output: `build/`, `release/` and `artifacts/`.

## Testing

| Command | What it checks |
| --- | --- |
| `npm test` | Logic, storage, agent links, packaging rules and the Windows collectors |
| `npm run test:desktop` | Dashboard, setup, settings and shortcuts in hidden Electron windows |
| `npm run test:app` | The built app itself: setup, settings, the dashboard, the strip and a restart, with real clicks and a made-up account |
| `npm run test:mobile` | Phone display, history, pairing and controls with a local test server |
| `npm run test:strip` | The compact strip and its popup |
| `npm run test:installer` | A full package, installed in a temporary folder and never launched |
| `npm run check:repo` | Private files, credentials, personal paths, image types and document links |

Each command except `check:repo` builds the app first. The interface checks use made-up readings and temporary profiles, and they save images in `artifacts/`.

The [workflow](../.github/workflows/windows.yml) runs on pull requests and pushes to `main`. It runs `test:app` and `test:desktop` on Windows and macOS, and keeps screenshots of the app for a week. To reproduce the Windows package check from a clean checkout, run the following commands on Windows x64 with the Node.js version in `.nvmrc`.

```powershell
npm run check:repo
npm ci
npm test
npm run test:installer
```

These steps use temporary installations and require no provider sign-in. The workflow has read-only repository access. It does not publish installers.

Add a suite name to run one part, for example `npm run test:desktop -- orbit 1.5`. The number is the display scale. The `window` suite runs only by name. It opens the built app with made-up readings in a temporary profile and needs a display of at least 1280 × 720.

**Do not run `npm run test:desktop -- keys` while you work.** It sends real key presses to Windows.

**Leave `npm run test:app` to the workflow.** It opens fullscreen windows and, on Windows, needs Pacer's own port. To run it anyway, quit Pacer and use `npm run test:app -- --here`.

These checks do not cover a live provider account, a physical phone or a packaged Mac app. Test those yourself before you rely on them.

## Update the screenshots

```powershell
npm run build
node tools/screenshots.cjs
```

The script shows the fictional week in `tests/fixtures/example-week.cjs` and writes to `artifacts/screenshots/`. Look at each image, then copy it to `docs/images/`. Never use a screenshot of a real account.

## Package for Windows

```powershell
npm run package:win
```

This creates an app folder and a `-Setup.exe` in `release/`, then installs the setup file in a temporary folder to verify it. It refuses to replace an existing release, so change the version in `package.json` and `package-lock.json` first. The setup file is unsigned.

## Package for macOS

The macOS archives are assembled on Windows and have not been tested on a Mac. The workflow tests the same app code there, but not the packaged app. They are unsigned and not notarized.

1. Run `npm run package:win`. The macOS archives reuse its verified app files.
2. Find the exact `electron` version in [package.json](../package.json). From the matching [Electron release](https://github.com/electron/electron/releases), download `electron-v<version>-darwin-arm64.zip` and `electron-v<version>-darwin-x64.zip` into `build/downloads/`. Leave both archives zipped.
3. With Python 3.9 or newer installed as `python`, run `npm run package:mac`. The build checks the Windows manifest and verifies both ZIP files against the SHA-256 values in the locked Electron package.

When upgrading Electron, use a full build. The preview resource updater refuses to mix Electron versions.

## Before you share a build

Run `npm run check:repo` and `npm audit`. Build from a clean checkout of the revision you intend to distribute. An app folder that has been opened contains private usage data.

When distributing a Windows installer or macOS ZIP, make the complete corresponding source for that exact build available under [GPL version 3](../LICENSE). For a GitHub release, attach the installer or ZIP to the matching source tag and point users to the source archive, including the build scripts and any modifications. Preserve the license and copyright notices.

The build includes Pacer's license as `LICENSE.md` and the bundled interface libraries' notices as `UI-LICENSES.md` in the app resources. Keep Electron's notices and the Windows collectors' Node.js license with their runtimes.
