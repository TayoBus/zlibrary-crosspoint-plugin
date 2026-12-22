import { DEFAULT_DEST } from "./constants.js";

export function safeFilePart(value) {
  const cleaned = String(value || "book")
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 100);
  return cleaned || "book";
}

export function destFolder(prefs) {
  const folder =
    String(prefs.dest || DEFAULT_DEST)
      .trim()
      .replace(/\/+$/, "") || "/";
  if (!folder.startsWith("/") || folder.split("/").includes("..")) {
    throw new Error("Destination folder must be an absolute SD-card path like /Books/Z-Library.");
  }
  return folder;
}

export function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const unit = Math.min(3, Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)));
  return `${(bytes / 1024 ** unit).toFixed(1)} ${["B", "KB", "MB", "GB"][unit]}`;
}

export function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

// The firmware optimizer logs HTML-formatted messages; show plain text.
export function plainText(html) {
  return new DOMParser().parseFromString(String(html), "text/html").body.textContent;
}

export function joinPath(folder, name) {
  return folder === "/" ? `/${name}` : `${folder}/${name}`;
}
