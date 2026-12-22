// DOM template and styles for the plugin page. Strings here are the UI;
// keep them identical unless a change is intended.
export const STYLE = `
    .zl-wrap { font: inherit; max-width: 760px; margin: 0 auto; padding: 1rem; }
    .zl-wrap h2 { margin: 0 0 .4rem; }
    .zl-muted { opacity: .75; font-size: .92em; }
    .zl-row { display: flex; gap: .55rem; flex-wrap: wrap; align-items: flex-end; margin: .65rem 0; }
    .zl-row label { display: block; flex: 1 1 220px; }
    .zl-row input:not([type="checkbox"]) { box-sizing: border-box; width: 100%; padding: .55rem; }
    .zl-row button, .zl-result button { padding: .5rem .75rem; flex: none; }
    .zl-batch-bar { display: flex; gap: .8rem; flex-wrap: wrap; align-items: center; margin: .65rem 0; }
    .zl-batch-bar label { display: inline-flex; gap: .45rem; align-items: center; margin: 0; }
    .zl-sd-check { width: 1.15rem; height: 1.15rem; margin: 0 .5rem 0 0; vertical-align: -.15rem; }
    .zl-result .zl-sd-check + .zl-result-title { display: inline; }
    .zl-result .zl-sd-check ~ .zl-muted, .zl-result .zl-sd-check ~ button { margin-left: 1.7rem; }
    .zl-status { min-height: 1.4em; margin: .7rem 0; }
    .zl-result { border-top: 1px solid #8886; padding: .7rem 0; }
    .zl-result-title { font-weight: 600; }
    .zl-actions { display: flex; gap: .8rem; align-items: center; flex-wrap: wrap; margin-top: .45rem; }
    .zl-pagination { align-items: center; }
    .zl-options { border-top: 1px solid #8886; margin-top: .8rem; padding-top: .4rem; }
    .zl-options h3 { margin: .4rem 0; font-size: 1em; }
    .zl-check { display: flex; gap: .55rem; align-items: flex-start; margin: .55rem 0; }
    .zl-check input { margin-top: .2rem; }
    .zl-check .zl-muted { display: block; }
    .zl-quality { display: flex; gap: .55rem; align-items: center; margin: .55rem 0 .55rem 1.6rem; }
    .zl-quality input { flex: 1; }
    .zl-log { white-space: pre-wrap; word-break: break-word; font-size: .82em; max-height: 16em; overflow: auto; border: 1px solid #8886; padding: .55rem; margin: .7rem 0; }
  `;

export const TEMPLATE = `
    <h2>Z-Library</h2>
    <p class="zl-muted">Sign in, search your account’s catalog, and save an EPUB to the reader’s SD card.</p>
    <div class="zl-row">
      <label>Service address
        <input data-role="base" type="url" inputmode="url" placeholder="https://your-zlibrary-domain">
      </label>
    </div>
    <div class="zl-row">
      <label>Email
        <input data-role="email" type="email" autocomplete="username">
      </label>
      <label>Password
        <input data-role="password" type="password" autocomplete="current-password">
      </label>
    </div>
    <div class="zl-row">
      <button data-role="signin">Sign in</button>
      <button data-role="signout" type="button">Forget session</button>
    </div>
    <p data-role="quota" class="zl-muted" hidden></p>
    <p class="zl-muted">The plugin does not save credentials. You may instead add a local credentials.json file; that file is plaintext on the SD card. The session stays in this browser tab.</p>
    <div class="zl-row">
      <label>Search books
        <input data-role="query" type="search" placeholder="Title, author, or ISBN">
      </label>
      <button data-role="search" type="button">Search</button>
    </div>
    <div class="zl-row">
      <label>Language (optional)
        <select data-role="language">
          <option value="">Any language</option>
          <option value="english">English</option>
          <option value="indonesian">Indonesian</option>
          <option value="dutch">Dutch</option>
          <option value="german">German</option>
          <option value="french">French</option>
          <option value="spanish">Spanish</option>
          <option value="italian">Italian</option>
          <option value="portuguese">Portuguese</option>
          <option value="russian">Russian</option>
          <option value="chinese">Chinese</option>
          <option value="japanese">Japanese</option>
        </select>
      </label>
    </div>
    <div data-role="status" class="zl-status" role="status" aria-live="polite"></div>
    <button data-role="cancel-repair" type="button" hidden>Cancel metadata fix</button>
    <pre data-role="log" class="zl-log" hidden></pre>
    <div data-role="results"></div>
    <div class="zl-row zl-pagination">
      <button data-role="previous" type="button" disabled>Previous page</button>
      <span data-role="page" class="zl-muted">Page 1</span>
      <button data-role="next" type="button" disabled>Next page</button>
    </div>
    <div class="zl-options">
      <h3>Save options</h3>
      <p class="zl-muted">Applied to books downloaded above and to EPUBs uploaded below. Processing happens in this browser; the book only reaches the SD card once, in its final form.</p>
      <div class="zl-row">
        <label>Destination folder on the SD card
          <input data-role="dest" type="text" spellcheck="false">
        </label>
      </div>
      <label class="zl-check">
        <input data-role="optimize" type="checkbox">
        <span>Optimize EPUB
          <span class="zl-muted">Grayscale images sized for your reader, SVG covers fixed, embedded fonts removed. Uses the reader firmware's own optimizer.</span>
        </span>
      </label>
      <div class="zl-quality" data-role="quality-row" hidden>
        <label for="zl-quality">Image quality</label>
        <input id="zl-quality" data-role="quality" type="range" min="30" max="95" step="5">
        <span data-role="quality-value"></span>
      </div>
      <label class="zl-check">
        <input data-role="fix-metadata" type="checkbox">
        <span>Fix cover and details
          <span class="zl-muted">Uploads the whole book to metadata.dev to repair its cover, title, author, description and series (30 MB limit; larger books are optimized first to fit). The book's text is not touched. Off unless you turn it on.</span>
        </span>
      </label>
      <label class="zl-check">
        <input data-role="rename" type="checkbox">
        <span>Rename from metadata
          <span class="zl-muted">Save as “Title - Author.epub” from the book's own metadata. A book repaired by metadata.dev is always named this way.</span>
        </span>
      </label>
      <div class="zl-row">
        <label>Or upload EPUBs from this device (you can pick several)
          <input data-role="upload-file" type="file" accept=".epub,application/epub+zip" multiple>
        </label>
        <button data-role="upload" type="button">Upload EPUBs</button>
        <button data-role="upload-stop" type="button" hidden>Stop after current book</button>
      </div>
      <div class="zl-row">
        <label>Or fix a book already on the SD card
          <input data-role="sd-folder" type="text" spellcheck="false">
        </label>
        <button data-role="sd-list" type="button">List EPUBs</button>
      </div>
      <p class="zl-muted">Applies the options above in place: the book is read into this browser, processed, and written back over itself (renamed too, when the options say so). If processing fails, the book on the card is left untouched.</p>
      <div data-role="sd-results"></div>
    </div>
  `;

/**
 * Build the plugin DOM inside the host container.
 * @param {any} container host element provided by CrossPoint
 * @returns {any} element refs keyed by role name, plus the $ lookup
 */
export function createUi(container) {
  const style = document.createElement("style");
  style.textContent = STYLE;
  container.appendChild(style);
  const root = document.createElement("section");
  root.className = "zl-wrap";
  root.innerHTML = TEMPLATE;
  container.appendChild(root);
  const $ = (role) => root.querySelector(`[data-role="${role}"]`);
  return {
    $,
    root,
    baseInput: $("base"),
    emailInput: $("email"),
    passwordInput: $("password"),
    queryInput: $("query"),
    languageInput: $("language"),
    status: $("status"),
    quotaLabel: $("quota"),
    results: $("results"),
    pageLabel: $("page"),
    destInput: $("dest"),
    optimizeInput: $("optimize"),
    qualityRow: $("quality-row"),
    qualityInput: $("quality"),
    qualityValue: $("quality-value"),
    fixMetadataInput: $("fix-metadata"),
    renameInput: $("rename"),
    uploadFileInput: $("upload-file"),
    sdFolderInput: $("sd-folder"),
    sdResults: $("sd-results"),
    logBox: $("log"),
    cancelRepairButton: $("cancel-repair"),
  };
}
