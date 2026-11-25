# CoreOps desktop (Windows and macOS)

A Flutter desktop app that opens your CoreOps server in its own window. The full CoreOps app runs
inside the system's browser engine (WebView2 on Windows, WebKit on macOS), so every page and every
future change works straight away. The desktop app adds:

- **Connect screen**: enter the server address once (checked before it is saved); *Change server…* in the menu.
- **Native notifications**: new CoreOps notifications pop up as Windows toasts / macOS notifications
  (checked every minute while the app is open); clicking one opens the page.
- **Downloads** (Excel exports, CSVs, receipts) saved to the Downloads folder, with *Open*.
- **Offline screen** when the server can't be reached; it reconnects by itself.
- **Toolbar and shortcuts**: back/forward (Alt+←/→, ⌘[ ⌘]), reload (Ctrl/⌘+R), zoom (Ctrl/⌘ + = − 0),
  remembered zoom; macOS menu bar (CoreOps, View, Go, Window).
- Location, camera and microphone are allowed for CoreOps pages only; other links open in your browser.

## Build

| | Windows | macOS |
|---|---|---|
| Build on | Windows 10/11 | a Mac (Apple requires it) |
| Needs | Flutter, Visual Studio "Desktop development with C++" (MSVC, CMake tools, Windows SDK), Developer Mode on | Flutter, Xcode |
| Command | `build-windows.bat` | `./build-macos.sh` |
| Result | `build\windows\x64\runner\Release\` (+ `build\CoreOps-Setup.exe` if Inno Setup is installed) | `CoreOps.app` and `CoreOps.dmg` |

Run in development: `flutter run -d windows` or `flutter run -d macos`.

## Server

The app connects to any CoreOps server it can reach. On the PC running CoreOps use
`http://localhost:8080`. For other computers, CoreOps must be served on the network over HTTPS
(see the production notes in the main README).
