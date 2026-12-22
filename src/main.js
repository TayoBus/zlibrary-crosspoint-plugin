/* CrossPoint browser plugin: Z-Library search and EPUB download, with the
   same send options as the CrossPoint companion app: optimize the EPUB for
   the reader's screen, fix cover/details via metadata.dev, and rename from
   the book's metadata. Optimization reuses the firmware's own optimizer
   (/js/epub-optimizer.js, the File Manager's), so nothing is vendored here.
   Source lives in src/; plugin.js is the bun bundle. */
import { createApi } from "./api.js";
import { SESSION_KEY } from "./constants.js";
import { createEpub } from "./epub.js";
import { initPrefs } from "./prefs.js";
import { createReader } from "./reader.js";
import { createUi } from "./ui.js";
import { destFolder, formatBytes, joinPath, safeFilePart } from "./util.js";

CrossPoint.registerPlugin((container, api) => {
  const els = createUi(container);
  const {
    passwordInput,
    queryInput,
    status,
    quotaLabel,
    results,
    uploadFileInput,
    sdFolderInput,
    sdResults,
    logBox,
    cancelRepairButton,
  } = els;
  const $ = els.$;
  const state = {
    currentPage: 1,
    lastQuery: "",
    busy: false,
    stopBatch: false,
    repairAbort: null,
  };
  cancelRepairButton.addEventListener("click", () => {
    if (state.repairAbort) state.repairAbort.abort();
  });
  const { currentPrefs, refreshOptionUi } = initPrefs(els);

  function logLine(tag, message) {
    logBox.hidden = false;
    logBox.textContent += `${tag}: ${message}\n`;
    logBox.scrollTop = logBox.scrollHeight;
  }
  function clearLogLines() {
    logBox.textContent = "";
    logBox.hidden = true;
  }
  function setStatus(message, isError = false) {
    status.textContent = message;
    status.style.color = isError ? "#b00020" : "";
  }

  // Cross-module calls go through ctx so modules stay decoupled; every
  // entry is assigned below before any handler can run.
  const ctx = { els, api, state, setStatus, logLine, clearLogLines, downloadBook };
  const {
    loadLocalCredentials,
    readSession,
    refreshQuota,
    relayJson,
    signIn,
    searchBooks,
    cookieHeader,
    apiError,
  } = createApi(ctx);
  const { processEpub } = createEpub(ctx);
  ctx.processEpub = processEpub;
  const { uniqueName, uploadToReader, saveProcessed, stagingPath, deleteFromReader } =
    createReader(ctx);

  async function downloadBook(book, button) {
    const session = readSession();
    if (!session) throw new Error("Your tab session expired. Sign in again.");
    if (state.busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    const prefs = currentPrefs();
    const folder = destFolder(prefs);
    const fileName = `${safeFilePart(book.title)}.epub`;
    state.busy = true;
    button.disabled = true;
    clearLogLines();
    setStatus(`Getting the download link for “${book.title}”…`);
    try {
      const data = await relayJson(
        "GET",
        `${session.base}/eapi/book/${encodeURIComponent(book.id)}/${encodeURIComponent(book.hash)}/file`,
        {
          Accept: "application/json",
          Cookie: cookieHeader(session),
          "User-Agent": "CrossPoint-ZLibrary/0.2",
        },
        undefined,
        "Preparing download",
      );
      const link = data.file?.downloadLink || data.downloadLink || data.url || data.link;
      if (!link) {
        const left = await refreshQuota(session);
        throw new Error(
          apiError(
            data,
            left === 0
              ? "Daily download limit reached. Try again tomorrow."
              : `The service did not return a download link${left != null ? ` (${left} downloads left today)` : ""}.`,
          ),
        );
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
          "User-Agent": "CrossPoint-ZLibrary/0.2",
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
          "User-Agent": "CrossPoint-ZLibrary/0.2",
        });
        if (result.status < 200 || result.status >= 300 || result.complete === false) {
          throw new Error(result.error || `Download failed (HTTP ${result.status || "?"}).`);
        }
        downloaded = true;
        const response = await fetch(`/download?path=${encodeURIComponent(staging)}`, {
          cache: "no-store",
        });
        if (!response.ok)
          throw new Error(
            `Could not read the downloaded book back from the reader (HTTP ${response.status}).`,
          );
        const file = new File([await response.blob()], fileName, { type: "application/epub+zip" });
        const { path, note } = await saveProcessed(file, prefs, fileName);
        saved = true;
        setStatus(`Saved to ${path}.${note}`);
        refreshQuota(session);
      } catch (error) {
        if (downloaded && !saved) {
          logLine(
            "ERROR",
            `The downloaded book is kept at ${staging} on the SD card; move or rename it in the File Manager.`,
          );
        }
        throw error;
      } finally {
        if (saved || !downloaded) await deleteFromReader(staging);
      }
    } finally {
      state.busy = false;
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
    if (state.busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    const prefs = currentPrefs();
    destFolder(prefs); // validate before doing any work
    const stopButton = $("upload-stop");
    state.busy = true;
    state.stopBatch = false;
    button.disabled = true;
    stopButton.hidden = files.length < 2;
    stopButton.disabled = false;
    clearLogLines();
    let saved = 0;
    const failed = [];
    try {
      for (let i = 0; i < files.length; i++) {
        if (state.stopBatch) {
          logLine(
            "BATCH",
            `Stopped before “${files[i].name}”; ${files.length - i} book(s) not processed.`,
          );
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
        setStatus(
          `Upload done: ${saved} saved` +
            (failed.length ? `, ${failed.length} failed (${failed.join(", ")}). See log.` : "."),
          failed.length > 0,
        );
      } else if (failed.length) {
        throw new Error(`Upload failed: ${failed[0]}. See log.`);
      }
      if (!failed.length) uploadFileInput.value = "";
    } finally {
      state.busy = false;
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
    const response = await fetch(`/api/files?path=${encodeURIComponent(folder)}`, {
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(
        `Could not list ${folder} (HTTP ${response.status}). Check the folder exists.`,
      );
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
      button.addEventListener("click", () =>
        onClick(button).catch((error) => setStatus(error.message, true)),
      );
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
      addRow("..", parent, "Open folder", async () => {
        sdFolderInput.value = parent;
        refreshOptionUi();
        await listSdBooks();
      });
    }
    const dirs = entries.filter((e) => e && e.isDirectory && e.name);
    const epubs = entries.filter(
      (e) => e && !e.isDirectory && e.name && (e.isEpub || /\.epub$/i.test(e.name)),
    );
    for (const dir of dirs) {
      const target = joinPath(folder, dir.name);
      addRow(`${dir.name}/`, target, "Open folder", async () => {
        sdFolderInput.value = target;
        refreshOptionUi();
        await listSdBooks();
      });
    }
    if (epubs.length > 1) {
      const bar = document.createElement("div");
      bar.className = "zl-batch-bar";
      const selectAll = document.createElement("label");
      selectAll.className = "zl-check";
      const selectAllBox = document.createElement("input");
      selectAllBox.type = "checkbox";
      selectAllBox.addEventListener("change", () => {
        for (const box of sdResults.querySelectorAll(".zl-sd-check"))
          box.checked = selectAllBox.checked;
      });
      selectAll.append(selectAllBox, document.createTextNode("Select all"));
      const batchButton = document.createElement("button");
      batchButton.type = "button";
      batchButton.textContent = "Apply options to selected";
      batchButton.addEventListener("click", () => {
        const names = [...sdResults.querySelectorAll(".zl-sd-check:checked")].map(
          (box) => box.value,
        );
        applyToSdBatch(folder, names, batchButton, stopButton).catch((error) =>
          setStatus(error.message, true),
        );
      });
      const stopButton = document.createElement("button");
      stopButton.type = "button";
      stopButton.textContent = "Stop after current book";
      stopButton.hidden = true;
      stopButton.addEventListener("click", () => {
        state.stopBatch = true;
        stopButton.disabled = true;
      });
      bar.append(selectAll, batchButton, stopButton);
      sdResults.appendChild(bar);
    }
    for (const book of epubs) {
      addRow(
        book.name,
        formatBytes(book.size),
        "Apply options",
        (button) => applyToSdBook(folder, book.name, button),
        book.name,
      );
    }
    setStatus(
      epubs.length
        ? `${epubs.length} EPUB${epubs.length === 1 ? "" : "s"} in ${folder}. Turn on the options above, then Apply.`
        : `No EPUBs in ${folder}.`,
    );
  }

  // Fix/optimize/rename a book that is already on the card, in place.
  // Unlike a fresh download there is no fallback copy to save: on any
  // failure the original on the card stays exactly as it was.
  async function applyOneSdBook(folder, name, prefs) {
    const path = joinPath(folder, name);
    const response = await fetch(`/download?path=${encodeURIComponent(path)}`, {
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(`Could not read ${path} from the reader (HTTP ${response.status}).`);
    const file = new File([await response.blob()], name, { type: "application/epub+zip" });
    const processed = await processEpub(file, prefs);
    if (
      !processed.repaired &&
      !processed.optimized &&
      !processed.romanized &&
      processed.name === name
    ) {
      return { outcome: "unchanged" };
    }
    const saved = await uploadToReader(processed.file, folder, processed.name, name);
    const savedName = saved.slice(saved.lastIndexOf("/") + 1);
    if (savedName.toLowerCase() !== name.toLowerCase()) {
      if (!(await deleteFromReader(path))) {
        logLine(
          "WARN",
          `Saved as “${savedName}”, but the old file “${name}” could not be deleted; remove it in the File Manager.`,
        );
      }
    }
    return { outcome: "saved", saved };
  }

  function requireSomeOption(prefs) {
    if (!prefs.optimize && !prefs.fixMetadata && !prefs.rename) {
      throw new Error(
        "Turn on at least one option above first (Optimize, Fix cover and details, or Rename).",
      );
    }
  }

  async function applyToSdBook(folder, name, button) {
    const prefs = currentPrefs();
    requireSomeOption(prefs);
    if (state.busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    state.busy = true;
    button.disabled = true;
    clearLogLines();
    try {
      setStatus(`Reading “${name}” from the SD card…`);
      const result = await applyOneSdBook(folder, name, prefs);
      if (result.outcome === "unchanged") {
        setStatus(`Nothing changed for “${name}”; the book on the card was left as it was.`);
        return;
      }
      await listSdBooks().catch(() => {
        /* the save already succeeded */
      });
      setStatus(`Saved to ${result.saved}.`);
    } finally {
      state.busy = false;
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
    if (state.busy) throw new Error("Another book is still being saved. Wait for it to finish.");
    state.busy = true;
    state.stopBatch = false;
    button.disabled = true;
    stopButton.hidden = false;
    stopButton.disabled = false;
    clearLogLines();
    let saved = 0;
    let unchanged = 0;
    const failed = [];
    try {
      for (let i = 0; i < names.length; i++) {
        if (state.stopBatch) {
          logLine(
            "BATCH",
            `Stopped before “${names[i]}”; ${names.length - i} book(s) not processed.`,
          );
          break;
        }
        setStatus(`Batch ${i + 1}/${names.length}: “${names[i]}”…`);
        logLine("BATCH", `[${i + 1}/${names.length}] ${names[i]}`);
        try {
          const result = await applyOneSdBook(folder, names[i], prefs);
          if (result.outcome === "saved") {
            saved++;
            logLine("BATCH", `saved to ${result.saved}`);
          } else {
            unchanged++;
            logLine("BATCH", "nothing changed, left as it was");
          }
        } catch (error) {
          failed.push(names[i]);
          logLine("BATCH", `FAILED, left untouched: ${error.message || error}`);
        }
      }
      await listSdBooks().catch(() => {
        /* the saves already succeeded */
      });
      setStatus(
        `Batch done: ${saved} saved, ${unchanged} unchanged` +
          (failed.length ? `, ${failed.length} failed (${failed.join(", ")}). See log.` : "."),
        failed.length > 0,
      );
    } finally {
      state.busy = false;
      button.disabled = false;
      stopButton.hidden = true;
    }
  }

  $("signin").addEventListener("click", async () => {
    try {
      await signIn();
    } catch (error) {
      setStatus(error.message || "Sign-in failed.", true);
    }
  });

  $("signout").addEventListener("click", () => {
    sessionStorage.removeItem(SESSION_KEY);
    passwordInput.value = "";
    results.replaceChildren();
    quotaLabel.hidden = true;
    setStatus("Forgot the session for this tab.");
  });

  $("search").addEventListener("click", async () => {
    try {
      await searchBooks(1);
    } catch (error) {
      setStatus(error.message || "Search failed.", true);
    }
  });

  $("previous").addEventListener("click", async () => {
    if (state.currentPage <= 1) return;
    try {
      await searchBooks(state.currentPage - 1);
    } catch (error) {
      setStatus(error.message || "Search failed.", true);
    }
  });

  $("next").addEventListener("click", async () => {
    try {
      await searchBooks(state.currentPage + 1);
    } catch (error) {
      setStatus(error.message || "Search failed.", true);
    }
  });

  $("upload-stop").addEventListener("click", (event) => {
    state.stopBatch = true;
    event.currentTarget.disabled = true;
  });

  $("upload").addEventListener("click", async (event) => {
    try {
      await uploadLocalEpub(event.currentTarget);
    } catch (error) {
      setStatus(error.message || "Upload failed.", true);
    }
  });

  $("sd-list").addEventListener("click", async () => {
    try {
      await listSdBooks();
    } catch (error) {
      setStatus(error.message || "Could not list the SD card.", true);
    }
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
