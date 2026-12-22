import { METADATA_API, METADATA_LIMIT } from "./constants.js";
import { hasCjk, romanizeAuthor } from "./romanize.js";
import { escapeHtml, formatBytes, plainText } from "./util.js";

/**
 * EPUB pipeline: repair via metadata.dev, optimize with the firmware
 * optimizer, rename from metadata.
 * @param {any} ctx shared plugin context (els, state, status/log)
 */
export function createEpub(ctx) {
  const { els, state, setStatus, logLine } = ctx;
  // --- Save options: optimize / fix metadata / rename ---------------------
  // The pipeline mirrors the companion app's Send: repair first (so the
  // optimizer fits the new cover to the screen), then optimize, then name
  // the file from its metadata when asked (always after a repair).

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
      scriptLoads.set(
        src,
        new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = src;
          script.onload = resolve;
          script.onerror = () => {
            scriptLoads.delete(src);
            reject(new Error(`Could not load ${src} from the reader.`));
          };
          document.body.appendChild(script);
        }),
      );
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
    } catch (_) {
      /* defaults above, like the File Manager's fallback */
    }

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
    setGlobal("log", (message, _type, tag) => logLine(tag || "INFO", plainText(message)), true);
    setGlobal(
      "logImage",
      (name, width, height, format, size, newWidth, newHeight, newSize) =>
        logLine(
          "IMAGE",
          `${name}: ${String(format).toUpperCase()} ${width}×${height}, ${formatBytes(size)} → JPEG ${newWidth}×${newHeight}, ${formatBytes(newSize)}`,
        ),
      true,
    );
    setGlobal("logFix", (type, detail) => logLine("FIX", `${type}: ${plainText(detail)}`), true);
    setGlobal(
      "logSummary",
      (originalSize, newSize, seconds) => {
        const delta = originalSize - newSize;
        const change =
          delta >= 0
            ? `Saved ${formatBytes(delta)} (${originalSize ? ((delta / originalSize) * 100).toFixed(1) : "0.0"}%)`
            : `Increased by ${formatBytes(-delta)}`;
        logLine(
          "SUMMARY",
          `${formatBytes(originalSize)} → ${formatBytes(newSize)}. ${change}. ${Number(seconds).toFixed(1)}s.`,
        );
      },
      true,
    );
    setGlobal("clearLog", () => {}, true);
    setGlobal("showLog", () => {}, true);
    setGlobal("exportLogToFile", () => {}, true);

    if (typeof JSZip === "undefined") await loadScriptOnce("/js/jszip.min.js");
    if (typeof convertEpubFile === "undefined") {
      // Older firmware may not serve the optimizer as its own file.
      // Optimize needs it; fix/rename do not (see metadataFilename).
      try {
        await loadScriptOnce("/js/epub-optimizer.js");
      } catch (_) {
        /* handled below */
      }
    }
    if (needOptimizer && typeof convertEpubFile === "undefined") {
      throw new Error(
        "This firmware does not provide the EPUB optimizer (/js/epub-optimizer.js). Turn off Optimize EPUB to save the original.",
      );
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
      const match = (await container.async("string")).match(
        /<rootfile[^>]+full-path=["']([^"']+)["']/i,
      );
      if (match && zip.file(match[1])) opfPath = match[1];
    }
    if (!opfPath) opfPath = Object.keys(zip.files).find((p) => p.toLowerCase().endsWith(".opf"));
    if (!opfPath) return "";
    const doc = new DOMParser().parseFromString(
      await zip.file(opfPath).async("string"),
      "application/xml",
    );
    if (doc.querySelector("parsererror")) return "";
    const title = doc.getElementsByTagNameNS("*", "title")[0]?.textContent?.trim() || "";
    const creators = Array.from(doc.getElementsByTagNameNS("*", "creator"));
    const role = (el) =>
      (el.getAttribute("role") || el.getAttribute("opf:role") || "").toLowerCase();
    const authorEl =
      creators.find((el) => role(el) === "aut") || creators.find((el) => !role(el)) || creators[0];
    const author = authorEl?.textContent?.trim() || authorEl?.getAttribute("opf:file-as") || "";
    const clean = (v) =>
      String(v)
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[. ]+|[. ]+$/g, "")
        .trim();
    const cleanTitle = clean(title);
    if (!cleanTitle) return "";
    let base = author && clean(author) ? `${cleanTitle} - ${clean(author)}` : cleanTitle;
    if (base.length > 180)
      base =
        base
          .substring(0, 180)
          .replace(/\s+\S*$/g, "")
          .trim() || base.substring(0, 180).trim();
    return `${base}.epub`;
  }

  // Readers without CJK glyphs show a CJK dc:creator as boxes, and
  // metadata.dev often returns the author in CJK (太宰治), so a CJK
  // creator is rewritten in Latin letters in the OPF itself. The
  // original stays in opf:file-as. Runs whenever the book is processed,
  // whatever options are on; a name that cannot be romanized is left
  // alone. Returns { file, changed }.
  async function romanizeCreators(file) {
    if (typeof JSZip === "undefined") return { file, changed: false };
    const zip = await JSZip.loadAsync(file);
    let opfPath = null;
    const container = zip.file("META-INF/container.xml");
    if (container) {
      const match = (await container.async("string")).match(
        /<rootfile[^>]+full-path=["']([^"']+)["']/i,
      );
      if (match && zip.file(match[1])) opfPath = match[1];
    }
    if (!opfPath) opfPath = Object.keys(zip.files).find((p) => p.toLowerCase().endsWith(".opf"));
    if (!opfPath) return { file, changed: false };
    const doc = new DOMParser().parseFromString(
      await zip.file(opfPath).async("string"),
      "application/xml",
    );
    if (doc.querySelector("parsererror")) return { file, changed: false };
    let changed = false;
    for (const creator of Array.from(doc.getElementsByTagNameNS("*", "creator"))) {
      const original = creator.textContent.trim();
      if (!hasCjk(original)) continue;
      const latin = romanizeAuthor(original);
      if (!latin) {
        logLine("INFO", `Author “${original}” is in CJK and could not be romanized; left as-is.`);
        continue;
      }
      creator.textContent = latin;
      if (!creator.getAttribute("opf:file-as")) {
        // opf:file-as needs its namespace declared or the OPF stops
        // being well-formed XML for strict parsers.
        if (!doc.documentElement.getAttribute("xmlns:opf")) {
          doc.documentElement.setAttribute("xmlns:opf", "http://www.idpf.org/2007/opf");
        }
        creator.setAttribute("opf:file-as", original);
      }
      const id = creator.getAttribute("id");
      if (id) {
        for (const meta of Array.from(doc.getElementsByTagNameNS("*", "meta"))) {
          if (
            meta.getAttribute("refines") === `#${id}` &&
            meta.getAttribute("property") === "file-as"
          ) {
            meta.textContent = latin;
          }
        }
      }
      logLine("FIX", `author: ${original} → ${latin} (romanized for readers without CJK glyphs)`);
      changed = true;
    }
    if (!changed) return { file, changed: false };
    zip.file(opfPath, new XMLSerializer().serializeToString(doc));
    // Rebuild with mimetype first and stored, as EPUB requires.
    const out = new JSZip();
    const mimetype = zip.file("mimetype");
    if (mimetype)
      out.file("mimetype", await mimetype.async("uint8array"), { compression: "STORE" });
    for (const [path, entry] of Object.entries(zip.files)) {
      if (entry.dir || path === "mimetype") continue;
      out.file(path, await entry.async("uint8array"), { date: entry.date });
    }
    const blob = await out.generateAsync({
      type: "blob",
      mimeType: "application/epub+zip",
      compression: "DEFLATE",
    });
    return {
      file: new File([blob], file.name, {
        type: "application/epub+zip",
        lastModified: file.lastModified,
      }),
      changed: true,
    };
  }

  // metadata.dev identifies the book and rewrites its cover, title, author,
  // description and series; the text is not touched. This uploads the whole
  // file to that service, so it only runs when the user turned it on.
  // Returns the repaired file, or null (reason logged) to carry on as-is.
  async function repairEpub(file) {
    const skip = (why) => {
      logLine("INFO", `${why}; saved with its own cover and details.`);
      return null;
    };
    if (file.size >= METADATA_LIMIT) return skip("Too large for metadata.dev (30 MB limit)");
    const startedAt = Date.now();
    const tick = () =>
      setStatus(
        `Fixing cover and details via metadata.dev… ${Math.round((Date.now() - startedAt) / 1000)}s (a first-time identification can take minutes; keep this tab in front)`,
      );
    tick();
    const ticker = setInterval(tick, 5000);
    state.repairAbort = new AbortController();
    els.cancelRepairButton.hidden = false;
    try {
      // Generous timeout: identifying a book the service has never seen
      // can take minutes (measured 309 s for one cold book, ~1 s once
      // cached), so the companion app's 90 s would abort exactly the
      // books that need repair most. The status line shows the wait.
      const response = await fetchWithTimeout(
        METADATA_API,
        {
          method: "POST",
          headers: { "Content-Type": "application/epub+zip" },
          body: file,
        },
        360000,
        state.repairAbort.signal,
      );
      if (!response.ok) {
        return skip(
          response.status === 404
            ? "metadata.dev couldn't identify this book"
            : `metadata.dev couldn't repair this book (${response.status})`,
        );
      }
      const fixed = await response.blob();
      let report = {};
      try {
        report = JSON.parse(decodeURIComponent(response.headers.get("x-report") || "{}"));
      } catch (_) {
        /* the repaired file is still good without its report */
      }
      const brief = (value) => {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        return text.length > 80 ? `${text.slice(0, 80)}…` : text;
      };
      for (const issue of report.issues || []) {
        if (issue.now != null)
          logLine(
            "FIX",
            `${issue.field}: ${issue.was == null ? "missing" : brief(issue.was)} → ${brief(issue.now)}`,
          );
      }
      for (const note of report.notes || []) logLine("INFO", String(note));
      return new File([fixed], file.name, {
        type: "application/epub+zip",
        lastModified: file.lastModified,
      });
    } catch (error) {
      return skip(
        state.repairAbort && state.repairAbort.signal.aborted
          ? "Metadata fix cancelled"
          : `Couldn't reach metadata.dev (${error.message || error})`,
      );
    } finally {
      clearInterval(ticker);
      state.repairAbort = null;
      els.cancelRepairButton.hidden = true;
    }
  }

  async function processEpub(file, prefs) {
    const optimize = async (input) => {
      setStatus(`Optimizing “${input.name}” for your reader…`);
      const blob = await convertEpubFile(input, (percent) =>
        setStatus(`Optimizing “${input.name}”… ${Math.round(percent)}%`),
      );
      return new File([blob], input.name, {
        type: "application/epub+zip",
        lastModified: input.lastModified,
      });
    };
    let repaired = false;
    let preOptimized = false;
    // metadata.dev rejects books at its 30 MB limit, so a large book is
    // optimized first to shrink under it, even when the Optimize toggle
    // is off; without that the repair could never run on such books.
    if (prefs.fixMetadata && file.size >= METADATA_LIMIT) {
      logLine(
        "INFO",
        `Book is ${formatBytes(file.size)}, over metadata.dev's 30 MB limit; optimizing first to shrink it.`,
      );
      try {
        await ensureEpubTools(prefs.quality, true);
        file = await optimize(file);
        preOptimized = true;
        logLine(
          "INFO",
          `Optimized to ${formatBytes(file.size)}${file.size >= METADATA_LIMIT ? ", still over the limit; repair will be skipped" : ""}.`,
        );
      } catch (error) {
        logLine(
          "WARN",
          `Pre-optimize failed (${error.message || error}); repair will be skipped for this book.`,
        );
      }
    }
    if (prefs.fixMetadata) {
      const fixed = await repairEpub(file);
      if (fixed) {
        file = fixed;
        repaired = true;
      }
    }
    let name = file.name;
    await ensureEpubTools(prefs.quality, prefs.optimize);
    // Optimize after repair so a replaced cover is fitted too; skip only
    // when the pre-optimize already ran and repair changed nothing.
    if (prefs.optimize && !(preOptimized && !repaired)) {
      file = await optimize(file);
    }
    let romanized = false;
    try {
      const result = await romanizeCreators(file);
      file = result.file;
      romanized = result.changed;
    } catch (error) {
      logLine("WARN", `Author romanization failed (${error.message || error}); book saved as-is.`);
    }
    // A repaired book has a trustworthy title and author, so it is named
    // after them even without the rename option (companion-app behavior).
    if (prefs.rename || repaired) {
      try {
        const metadataName = await metadataFilename(file);
        if (metadataName) name = metadataName;
      } catch (_) {
        /* keep the current name */
      }
    }
    return { file, name, repaired, romanized, optimized: preOptimized || prefs.optimize };
  }
  return { processEpub };
}
