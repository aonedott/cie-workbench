# CIE Workbench

A workbench for Cambridge International AS & A Level Computer Science (9618) pseudocode. Run pseudocode, translate it to Python or C++, and work through past papers you import. It isn't made or endorsed by Cambridge, and no past papers are included.

## Windows

Download `CIE-Workbench-1.0.0-windows.exe` from the [Releases page](https://github.com/aonedott/cie-workbench/releases/latest) and run it. There is nothing to install. The program isn't code signed, so Windows may show a SmartScreen warning the first time.

## In a browser

Open <https://aonedott.github.io/cie-workbench/>. It's one file, `docs/index.html`, so you can also download it and use it offline. Unlike the desktop app, the browser version can't open panels as separate windows, download papers for you, or import a folder in one go. Work is saved in that browser only.

## Building it

Needs [Node.js](https://nodejs.org).

```
npm install
npm start            # run the desktop app
npm run dist:win     # build the Windows .exe into dist/
npm run build:web    # rebuild docs/index.html from app/
```

## Other people's work

PDF import uses [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla, under the Apache License 2.0. The desktop app is built with [Electron](https://www.electronjs.org), under the MIT License. Running real Python downloads [Pyodide](https://pyodide.org) when it's used.

## License

Copyright (C) 2026 CIE Workbench contributors

GNU General Public License v3.0 or later. See [LICENSE](LICENSE). The code comes with no warranty.
