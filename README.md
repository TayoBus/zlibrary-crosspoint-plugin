# zlibrary-crosspoint-plugin

CrossPoint SD plugin: search Z-Library from the reader's web UI and save
EPUBs to the SD card, with optional optimize / metadata repair / rename,
upload of one or many local EPUBs, and in-place fixing of books already
on the card. It runs in the phone/computer browser opening the reader,
not on the reader itself; optimization reuses the firmware's own
`/js/epub-optimizer.js`.

## Install

Upload `zlibrary.crosspoint-plugin/plugin.js` to `/plugins/zlibrary/`
on the SD card via the reader File Manager. When updating, delete the
old `plugin.js` first, then upload the new one and reload the plugin
page; overwriting alone can leave the old version running.

## Development

Source lives in `src/` (ES modules by domain: `api`, `epub`, `reader`,
`ui`, `prefs`, `util`, entry `main`). `zlibrary.crosspoint-plugin/plugin.js`
is the committed bundle; do not edit it by hand.

```bash
bun install
bun run build      # bundle src/ -> zlibrary.crosspoint-plugin/plugin.js
bun run lint       # Biome lint + format check
bun run format     # Biome autofix/format
bun run typecheck  # tsc --checkJs over src/
bun run test       # headless harness: mocked reader + firmware optimizer
bun run package    # dist/zlibrary-crosspoint-plugin-<version>.zip
```

The harness (`tests/run.mjs`) serves the bundled plugin with a mocked
reader and the vendored firmware fixtures in `tests/fixtures/`. It needs
a Chromium: set `CHROMIUM_PATH`, or let playwright-core find its own
(`bunx playwright-core install chromium`).

CI runs lint, typecheck, a bundle-freshness check, and the harness on
every push. Bump `version` in both `package.json` and
`zlibrary.crosspoint-plugin/manifest.json` together; `bun run package`
fails if they drift.
