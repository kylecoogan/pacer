# Windows collector source

Source for the two local collectors that ship in the Windows build. Each one is a small tray host (C#) that runs a Node server on `127.0.0.1` and reads usage through the provider's own installed CLI.

| Folder | Collector | Port | Reads usage from |
| --- | --- | --- | --- |
| This folder | Codex | 4317 | `codex app-server`, method `account/rateLimits/read` |
| `claude-pacer/` | Claude | 4318 | The `/usage` screen of the Claude Code CLI, in a hidden terminal (`PtyHost.cs`) |

The folder has no binaries, saved readings or settings. The tests are in `tests/providers/` and `tests/windows/`.

## Build

Run these commands from the repository root, on Windows x64 with Node v24.19.0. The build uses the .NET Framework 4 C# compiler that comes with Windows.

`npm start` builds the collectors into `build/collectors` when that folder is missing. `npm run package:win` builds them into the release. To build them alone, give an existing folder that has no `collectors` folder yet:

```powershell
New-Item -ItemType Directory build/collector-check
node tools/packaging/windows-build.cjs build/collector-check
```

The build also uses:

- `collectors/mac/mac-collector-sanitize.cjs`, which replaces `sanitizeResult` in the built Codex collector.
- `platform/windows/LICENSE-v24.19.0`, the license for the bundled Node runtime.

Set `PACER_COLLECTOR_SOURCE` only to build from a different copy of this folder.

`tools/packaging/windows-build.cjs` edits both tray hosts by exact text match and stops if the text changed. Update its replacements when you edit `TrayHost.cs` or `ClaudeTrayHost.cs`.

`active-time.js`, `pacing.js`, `pace-display.js`, `budget-display.js` and `app.manifest` must exist in both folders. The copies are identical; change them together.

## Data and defaults

- The servers write readings and status files named `*.local.*` beside their own code. Do not commit those files. Run a built copy, not this source folder.
- The default schedule is 8 a.m. to midnight in `America/Los_Angeles`. Some dashboard and tray text also names Pacific time.

## Licensing

- Pacer's collector code is covered by [GPL version 3 only](../../LICENSE).
- No third-party source is marked in these files. They use only Node built-ins, the .NET Framework and Windows APIs. The style sheets name fonts but include none.
- The staged build includes `node.exe`, which has its own license. Keep `runtime/LICENSE` with it.
- The Codex and Claude CLIs are not included. Their names belong to their owners, and this project is not presented as an official product of either.
