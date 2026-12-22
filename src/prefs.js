import { BASE_KEY, DEFAULT_DEST, PREFS_KEY } from "./constants.js";

/**
 * Load persisted save options into the form and wire change listeners.
 * @param {any} els element refs from createUi
 * @returns {{ currentPrefs: () => any, refreshOptionUi: () => void }}
 */
export function initPrefs(els) {
  els.baseInput.value = localStorage.getItem(BASE_KEY) || "";
  // Save options persist in this browser, like the companion app's prefs.
  // Everything that changes the book (or sends it to metadata.dev) is off
  // until the user turns it on.
  const prefs = {
    dest: DEFAULT_DEST,
    optimize: false,
    quality: 85,
    fixMetadata: false,
    rename: false,
    sdFolder: "/Books",
    language: "",
  };
  try {
    Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"));
  } catch (_) {
    /* defaults */
  }
  els.destInput.value = prefs.dest;
  els.sdFolderInput.value = prefs.sdFolder;
  els.languageInput.value = prefs.language || "";
  els.optimizeInput.checked = !!prefs.optimize;
  els.qualityInput.value = String(Math.max(30, Math.min(95, Number(prefs.quality) || 85)));
  els.fixMetadataInput.checked = !!prefs.fixMetadata;
  els.renameInput.checked = !!prefs.rename;

  function currentPrefs() {
    return {
      dest: els.destInput.value.trim() || DEFAULT_DEST,
      optimize: els.optimizeInput.checked,
      quality: Number(els.qualityInput.value) || 85,
      fixMetadata: els.fixMetadataInput.checked,
      rename: els.renameInput.checked,
      sdFolder: els.sdFolderInput.value.trim() || "/Books",
      language: els.languageInput.value,
    };
  }

  function refreshOptionUi() {
    els.qualityRow.hidden = !els.optimizeInput.checked;
    els.qualityValue.textContent = els.qualityInput.value;
  }
  function savePrefs() {
    refreshOptionUi();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(currentPrefs()));
    } catch (_) {
      /* convenience only */
    }
  }
  for (const input of [
    els.destInput,
    els.optimizeInput,
    els.qualityInput,
    els.fixMetadataInput,
    els.renameInput,
    els.sdFolderInput,
    els.languageInput,
  ]) {
    input.addEventListener("change", savePrefs);
    input.addEventListener("input", refreshOptionUi);
  }
  refreshOptionUi();
  return { currentPrefs, refreshOptionUi };
}
