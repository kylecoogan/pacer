# Windows native helpers

Small C# programs that Pacer uses for Windows features Electron does not provide. The repository holds only their source. `npm run build` compiles them into `build/native` and copies the ones the app needs into `build/app`.

## Build

You need 64-bit Windows with .NET Framework 4.8, which Windows 11 includes, and Node.js. To build only the helpers, run this from the repository root. It needs no npm packages:

```
node platform/windows/build-native.cjs <output directory>
```

The output directory is required. A relative path starts from the current folder. The script replaces helpers of the same name, leaves other files alone and refuses to write inside this folder. If any helper fails to compile, it copies nothing. It prints the path of each file it wrote.

| Exit code | Meaning |
| --- | --- |
| 0 | Every helper was built |
| 1 | The build failed |
| 2 | The arguments were wrong |

Build scripts can call it directly. It returns the same paths and throws on failure:

```js
const {build} = require('./platform/windows/build-native.cjs');
build(outputDirectory);
```

The compiler writes a new timestamp and module ID on each run, so two builds of the same source have different hashes. Do not pin the hash of a helper.

## Helpers

| File | Purpose |
| --- | --- |
| `HoverWatch.exe` | Reports when the pointer enters or leaves a Pacer window |
| `IdentityProbe.exe` | Reads the taskbar identity and icon state of a Pacer window |
| `TaskbarProbe.exe` | Reads taskbar position, size and display scaling |
| `ClaudeDuetRead.exe` | Reads the Duet credit amount if the Usage screen is open in Claude Desktop |
| `ShortcutRelease.exe` | Waits for a registered Pacer shortcut to be released |
| `IconTools.exe` | Packaging only. `embed <exe> <ico>` puts an existing icon into an executable |

The app helpers only read. They do not send input, install keyboard hooks, change focus or use the network. Keep it that way. `IconTools.exe` changes only the executable you name, and it cannot draw an icon.

## Test

```
node --test platform/windows/build-native.test.cjs
```

The tests build into a temporary folder and remove it. They do not press keys, move the pointer, open windows or read Claude Desktop. `npm test` includes them.

## Installer

`windows-build-installer.cs` is the setup program. `npm run package:win` compiles it with the app files inside. See [Package for Windows](../../docs/development.md#package-for-windows).

`LICENSE-v24.19.0` is the original Node.js license. Packaging checks its hash and ships it with the runtime.

## Key senders for manual checks

`ShortcutKeysTest.exe` and `PunctuationKeysTest.exe` send real key presses for the manual shortcut checks. The normal build leaves them out. Build them into a separate folder, and never package them:

```
node platform/windows/build-native.cjs --test-only <output directory>
```

The build script never runs them. Start them only through the manual check scripts, which first confirm that the test shortcuts are registered.
