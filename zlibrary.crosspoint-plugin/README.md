# Z-Library for CrossPoint

Browser-side CrossPoint plugin prototype for searching an account and downloading EPUB files to the reader's SD card, with the CrossPoint companion app's send options built in: EPUB optimization, metadata repair, and rename-from-metadata. The same options apply to EPUBs uploaded from the browser.

## Save options

Under **Save options** (remembered in this browser; everything that changes the book is off by default):

- **Destination folder** — where books are saved on the SD card (default `/Books/Z-Library`).
- **Optimize EPUB** — grayscale images sized for your reader's screen, SVG covers fixed, embedded fonts removed, with an image-quality slider (default 85). This reuses the firmware's own optimizer (`/js/epub-optimizer.js`, the File Manager's copy) in the browser, so it needs a firmware that serves that file; the screen size comes from `/api/status` (X3 gets 528×792, everything else 480×800).
- **Fix cover and details** — uploads the whole book to [metadata.dev](https://metadata.dev) to repair its cover, title, author, description and series (30 MB (larger books are optimized first to shrink under the limit, even with Optimize off; if still over, repair is skipped and the optimized book is saved) limit; the book's text is not touched). Repair runs before optimization so the new cover is fitted to the screen, and a repaired book is always saved as `Title - Author.epub`. If the service can't identify the book, saving continues with the book as it was.
- **Rename from metadata** — save as `Title - Author.epub` from the book's own metadata.
- **CJK author romanization** — whenever a book is processed, an author name in Chinese/Japanese/Korean script is rewritten in Latin letters in the book's metadata (太宰治 → Osamu Dazai), so readers without CJK glyphs show a name instead of boxes. Kana and hangul are transliterated, hanzi use pinyin, and well-known authors use their established spelling; the original name is kept in `opf:file-as`. This also fixes the author metadata.dev returns in CJK. A name that cannot be romanized is left as-is and noted in the log.
- **Upload an EPUB from this device** — pick a local `.epub` and save it to the reader with the same options.
- **Fix a book already on the SD card** — list the EPUBs in a folder on the card and apply the same options in place, to one book or to a checked batch processed one at a time (a failed book is logged, left untouched, and the queue moves on; there is a stop-after-current button). The book is read into the browser, processed, and written back over itself; when the options rename it (a metadata.dev repair always does), the old filename is removed after the new one is written. If processing fails, the book on the card is left untouched. Note that a renamed book may lose its saved reading position, since progress is tracked by path.

With all options off, a download goes straight from the service to the SD card and never passes through the browser. With any option on, the book is staged in the plugin folder on the SD card, read back into the browser, processed there, uploaded in its final form, and the staging copy is deleted. If processing fails, the original book is saved instead and the status line says so. A save never overwrites a different book already on the card: when the target name is taken (compared case-insensitively, like the FAT filesystem), the book is saved as `Name (2).epub` and the log says so.

## Installation

Copy the `zlibrary` folder to one of these locations on the X4 Pro SD card:

- `/.crosspoint/plugins/zlibrary/`
- `/plugins/zlibrary/`
- `/.plugins/zlibrary/`

Enable plugins under **Settings → Connectivity → Plugins**, then open **Home → File Transfer** and use the reader's web interface. Open the **Plugins** page and choose **Z-Library**. The reader needs Wi-Fi access to the configured HTTPS service address.

## Optional local credentials file

To avoid entering credentials in the browser form, copy `credentials.example.json` to `credentials.json` in this plugin folder and fill in `baseUrl`, `email`, and `password` on a computer. The plugin reads it when its page opens. Do not send this file to anyone or include it in a shared plugin archive: the password is stored in plaintext on the SD card. The example contains placeholders only.

## Privacy

The password is sent only to the base address entered by the user. Without `credentials.json`, it is not saved; the session stays in the current browser tab. If you choose to create `credentials.json`, the password is stored in plaintext on the SD card. Keep the card and backups private, or remove that file after use.

Optimization and renaming happen locally in the browser. The one exception is **Fix cover and details**: with that option on, the whole EPUB is uploaded to metadata.dev. It is off by default and never runs unless you turn it on.

## Prototype limitations

- EPUB search, download, and browser upload only.
- Search results are returned ten per page; only common languages are offered as a quick filter.
- Optimization uses the firmware's normal mode; the File Manager's advanced crop/split/rotation controls are not exposed.
- It uses the service's undocumented API, which can change without notice.
- Sign-in response formats and redirect behavior need to be verified against a real account and the target firmware.
- Download links must be HTTPS. Cookies are sent only to the configured service; they are not sent to a separate file host.
- Use only material you are authorized to download.

## Testing status

Not yet tested on an X4 Pro. Verify the plugin API signatures and the service response on the actual CrossPoint firmware before relying on it. The save-options pipeline (staging round-trip, firmware optimizer, metadata.dev repair, rename, local upload, failure fallback) is covered by a headless-browser harness against mocked reader endpoints and the firmware's real `jszip.min.js`/`epub-optimizer.js`.
