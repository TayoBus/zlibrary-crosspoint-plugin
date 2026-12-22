/* CrossPoint browser plugin: Z-Library search and EPUB download, with the
   same send options as the CrossPoint companion app: optimize the EPUB for
   the reader's screen, fix cover/details via metadata.dev, and rename from
   the book's metadata. Optimization reuses the firmware's own optimizer
   (/js/epub-optimizer.js, the File Manager's), so nothing is vendored here. */
CrossPoint.registerPlugin((container, api) => {
  const PLUGIN = "zlibrary";
  const SESSION_KEY = `crosspoint:${PLUGIN}:session`;
  const BASE_KEY = `crosspoint:${PLUGIN}:base`;
  const PREFS_KEY = `crosspoint:${PLUGIN}:prefs`;
  const METADATA_API = "https://api.metadata.dev/epub";
  const METADATA_LIMIT = 30 * 1024 * 1024; // the service's upload limit
  const DEFAULT_DEST = "/Books/Z-Library";

  const style = document.createElement("style");
  style.textContent = `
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
  container.appendChild(style);

  const root = document.createElement("section");
  root.className = "zl-wrap";
  root.innerHTML = `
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
  container.appendChild(root);

  const $ = (role) => root.querySelector(`[data-role="${role}"]`);
  const baseInput = $("base");
  const emailInput = $("email");
  const passwordInput = $("password");
  const queryInput = $("query");
  const languageInput = $("language");
  const status = $("status");
  const quotaLabel = $("quota");
  const results = $("results");
  const pageLabel = $("page");
  const destInput = $("dest");
  const optimizeInput = $("optimize");
  const qualityRow = $("quality-row");
  const qualityInput = $("quality");
  const qualityValue = $("quality-value");
  const fixMetadataInput = $("fix-metadata");
  const renameInput = $("rename");
  const uploadFileInput = $("upload-file");
  const sdFolderInput = $("sd-folder");
  const sdResults = $("sd-results");
  const logBox = $("log");
  const cancelRepairButton = $("cancel-repair");
  let repairAbort = null;
  cancelRepairButton.addEventListener("click", () => { if (repairAbort) repairAbort.abort(); });
  let currentPage = 1;
  let lastQuery = "";
  let busy = false;
  let stopBatch = false;

  baseInput.value = localStorage.getItem(BASE_KEY) || "";

  // Save options persist in this browser, like the companion app's prefs.
  // Everything that changes the book (or sends it to metadata.dev) is off
  // until the user turns it on.
  const prefs = { dest: DEFAULT_DEST, optimize: false, quality: 85, fixMetadata: false, rename: false, sdFolder: "/Books", language: "" };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || "{}")); } catch (_) { /* defaults */ }
  destInput.value = prefs.dest;
  sdFolderInput.value = prefs.sdFolder;
  languageInput.value = prefs.language || "";
  optimizeInput.checked = !!prefs.optimize;
  qualityInput.value = String(Math.max(30, Math.min(95, Number(prefs.quality) || 85)));
  fixMetadataInput.checked = !!prefs.fixMetadata;
  renameInput.checked = !!prefs.rename;

  function currentPrefs() {
    return {
      dest: destInput.value.trim() || DEFAULT_DEST,
      optimize: optimizeInput.checked,
      quality: Number(qualityInput.value) || 85,
      fixMetadata: fixMetadataInput.checked,
      rename: renameInput.checked,
      sdFolder: sdFolderInput.value.trim() || "/Books",
      language: languageInput.value
    };
  }

  function refreshOptionUi() {
    qualityRow.hidden = !optimizeInput.checked;
    qualityValue.textContent = qualityInput.value;
  }
  function savePrefs() {
    refreshOptionUi();
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(currentPrefs())); } catch (_) { /* convenience only */ }
  }
  for (const input of [destInput, optimizeInput, qualityInput, fixMetadataInput, renameInput, sdFolderInput, languageInput]) {
    input.addEventListener("change", savePrefs);
    input.addEventListener("input", refreshOptionUi);
  }
  refreshOptionUi();

  function logLine(tag, message) {
    logBox.hidden = false;
    logBox.textContent += `${tag}: ${message}\n`;
    logBox.scrollTop = logBox.scrollHeight;
  }
  function clearLogLines() {
    logBox.textContent = "";
    logBox.hidden = true;
  }

  async function loadLocalCredentials() {
    try {
      const url = `/plugin?name=${encodeURIComponent(PLUGIN)}&file=credentials.json`;
      const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) return;
      const config = JSON.parse(await response.text());
      if (typeof config.baseUrl === "string" && config.baseUrl.trim()) baseInput.value = config.baseUrl.trim();
      if (typeof config.email === "string") emailInput.value = config.email;
      if (typeof config.password === "string") passwordInput.value = config.password;
      setStatus("Loaded credentials.json from the SD card. It contains a plaintext password.");
    } catch (_) {
      setStatus("Could not read credentials.json. Check that it is valid JSON.", true);
    }
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.style.color = isError ? "#b00020" : "";
  }

  function baseUrl() {
    const raw = baseInput.value.trim().replace(/\/+$/, "");
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") throw new Error("Use an HTTPS service address.");
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("Enter only the base address, without credentials or URL parameters.");
    }
    return parsed.origin;
  }

  function readSession() {
    try {
      const session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
      if (session && /^\d+$/.test(String(session.userId)) && typeof session.userKey === "string" && session.userKey) {
        return session;
      }
    } catch (_) { /* Ignore damaged tab-local state. */ }
    return null;
  }

  function cookieHeader(session) {
    return `remix_userid=${encodeURIComponent(session.userId)}; remix_userkey=${encodeURIComponent(session.userKey)}`;
  }

  function parseJson(body, context) {
    try { return JSON.parse(body); }
    catch (_) { throw new Error(`${context}: the service returned a non-JSON response.`); }
  }

  function headerValues(headers, targetName) {
    if (!Array.isArray(headers)) return [];
    return headers
      .filter((pair) => Array.isArray(pair) && String(pair[0]).toLowerCase() === targetName.toLowerCase())
      .map((pair) => String(pair[1]));
  }

  function sessionFromResponse(data, headers) {
    const user = userFrom(data || {});
    let userId = user.remix_userid || user.id || user.user_id;
    let userKey = user.remix_userkey || user.userKey || user.user_key;
    for (const cookie of headerValues(headers, "set-cookie")) {
      const firstPart = cookie.split(";", 1)[0];
      const separator = firstPart.indexOf("=");
      if (separator < 0) continue;
      const name = firstPart.slice(0, separator).trim().toLowerCase();
      const value = decodeURIComponent(firstPart.slice(separator + 1).trim());
      if (name === "remix_userid") userId = userId || value;
      if (name === "remix_userkey") userKey = userKey || value;
    }
    if (userId && userKey) return { userId: String(userId), userKey: String(userKey) };
    return null;
  }

  function apiError(data, fallback) {
    return (data && (data.error || data.message || (data.response && data.response.message))) || fallback;
  }

  // Remaining daily downloads from the account profile. Best effort:
  // any failure just hides the line and returns null.
  async function refreshQuota(session) {
    try {
      const data = await relayJson("GET", `${session.base}/eapi/user/profile`, {
        "Accept": "application/json",
        "Cookie": cookieHeader(session),
        "User-Agent": "CrossPoint-ZLibrary/0.2"
      }, undefined, "Profile");
      const user = data.user || data.response?.user || {};
      const today = Number(user.downloads_today ?? user.dailyDownloadsCount);
      const limit = Number(user.downloads_limit ?? user.dailyDownloadLimit);
      if (!Number.isFinite(today) || !Number.isFinite(limit) || limit <= 0) {
        quotaLabel.hidden = true;
        return null;
      }
      const left = Math.max(0, limit - today);
      quotaLabel.textContent = `Downloads today: ${today} of ${limit} (${left} left)${user.isPremium ? " · premium" : ""}.`;
      quotaLabel.hidden = false;
      return left;
    } catch (_) {
      quotaLabel.hidden = true;
      return null;
    }
  }

  async function relayJson(method, url, headers, body, context) {
    const response = await api.relay(method, url, headers, body);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`${context} failed (HTTP ${response.status}). Check the service address or try again later.`);
    }
    const data = parseJson(response.body, context);
    if (data.success === 0 || data.success === false || data.response?.validationError) {
      throw new Error(apiError(data, `${context} was rejected.`));
    }
    return data;
  }

  function userFrom(data) {
    return data?.user || data?.response?.user || data?.data?.user || data?.response || data;
  }

  async function signIn() {
    const base = baseUrl();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) throw new Error("Enter your account email and password.");
    localStorage.setItem(BASE_KEY, base);
    setStatus("Signing in…");

    const body = new URLSearchParams({ email, password }).toString();
    const headers = {
      "Accept": "application/json",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest"
    };
    let session;
    let loginError;
    // The maintained KOReader plugin uses the website RPC login because the EAPI login
    // has rejected valid accounts on some domains. Capture only the resulting session.
    try {
      const response = await api.relay("POST", `${base}/rpc.php`, headers, body);
      if (response.status >= 300 && response.status < 400) {
        throw new Error(`The sign-in address redirected (HTTP ${response.status}). Use the final HTTPS service address and try again.`);
      }
      let data = {};
      if (response.status >= 200 && response.status < 300) {
        try { data = JSON.parse(response.body); } catch (_) { /* Cookie headers may still contain the session. */ }
      } else {
        throw new Error(`Sign-in failed (HTTP ${response.status}).`);
      }
      if (data.success === 0 || data.success === false || data.response?.validationError) {
        throw new Error(apiError(data, "The service rejected the sign-in."));
      }
      session = sessionFromResponse(data, response.headers);
      if (!session) throw new Error("The sign-in response did not include a usable session.");
    } catch (error) {
      loginError = error;
    }
    if (!session) {
      try {
        const data = await relayJson("POST", `${base}/eapi/user/login`, headers, body, "Sign-in");
        session = sessionFromResponse(data, []);
      } catch (_) {
        throw loginError || new Error("Sign-in failed. Check the service address and account details.");
      }
    }
    if (!session) throw new Error("Sign-in did not return the session fields required by the API.");
    session.base = base;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    passwordInput.value = "";
    setStatus("Signed in for this browser tab. Search for a book to continue.");
    refreshQuota(session);
  }

  async function searchBooks(page = 1) {
    const session = readSession();
    if (!session) throw new Error("Sign in first. The session lasts for this browser tab.");
    const query = queryInput.value.trim();
    if (!query) throw new Error("Enter a title, author, or ISBN to search.");
    if (page === 1 || query !== lastQuery) currentPage = 1;
    else currentPage = page;
    lastQuery = query;
    localStorage.setItem(BASE_KEY, session.base);
    results.replaceChildren();
    setStatus("Searching…");

    const form = new URLSearchParams({ message: query, page: String(currentPage), limit: "10", "extensions[]": "epub" });
    if (languageInput.value) form.append("languages[]", languageInput.value);
    const data = await relayJson("POST", `${session.base}/eapi/book/search`, {
      "Accept": "application/json",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Cookie": cookieHeader(session),
      "User-Agent": "CrossPoint-ZLibrary/0.2"
    }, form.toString(), "Search");

    const books = data.books || data.data?.books || data.response?.books || [];
    if (!Array.isArray(books) || books.length === 0) {
      $("previous").disabled = currentPage <= 1;
      $("next").disabled = true;
      pageLabel.textContent = `Page ${currentPage}`;
      setStatus("No EPUB results found.");
      return;
    }
    $("previous").disabled = currentPage <= 1;
    $("next").disabled = books.length < 10;
    pageLabel.textContent = `Page ${currentPage}`;
    setStatus(`${books.length} result${books.length === 1 ? "" : "s"}.`);
    for (const book of books) {
      if (!book || !book.id || !book.hash || !book.title) continue;
      const ext = String(book.extension || book.ext || "epub").replace(/^\./, "").toLowerCase();
      if (ext !== "epub") continue;
      const row = document.createElement("article");
      row.className = "zl-result";
      const title = document.createElement("div");
      title.className = "zl-result-title";
      title.textContent = book.title;
      const details = document.createElement("div");
      details.className = "zl-muted";
      details.textContent = [book.author, ext.toUpperCase(), book.filesizeString].filter(Boolean).join(" · ");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Download EPUB";
      button.addEventListener("click", () => downloadBook(book, button).catch((error) => setStatus(error.message, true)));
      const actions = document.createElement("div");
      actions.className = "zl-actions";
      actions.appendChild(button);
      // Book page on the service itself, for reviewing cover, description
      // and edition details before downloading. Prefer a URL from the API
      // response when it stays on the same origin; otherwise build the
      // canonical /book/{id}/{hash} path.
      let pageUrl = null;
      try {
        const candidate = new URL(book.href || book.url || `/book/${encodeURIComponent(book.id)}/${encodeURIComponent(book.hash)}`, `${session.base}/`);
        if (candidate.origin === new URL(session.base).origin) pageUrl = candidate.href;
      } catch (_) { /* no link rather than a wrong one */ }
      if (pageUrl) {
        const link = document.createElement("a");
        link.href = pageUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open on web ↗";
        actions.appendChild(link);
      }
      row.append(title, details, actions);
      results.appendChild(row);
    }
  }

  function safeFilePart(value) {
    const cleaned = String(value || "book")
      .normalize("NFKC")
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "")
      .slice(0, 100);
    return cleaned || "book";
  }

  // --- Save options: optimize / fix metadata / rename ---------------------
  // The pipeline mirrors the companion app's Send: repair first (so the
  // optimizer fits the new cover to the screen), then optimize, then name
  // the file from its metadata when asked (always after a repair).

  function destFolder(prefs) {
    const folder = String(prefs.dest || DEFAULT_DEST).trim().replace(/\/+$/, "") || "/";
    if (!folder.startsWith("/") || folder.split("/").includes("..")) {
      throw new Error("Destination folder must be an absolute SD-card path like /Books/Z-Library.");
    }
    return folder;
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 B";
    const unit = Math.min(3, Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)));
    return `${(bytes / 1024 ** unit).toFixed(1)} ${["B", "KB", "MB", "GB"][unit]}`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // The firmware optimizer logs HTML-formatted messages; show plain text.
  function plainText(html) {
    return new DOMParser().parseFromString(String(html), "text/html").body.textContent;
  }

  async function fetchWithTimeout(url, options, ms, externalSignal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    const onAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  }

  const scriptLoads = new Map();
  function loadScriptOnce(src) {
    if (!scriptLoads.has(src)) {
      scriptLoads.set(src, new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.onload = resolve;
        script.onerror = () => { scriptLoads.delete(src); reject(new Error(`Could not load ${src} from the reader.`)); };
        document.body.appendChild(script);
      }));
    }
    return scriptLoads.get(src);
  }

  // Load the firmware's JSZip + EPUB optimizer (the File Manager's copies)
  // and give the optimizer the host globals it expects from its page:
  // screen size and quality settings, plus plain-text log helpers. On a
  // page that already provides them (the File Manager), the page's own
  // settings and log win and nothing is reloaded.
  async function ensureEpubTools(quality, needOptimizer = true) {
    let profile = { width: 480, height: 800 }; // X4 / Sticky; X3 below
    let embeddedFonts = false;
    try {
      const response = await fetchWithTimeout("/api/status", {}, 6000);
      if (response.ok) {
        const data = await response.json();
        if (data.device === "X3") profile = { width: 528, height: 792 };
        embeddedFonts = data.embeddedFonts === true;
      }
    } catch (_) { /* defaults above, like the File Manager's fallback */ }

    const setGlobal = (name, value, onlyIfUndefined = false) => {
      if (onlyIfUndefined && typeof window[name] !== "undefined") return;
      window[name] = value;
    };
    setGlobal("MAX_WIDTH", profile.width);
    setGlobal("MAX_HEIGHT", profile.height);
    setGlobal("JPEG_QUALITY", Math.max(1, Math.min(95, Math.round(Number(quality) || 85))));
    setGlobal("ENABLE_GRAYSCALE", true);
    setGlobal("ENABLE_AUTO_CROP", false);
    setGlobal("HANDEDNESS", "right", true);
    setGlobal("OVERLAP_PERCENT", 5, true);
    setGlobal("DEVICE_EMBEDDED_FONTS", embeddedFonts);
    setGlobal("operationCancelled", false);
    setGlobal("isBatchMode", false, true);
    setGlobal("exportLogCheckbox", null, true);
    setGlobal("autoCropProtectedPaths", new Set(), true);
    setGlobal("getImageState", () => 0, true);
    setGlobal("formatBytes", formatBytes, true);
    setGlobal("escapeHtml", escapeHtml, true);
    setGlobal("log", (message, type, tag) => logLine(tag || "INFO", plainText(message)), true);
    setGlobal("logImage", (name, width, height, format, size, newWidth, newHeight, newSize) =>
      logLine("IMAGE", `${name}: ${String(format).toUpperCase()} ${width}×${height}, ${formatBytes(size)} → JPEG ${newWidth}×${newHeight}, ${formatBytes(newSize)}`), true);
    setGlobal("logFix", (type, detail) => logLine("FIX", `${type}: ${plainText(detail)}`), true);
    setGlobal("logSummary", (originalSize, newSize, seconds) => {
      const delta = originalSize - newSize;
      const change = delta >= 0
        ? `Saved ${formatBytes(delta)} (${originalSize ? (delta / originalSize * 100).toFixed(1) : "0.0"}%)`
        : `Increased by ${formatBytes(-delta)}`;
      logLine("SUMMARY", `${formatBytes(originalSize)} → ${formatBytes(newSize)}. ${change}. ${Number(seconds).toFixed(1)}s.`);
    }, true);
    setGlobal("clearLog", () => {}, true);
    setGlobal("showLog", () => {}, true);
    setGlobal("exportLogToFile", () => {}, true);

    if (typeof JSZip === "undefined") await loadScriptOnce("/js/jszip.min.js");
    if (typeof convertEpubFile === "undefined") {
      // Older firmware may not serve the optimizer as its own file.
      // Optimize needs it; fix/rename do not (see metadataFilename).
      try { await loadScriptOnce("/js/epub-optimizer.js"); } catch (_) { /* handled below */ }
    }
    if (needOptimizer && typeof convertEpubFile === "undefined") {
      throw new Error("This firmware does not provide the EPUB optimizer (/js/epub-optimizer.js). Turn off Optimize EPUB to save the original.");
    }
  }

  // "Title - Author.epub" from the book's OPF. Uses the firmware
  // optimizer's helper when present, else parses the OPF with JSZip
  // alone so fix/rename still work on firmware without the optimizer.
  async function metadataFilename(file) {
    if (typeof getMetadataFilenameForEpub === "function") {
      return getMetadataFilenameForEpub(file);
    }
    if (typeof JSZip === "undefined") return "";
    const zip = await JSZip.loadAsync(file);
    let opfPath = null;
    const container = zip.file("META-INF/container.xml");
    if (container) {
      const match = (await container.async("string")).match(/<rootfile[^>]+full-path=["']([^"']+)["']/i);
      if (match && zip.file(match[1])) opfPath = match[1];
    }
    if (!opfPath) opfPath = Object.keys(zip.files).find((p) => p.toLowerCase().endsWith(".opf"));
    if (!opfPath) return "";
    const doc = new DOMParser().parseFromString(await zip.file(opfPath).async("string"), "application/xml");
    if (doc.querySelector("parsererror")) return "";
    const title = doc.getElementsByTagNameNS("*", "title")[0]?.textContent?.trim() || "";
    const creators = Array.from(doc.getElementsByTagNameNS("*", "creator"));
    const role = (el) => (el.getAttribute("role") || el.getAttribute("opf:role") || "").toLowerCase();
    const authorEl = creators.find((el) => role(el) === "aut") || creators.find((el) => !role(el)) || creators[0];
    const author = authorEl?.textContent?.trim() || authorEl?.getAttribute("opf:file-as") || "";
    const clean = (v) => String(v).replace(/[<>:\"/\\|?*\x00-\x1F]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").trim();
    const cleanTitle = clean(title);
    if (!cleanTitle) return "";
    let base = author && clean(author) ? `${cleanTitle} - ${clean(author)}` : cleanTitle;
    if (base.length > 180) base = base.substring(0, 180).replace(/\s+\S*$/g, "").trim() || base.substring(0, 180).trim();
    return `${base}.epub`;
  }

  // metadata.dev identifies the book and rewrites its cover, title, author,
  // description and series; the text is not touched. This uploads the whole
  // file to that service, so it only runs when the user turned it on.
  // Returns the repaired file, or null (reason logged) to carry on as-is.
  async function repairEpub(file) {
    const skip = (why) => { logLine("INFO", `${why}; saved with its own cover and details.`); return null; };
    if (file.size >= METADATA_LIMIT) return skip("Too large for metadata.dev (30 MB limit)");
    const startedAt = Date.now();
    const tick = () => setStatus(`Fixing cover and details via metadata.dev… ${Math.round((Date.now() - startedAt) / 1000)}s (a first-time identification can take minutes; keep this tab in front)`);
    tick();
    const ticker = setInterval(tick, 5000);
    repairAbort = new AbortController();
    cancelRepairButton.hidden = false;
    try {
      // Generous timeout: identifying a book the service has never seen
      // can take minutes (measured 309 s for one cold book, ~1 s once
      // cached), so the companion app's 90 s would abort exactly the
      // books that need repair most. The status line shows the wait.
      const response = await fetchWithTimeout(METADATA_API, {
        method: "POST",
        headers: { "Content-Type": "application/epub+zip" },
        body: file
      }, 360000, repairAbort.signal);
      if (!response.ok) {
        return skip(response.status === 404
          ? "metadata.dev couldn't identify this book"
          : `metadata.dev couldn't repair this book (${response.status})`);
      }
      const fixed = await response.blob();
      let report = {};
      try { report = JSON.parse(decodeURIComponent(response.headers.get("x-report") || "{}")); }
      catch (_) { /* the repaired file is still good without its report */ }
      const brief = (value) => {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        return text.length > 80 ? `${text.slice(0, 80)}…` : text;
      };
      for (const issue of report.issues || []) {
        if (issue.now != null) logLine("FIX", `${issue.field}: ${issue.was == null ? "missing" : brief(issue.was)} → ${brief(issue.now)}`);
      }
      for (const note of report.notes || []) logLine("INFO", String(note));
      return new File([fixed], file.name, { type: "application/epub+zip", lastModified: file.lastModified });
    } catch (error) {
      return skip(repairAbort && repairAbort.signal.aborted
        ? "Metadata fix cancelled"
        : `Couldn't reach metadata.dev (${error.message || error})`);
    } finally {
      clearInterval(ticker);
      repairAbort = null;
      cancelRepairButton.hidden = true;
    }
  }

  async function processEpub(file, prefs) {
    const optimize = async (input) => {
      setStatus(`Optimizing “${input.name}” for your reader…`);
      const blob = await convertEpubFile(input, (percent) =>
        setStatus(`Optimizing “${input.name}”… ${Math.round(percent)}%`));
      return new File([blob], input.name, { type: "application/epub+zip", lastModified: input.lastModified });
    };
    let repaired = false;
    let preOptimized = false;
    // metadata.dev rejects books at its 30 MB limit, so a large book is
    // optimized first to shrink under it, even when the Optimize toggle
    // is off; without that the repair could never run on such books.
    if (prefs.fixMetadata && file.size >= METADATA_LIMIT) {
      logLine("INFO", `Book is ${formatBytes(file.size)}, over metadata.dev's 30 MB limit; optimizing first to shrink it.`);
      try {
        await ensureEpubTools(prefs.quality, true);
        file = await optimize(file);
        preOptimized = true;
        logLine("INFO", `Optimized to ${formatBytes(file.size)}${file.size >= METADATA_LIMIT ? ", still over the limit; repair will be skipped" : ""}.`);
      } catch (error) {
        logLine("WARN", `Pre-optimize failed (${error.message || error}); repair will be skipped for this book.`);
      }
    }
    if (prefs.fixMetadata) {
      const fixed = await repairEpub(file);
      if (fixed) { file = fixed; repaired = true; }
    }
    let name = file.name;
    if (prefs.optimize || prefs.rename || repaired) {
      await ensureEpubTools(prefs.quality, prefs.optimize);
    }
    // Optimize after repair so a replaced cover is fitted too; skip only
    // when the pre-optimize already ran and repair changed nothing.
    if (prefs.optimize && !(preOptimized && !repaired)) {
      file = await optimize(file);
    }
    // A repaired book has a trustworthy title and author, so it is named
    // after them even without the rename option (companion-app behavior).
    if (prefs.rename || repaired) {
      try {
        const metadataName = await metadataFilename(file);
        if (metadataName) name = metadataName;
      } catch (_) { /* keep the current name */ }
    }
    return { file, name, repaired, optimized: preOptimized || prefs.optimize };
  }

  async function ensureFolder(folder) {
    const parts = folder.split("/").filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const parent = `/${parts.slice(0, i).join("/")}`;
      try {
        await fetch("/mkdir", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ path: parent, name: parts[i] }).toString()
        });
      } catch (_) { /* already exists, or the upload below will say so */ }
    }
  }

  function joinPath(folder, name) {
    return folder === "/" ? `/${name}` : `${folder}/${name}`;
  }

  // FAT is case-insensitive, and a repair forces the canonical
  // "Title - Author.epub" name, so a different edition already on the
  // card can collide with the book being saved. Never overwrite another
  // book: pick "Name (2).epub" instead. keepName is the in-place source
  // file, which may be overwritten (same book, possibly new case).
  async function uniqueName(folder, name, keepName) {
    if (keepName && name.toLowerCase() === keepName.toLowerCase()) return name;
    let existing;
    try {
      const response = await fetch(`/api/files?path=${encodeURIComponent(folder)}`, { cache: "no-store" });
      if (!response.ok) return name;
      const entries = await response.json();
      existing = new Set(entries.filter((e) => e && e.name).map((e) => e.name.toLowerCase()));
    } catch (_) {
      return name; // listing failed; do not block the save on it
    }
    if (!existing.has(name.toLowerCase())) return name;
    const stem = name.replace(/\.epub$/i, "");
    for (let n = 2; ; n++) {
      const candidate = `${stem} (${n}).epub`;
      if (!existing.has(candidate.toLowerCase())) {
        logLine("INFO", `“${name}” already exists in ${folder}; saving as “${candidate}” instead of overwriting it.`);
        return candidate;
      }
    }
  }

  async function uploadToReader(file, folder, name, keepName) {
    await ensureFolder(folder);
    const finalName = await uniqueName(folder, name, keepName);
    const form = new FormData();
    form.append("file", file, finalName);
    const response = await fetch(`/upload?path=${encodeURIComponent(folder)}&overwrite=1`, {
      method: "POST",
      body: form
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).trim();
      throw new Error(detail || `Upload to the reader failed (HTTP ${response.status}).`);
    }
    return joinPath(folder, finalName);
  }

  // Process per the save options, then write the result to the SD card.
  // If processing fails, the original is saved instead (the File Manager's
  // fallback) and the status line says so; nothing is silently dropped.
  async function saveProcessed(file, prefs, fallbackName) {
    const folder = destFolder(prefs);
    let processed;
    let note = "";
    try {
      processed = await processEpub(file, prefs);
    } catch (error) {
      logLine("ERROR", `Processing failed: ${error.message || error}`);
      processed = { file, name: fallbackName };
      note = " Processing failed, so the original was saved instead.";
    }
    setStatus(`Saving “${processed.name}” to the SD card…`);
    const path = await uploadToReader(processed.file, folder, processed.name);
    return { path, note };
  }

  function stagingPath(prefs) {
    // Download to the plugin's own folder first (hidden on most installs,
    // so the staging copy never shows in the Library), then read it back
    // into the browser for processing: api.relay caps bodies at 64 KB and
    // api.writeFile at 256 KB, so the SD card is the only way to get a
    // whole EPUB into the browser and back out again.
    const unique = (crypto.randomUUID && crypto.randomUUID()) ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (api.dir) return `${String(api.dir).replace(/\/+$/, "")}/staging-${unique}.epub`;
    return `${destFolder(prefs)}/zlibrary-staging-${unique}.epub`;
  }

  async function deleteFromReader(path) {
    try {
      const response = await fetch("/delete", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ path }).toString()
      });
      return response.ok;
    } catch (_) {
      return false;
    }
  }

  async function downloadBook(book, button) {
    const session = readSession();
    if (!session) throw new Error("Your tab session expired. Sign in again.");
    if (busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    const prefs = currentPrefs();
    const folder = destFolder(prefs);
    const fileName = `${safeFilePart(book.title)}.epub`;
    busy = true;
    button.disabled = true;
    clearLogLines();
    setStatus(`Getting the download link for “${book.title}”…`);
    try {
      const data = await relayJson("GET", `${session.base}/eapi/book/${encodeURIComponent(book.id)}/${encodeURIComponent(book.hash)}/file`, {
        "Accept": "application/json",
        "Cookie": cookieHeader(session),
        "User-Agent": "CrossPoint-ZLibrary/0.2"
      }, undefined, "Preparing download");
      const link = data.file?.downloadLink || data.downloadLink || data.url || data.link;
      if (!link) {
        const left = await refreshQuota(session);
        throw new Error(apiError(data, left === 0
          ? "Daily download limit reached. Try again tomorrow."
          : `The service did not return a download link${left != null ? ` (${left} downloads left today)` : ""}.`));
      }

      const downloadUrl = new URL(link, `${session.base}/`);
      if (downloadUrl.protocol !== "https:" || downloadUrl.username || downloadUrl.password) {
        throw new Error("The service returned an unsafe download address; no file was downloaded.");
      }
      const needsProcessing = prefs.optimize || prefs.fixMetadata || prefs.rename;
      if (!needsProcessing) {
        // Fast path, unchanged: the reader downloads straight to the SD
        // card and the book never passes through this browser.
        const destination = joinPath(folder, await uniqueName(folder, fileName));
        setStatus(`Downloading “${book.title}” to the reader…`);
        const result = await api.fetchToSd(downloadUrl.href, destination, {
          "User-Agent": "CrossPoint-ZLibrary/0.2"
        });
        if (result.status < 200 || result.status >= 300 || result.complete === false) {
          throw new Error(result.error || `Download failed (HTTP ${result.status || "?"}).`);
        }
        setStatus(`Saved to ${destination}.`);
        refreshQuota(session);
        return;
      }
      // Processing path: stage on the SD card, read back into the browser,
      // repair/optimize/rename here, upload the final file, drop staging.
      const staging = stagingPath(prefs);
      let downloaded = false;
      let saved = false;
      try {
        setStatus(`Downloading “${book.title}” to the reader…`);
        const result = await api.fetchToSd(downloadUrl.href, staging, {
          "User-Agent": "CrossPoint-ZLibrary/0.2"
        });
        if (result.status < 200 || result.status >= 300 || result.complete === false) {
          throw new Error(result.error || `Download failed (HTTP ${result.status || "?"}).`);
        }
        downloaded = true;
        const response = await fetch(`/download?path=${encodeURIComponent(staging)}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`Could not read the downloaded book back from the reader (HTTP ${response.status}).`);
        const file = new File([await response.blob()], fileName, { type: "application/epub+zip" });
        const { path, note } = await saveProcessed(file, prefs, fileName);
        saved = true;
        setStatus(`Saved to ${path}.${note}`);
        refreshQuota(session);
      } catch (error) {
        if (downloaded && !saved) {
          logLine("ERROR", `The downloaded book is kept at ${staging} on the SD card; move or rename it in the File Manager.`);
        }
        throw error;
      } finally {
        if (saved || !downloaded) await deleteFromReader(staging);
      }
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  // One or many local EPUBs: same options for all, processed one at a
  // time (the pipeline shares optimizer globals). A failure on one book
  // is logged and the queue moves on.
  async function uploadLocalEpub(button) {
    const files = [...(uploadFileInput.files || [])];
    if (!files.length) throw new Error("Choose an EPUB file first.");
    const bad = files.find((file) => !/\.epub$/i.test(file.name));
    if (bad) throw new Error(`Only .epub files can be uploaded here (“${bad.name}” is not one).`);
    if (busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    const prefs = currentPrefs();
    destFolder(prefs); // validate before doing any work
    const stopButton = $("upload-stop");
    busy = true;
    stopBatch = false;
    button.disabled = true;
    stopButton.hidden = files.length < 2;
    stopButton.disabled = false;
    clearLogLines();
    let saved = 0;
    const failed = [];
    try {
      for (let i = 0; i < files.length; i++) {
        if (stopBatch) {
          logLine("BATCH", `Stopped before “${files[i].name}”; ${files.length - i} book(s) not processed.`);
          break;
        }
        if (files.length > 1) {
          setStatus(`Upload ${i + 1}/${files.length}: “${files[i].name}”…`);
          logLine("BATCH", `[${i + 1}/${files.length}] ${files[i].name}`);
        }
        try {
          const { path, note } = await saveProcessed(files[i], prefs, files[i].name);
          saved++;
          if (files.length === 1) setStatus(`Saved to ${path}.${note}`);
          else logLine("BATCH", `saved to ${path}.${note}`);
        } catch (error) {
          failed.push(files[i].name);
          logLine("BATCH", `FAILED: ${error.message || error}`);
        }
      }
      if (files.length > 1) {
        setStatus(`Upload done: ${saved} saved` +
          (failed.length ? `, ${failed.length} failed (${failed.join(", ")}). See log.` : "."),
          failed.length > 0);
      } else if (failed.length) {
        throw new Error(`Upload failed: ${failed[0]}. See log.`);
      }
      if (!failed.length) uploadFileInput.value = "";
    } finally {
      busy = false;
      button.disabled = false;
      stopButton.hidden = true;
    }
  }

  function sdFolder() {
    const folder = sdFolderInput.value.trim().replace(/\/+$/, "") || "/";
    if (!folder.startsWith("/") || folder.split("/").includes("..")) {
      throw new Error("SD folder must be an absolute path like /Books.");
    }
    return folder;
  }

  async function listSdBooks() {
    const folder = sdFolder();
    setStatus(`Listing EPUBs in ${folder}…`);
    const response = await fetch(`/api/files?path=${encodeURIComponent(folder)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not list ${folder} (HTTP ${response.status}). Check the folder exists.`);
    const entries = await response.json();
    sdResults.replaceChildren();
    const addRow = (label, detail, buttonText, onClick, checkboxName) => {
      const row = document.createElement("article");
      row.className = "zl-result";
      const title = document.createElement("div");
      title.className = "zl-result-title";
      title.textContent = label;
      const details = document.createElement("div");
      details.className = "zl-muted";
      details.textContent = detail;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = buttonText;
      button.addEventListener("click", () => onClick(button).catch((error) => setStatus(error.message, true)));
      if (checkboxName) {
        const check = document.createElement("input");
        check.type = "checkbox";
        check.className = "zl-sd-check";
        check.value = checkboxName;
        check.setAttribute("aria-label", `Select ${checkboxName} for batch`);
        row.append(check, title, details, button);
      } else {
        row.append(title, details, button);
      }
      sdResults.appendChild(row);
    };
    if (folder !== "/") {
      const parent = folder.slice(0, folder.lastIndexOf("/")) || "/";
      addRow("..", parent, "Open folder", async () => { sdFolderInput.value = parent; refreshOptionUi(); await listSdBooks(); });
    }
    const dirs = entries.filter((e) => e && e.isDirectory && e.name);
    const epubs = entries.filter((e) => e && !e.isDirectory && e.name && (e.isEpub || /\.epub$/i.test(e.name)));
    for (const dir of dirs) {
      const target = joinPath(folder, dir.name);
      addRow(`${dir.name}/`, target, "Open folder", async () => { sdFolderInput.value = target; refreshOptionUi(); await listSdBooks(); });
    }
    if (epubs.length > 1) {
      const bar = document.createElement("div");
      bar.className = "zl-batch-bar";
      const selectAll = document.createElement("label");
      selectAll.className = "zl-check";
      const selectAllBox = document.createElement("input");
      selectAllBox.type = "checkbox";
      selectAllBox.addEventListener("change", () => {
        for (const box of sdResults.querySelectorAll(".zl-sd-check")) box.checked = selectAllBox.checked;
      });
      selectAll.append(selectAllBox, document.createTextNode("Select all"));
      const batchButton = document.createElement("button");
      batchButton.type = "button";
      batchButton.textContent = "Apply options to selected";
      batchButton.addEventListener("click", () => {
        const names = [...sdResults.querySelectorAll(".zl-sd-check:checked")].map((box) => box.value);
        applyToSdBatch(folder, names, batchButton, stopButton)
          .catch((error) => setStatus(error.message, true));
      });
      const stopButton = document.createElement("button");
      stopButton.type = "button";
      stopButton.textContent = "Stop after current book";
      stopButton.hidden = true;
      stopButton.addEventListener("click", () => { stopBatch = true; stopButton.disabled = true; });
      bar.append(selectAll, batchButton, stopButton);
      sdResults.appendChild(bar);
    }
    for (const book of epubs) {
      addRow(book.name, formatBytes(book.size), "Apply options",
        (button) => applyToSdBook(folder, book.name, button), book.name);
    }
    setStatus(epubs.length
      ? `${epubs.length} EPUB${epubs.length === 1 ? "" : "s"} in ${folder}. Turn on the options above, then Apply.`
      : `No EPUBs in ${folder}.`);
  }

  // Fix/optimize/rename a book that is already on the card, in place.
  // Unlike a fresh download there is no fallback copy to save: on any
  // failure the original on the card stays exactly as it was.
  async function applyOneSdBook(folder, name, prefs) {
    const path = joinPath(folder, name);
    const response = await fetch(`/download?path=${encodeURIComponent(path)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not read ${path} from the reader (HTTP ${response.status}).`);
    const file = new File([await response.blob()], name, { type: "application/epub+zip" });
    const processed = await processEpub(file, prefs);
    if (!processed.repaired && !processed.optimized && processed.name === name) {
      return { outcome: "unchanged" };
    }
    const saved = await uploadToReader(processed.file, folder, processed.name, name);
    const savedName = saved.slice(saved.lastIndexOf("/") + 1);
    if (savedName.toLowerCase() !== name.toLowerCase()) {
      if (!await deleteFromReader(path)) {
        logLine("WARN", `Saved as “${savedName}”, but the old file “${name}” could not be deleted; remove it in the File Manager.`);
      }
    }
    return { outcome: "saved", saved };
  }

  function requireSomeOption(prefs) {
    if (!prefs.optimize && !prefs.fixMetadata && !prefs.rename) {
      throw new Error("Turn on at least one option above first (Optimize, Fix cover and details, or Rename).");
    }
  }

  async function applyToSdBook(folder, name, button) {
    const prefs = currentPrefs();
    requireSomeOption(prefs);
    if (busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    busy = true;
    button.disabled = true;
    clearLogLines();
    try {
      setStatus(`Reading “${name}” from the SD card…`);
      const result = await applyOneSdBook(folder, name, prefs);
      if (result.outcome === "unchanged") {
        setStatus(`Nothing changed for “${name}”; the book on the card was left as it was.`);
        return;
      }
      await listSdBooks().catch(() => { /* the save already succeeded */ });
      setStatus(`Saved to ${result.saved}.`);
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  // Batch: same options applied to each selected book, one at a time.
  // A failure on one book is logged and the queue moves on; the failed
  // book stays untouched on the card.
  async function applyToSdBatch(folder, names, button, stopButton) {
    const prefs = currentPrefs();
    requireSomeOption(prefs);
    if (!names.length) throw new Error("Select at least one book first.");
    if (busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    busy = true;
    stopBatch = false;
    button.disabled = true;
    stopButton.hidden = false;
    stopButton.disabled = false;
    clearLogLines();
    let saved = 0;
    let unchanged = 0;
    const failed = [];
    try {
      for (let i = 0; i < names.length; i++) {
        if (stopBatch) {
          logLine("BATCH", `Stopped before “${names[i]}”; ${names.length - i} book(s) not processed.`);
          break;
        }
        setStatus(`Batch ${i + 1}/${names.length}: “${names[i]}”…`);
        logLine("BATCH", `[${i + 1}/${names.length}] ${names[i]}`);
        try {
          const result = await applyOneSdBook(folder, names[i], prefs);
          if (result.outcome === "saved") { saved++; logLine("BATCH", `saved to ${result.saved}`); }
          else { unchanged++; logLine("BATCH", "nothing changed, left as it was"); }
        } catch (error) {
          failed.push(names[i]);
          logLine("BATCH", `FAILED, left untouched: ${error.message || error}`);
        }
      }
      await listSdBooks().catch(() => { /* the saves already succeeded */ });
      setStatus(`Batch done: ${saved} saved, ${unchanged} unchanged` +
        (failed.length ? `, ${failed.length} failed (${failed.join(", ")}). See log.` : "."),
        failed.length > 0);
    } finally {
      busy = false;
      button.disabled = false;
      stopButton.hidden = true;
    }
  }

  $("signin").addEventListener("click", async () => {
    try { await signIn(); }
    catch (error) { setStatus(error.message || "Sign-in failed.", true); }
  });

  $("signout").addEventListener("click", () => {
    sessionStorage.removeItem(SESSION_KEY);
    passwordInput.value = "";
    results.replaceChildren();
    quotaLabel.hidden = true;
    setStatus("Forgot the session for this tab.");
  });

  $("search").addEventListener("click", async () => {
    try { await searchBooks(1); }
    catch (error) { setStatus(error.message || "Search failed.", true); }
  });

  $("previous").addEventListener("click", async () => {
    if (currentPage <= 1) return;
    try { await searchBooks(currentPage - 1); }
    catch (error) { setStatus(error.message || "Search failed.", true); }
  });

  $("next").addEventListener("click", async () => {
    try { await searchBooks(currentPage + 1); }
    catch (error) { setStatus(error.message || "Search failed.", true); }
  });

  $("upload-stop").addEventListener("click", (event) => {
    stopBatch = true;
    event.currentTarget.disabled = true;
  });

  $("upload").addEventListener("click", async (event) => {
    try { await uploadLocalEpub(event.currentTarget); }
    catch (error) { setStatus(error.message || "Upload failed.", true); }
  });

  $("sd-list").addEventListener("click", async () => {
    try { await listSdBooks(); }
    catch (error) { setStatus(error.message || "Could not list the SD card.", true); }
  });

  sdFolderInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("sd-list").click();
  });

  queryInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("search").click();
  });

  loadLocalCredentials();
  const existingSession = readSession();
  if (existingSession) refreshQuota(existingSession);
});
