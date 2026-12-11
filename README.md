# JSONPrettier

A lightweight, **zero-dependency** Safari Web Extension for macOS that automatically detects and pretty-prints JSON payloads with distinct data-type syntax highlighting.

Built to be small, transparent, and easy to audit in a couple of minutes.

---

## Features

- **Auto-detects pure JSON**: Automatically formats `application/json`, `application/*+json`, `text/json`, and raw `text/plain` JSON payloads (up to 5 MB) on load.
- **Compact top header bar**:
  - **Pretty print** checkbox to toggle instantaneously between the formatted view and the exact original raw text (and to opt in manually on ambiguous/oversized `.json` candidate pages).
  - **Indent** spaces input (default `4`, clamped to `0–16`), live-updating the formatting and persisted via `storage.local`.
  - **Expand All / Collapse All** controls plus per-object/array disclosure carets with item/key count pills.
  - Inline status bar showing root type, count, and payload size (or a clear parse error message if malformed JSON is toggled).
- **Copy-paste faithful**: Uses real indentation spaces and CSS pseudo-elements for disclosure carets and collapsed summary badges, so `Cmd+A` / `Cmd+C` copies valid formatted JSON.
- **Automatic Light & Dark Mode**: Adapts to macOS appearance via `prefers-color-scheme: dark`.

### Data-Type Color Palette

| Data Type | Light Mode | Dark Mode |
| :--- | :--- | :--- |
| **Object** (`{ }`, summary pill) | Amber (`#b45309`) | Warm Gold (`#fbbf24`) |
| **Object Key** (`"key":`) | Deep Purple (`#6d28d9`) | Soft Violet (`#c4b5fd`) |
| **Array** (`[ ]`, summary pill) | Teal (`#0e7490`) | Cyan (`#22d3ee`) |
| **String** (`"value"`) | Forest Green (`#15803d`) | Mint Green (`#4ade80`) |
| **Number** (`42`, `3.14`) | Royal Blue (`#1d4ed8`) | Sky Blue (`#60a5fa`) |
| **Boolean** (`true`, `false`) | Burnt Orange (`#c2410c`) | Coral Orange (`#fb923c`) |
| **Null** (`null`) | Rose/Magenta (`#be185d`) | Pink (`#f472b6`) |

---

## Security & Privacy

- **Zero third-party dependencies**: No `node_modules`, no bundlers, no minified blobs. All extension logic lives in [`extension/content.js`](extension/content.js) and [`extension/content.css`](extension/content.css).
- **XSS-safe DOM construction**: Every token is created with `document.createElement` and `textContent` / `createTextNode` — never `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or `new Function`.
- **Zero network activity**: No `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, or external fonts/CDNs.
- **Minimal Manifest V3 permissions**: Requests only `"storage"` (to remember your preferred indent space count). No background service worker.
- **Zero CSS leakage**: All stylesheet rules are strictly scoped under `html.jp-active`, `#json-prettier-*`, and `.jp-*`.

Run the built-in static security scanner anytime:

```bash
node scripts/security-audit.mjs
```

---

## Building & Enabling in Safari (macOS)

1. Open `macos/JSONPrettier/JSONPrettier.xcodeproj` in **Xcode**.
2. Select the **JSONPrettier** scheme and press **Run (`Cmd+R`)** to build and launch the container app.
   - If you are building without an Apple Developer signing team, enable **Safari → Settings → Developer → Allow unsigned extensions** (enable the Developer menu first under **Safari → Settings → Advanced → Show features for web developers**).
3. Open **Safari → Settings → Extensions**, enable **JSONPrettier**, and grant website access (e.g., *Always Allow on Every Website* or per-domain as you prefer).

### CLI Build Check

```bash
xcodebuild \
  -project macos/JSONPrettier/JSONPrettier.xcodeproj \
  -scheme JSONPrettier \
  -configuration Debug \
  -derivedDataPath build/DerivedData \
  CODE_SIGNING_ALLOWED=NO \
  build
```

---

## Running Tests

Requires Node.js (uses the built-in `node:test` runner with zero npm packages):

```bash
node scripts/security-audit.mjs
node --test tests/formatter.test.mjs
```

---

## License

MIT License — see [LICENSE](LICENSE).
