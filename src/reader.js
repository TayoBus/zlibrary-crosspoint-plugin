import { destFolder, joinPath } from "./util.js";

/**
 * SD-card file operations through the reader's HTTP endpoints.
 * @param {any} ctx shared plugin context (api, status/log, processEpub)
 */
export function createReader(ctx) {
  const { api, setStatus, logLine } = ctx;
  async function ensureFolder(folder) {
    const parts = folder.split("/").filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const parent = `/${parts.slice(0, i).join("/")}`;
      try {
        await fetch("/mkdir", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ path: parent, name: parts[i] }).toString(),
        });
      } catch (_) {
        /* already exists, or the upload below will say so */
      }
    }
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
      const response = await fetch(`/api/files?path=${encodeURIComponent(folder)}`, {
        cache: "no-store",
      });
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
        logLine(
          "INFO",
          `“${name}” already exists in ${folder}; saving as “${candidate}” instead of overwriting it.`,
        );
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
      body: form,
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).trim();
      throw new Error(detail || `Upload to the reader failed (HTTP ${response.status}).`);
    }
    return joinPath(folder, finalName);
  }

  // Process per the save options, then write the result to the SD card.
  // If processing fails, the original is saved instead (the File Manager's
  // fallback) and the els.status line says so; nothing is silently dropped.
  async function saveProcessed(file, prefs, fallbackName) {
    const folder = destFolder(prefs);
    let processed;
    let note = "";
    try {
      processed = await ctx.processEpub(file, prefs);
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
    const unique =
      (crypto.randomUUID && crypto.randomUUID()) ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (api.dir) return `${String(api.dir).replace(/\/+$/, "")}/staging-${unique}.epub`;
    return `${destFolder(prefs)}/zlibrary-staging-${unique}.epub`;
  }

  async function deleteFromReader(path) {
    try {
      const response = await fetch("/delete", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ path }).toString(),
      });
      return response.ok;
    } catch (_) {
      return false;
    }
  }
  return { uniqueName, uploadToReader, saveProcessed, stagingPath, deleteFromReader };
}
