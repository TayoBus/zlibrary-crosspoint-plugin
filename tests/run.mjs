// Headless test: plugin.js + firmware jszip/epub-optimizer + mocked reader.

import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const ROOT = new URL("..", import.meta.url).pathname;
const files = {
  "/": ["tests/page.html", "text/html"],
  "/plugin.js": ["zlibrary.crosspoint-plugin/plugin.js", "text/javascript"],
  "/js/jszip.min.js": ["tests/fixtures/jszip.min.js", "text/javascript"],
  "/js/epub-optimizer.js": ["tests/fixtures/epub-optimizer.js", "text/javascript"],
};
const server = Bun.serve({
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname;
    const entry = files[path];
    if (!entry) return new Response("nf", { status: 404 });
    return new Response(readFileSync(ROOT + entry[0]), { headers: { "content-type": entry[1] } });
  },
});
const base = `http://127.0.0.1:${server.port}/`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ["--no-sandbox"],
});
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
page.on("console", (m) => {
  if (m.type() === "error") console.log("CONSOLE:", m.text());
});

let failures = 0;
const check = (label, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"} ${label}${extra ? " — " + extra : ""}`);
  if (!cond) failures++;
};
const status = () => page.textContent('[data-role="status"]');
const waitStatus = (substr) =>
  page.waitForFunction(
    (s) => document.querySelector('[data-role="status"]').textContent.includes(s),
    substr,
    { timeout: 30000 },
  );

await page.goto(base);
await page.fill('[data-role="base"]', "https://zlib.example");
await page.fill('[data-role="email"]', "a@b.c");
await page.fill('[data-role="password"]', "pw");
await page.click('[data-role="signin"]');
await waitStatus("Signed in");
await page.waitForFunction(
  () => document.querySelector('[data-role="quota"]').textContent.includes("7 left"),
  null,
  { timeout: 5000 },
);
check("quota: shown after sign-in", true);
await page.fill('[data-role="query"]', "test");
await page.click('[data-role="search"]');
await page.waitForSelector(".zl-result button");

const webLink = await page.evaluate(() => {
  const a = document.querySelector('[data-role="results"] a');
  return a ? { href: a.href, target: a.target, rel: a.rel } : null;
});
const layoutOrder = await page.evaluate(() => {
  const pos = (sel) => document.querySelector(sel).getBoundingClientRect().top + window.scrollY;
  return {
    results: pos('[data-role="results"]'),
    next: pos('[data-role="next"]'),
    options: pos(".zl-options"),
  };
});
check(
  "layout: results above pagination above save options",
  layoutOrder.results < layoutOrder.next && layoutOrder.next < layoutOrder.options,
  JSON.stringify(layoutOrder),
);
check(
  "web link: book page in new tab",
  !!webLink &&
    webLink.href === "https://zlib.example/book/7/abc" &&
    webLink.target === "_blank" &&
    webLink.rel.includes("noopener"),
  JSON.stringify(webLink),
);
// 1. Defaults: fast path straight to SD, no staging, no upload, no metadata.
await page.click(".zl-result button");
await waitStatus("Saved to /Books/Z-Library/Search Result Title.epub");
let state = await page.evaluate(() => ({
  fetch: window.__fetchToSdCalls,
  uploads: window.__uploads.length,
  sd: [...window.__sd.keys()],
  metadata: window.__metadataCalls,
}));
check(
  "default download dest",
  state.fetch[0].dest === "/Books/Z-Library/Search Result Title.epub",
  state.fetch[0].dest,
);
check("default: no browser upload", state.uploads === 0);
check("default: no metadata.dev call", state.metadata === 0);

// 2. Optimize + rename: staging round-trip, grayscale cover fitted, font gone.
await page.check('[data-role="optimize"]');
await page.check('[data-role="rename"]');
await page.click(".zl-result button");
await waitStatus("Saved to /Books/Z-Library/Original Title - Original Author.epub");
state = await page.evaluate(() => ({
  fetch: window.__fetchToSdCalls,
  sd: [...window.__sd.keys()],
  log: document.querySelector('[data-role="log"]').textContent,
}));
check(
  "optimize: staged in plugin dir",
  /^\/\.crosspoint\/plugins\/zlibrary\/staging-.+\.epub$/.test(state.fetch[1].dest),
  state.fetch[1].dest,
);
check("optimize: staging deleted", !state.sd.some((k) => k.includes("/staging-")));
let up = await page.evaluate(() => window.__inspectUpload(0));
check(
  "optimize: renamed from metadata",
  up.name === "Original Title - Original Author.epub",
  up.name,
);
check(
  "optimize: mimetype first + stored",
  up.firstEntry === "mimetype" && up.firstCompression === 0,
);
check(
  "optimize: cover is jpeg fitted to 480x800",
  !!up.cover && up.cover.width <= 480 && up.cover.height <= 800,
  JSON.stringify(up.cover),
);
check(
  "optimize: cover grayscale",
  up.cover &&
    Math.abs(up.cover.pixel[0] - up.cover.pixel[1]) <= 2 &&
    Math.abs(up.cover.pixel[1] - up.cover.pixel[2]) <= 2,
  JSON.stringify(up.cover?.pixel),
);
check(
  "optimize: embedded font removed",
  !up.paths.some((p) => p.endsWith(".ttf")),
  up.paths.join(","),
);
check("optimize: summary logged", /SUMMARY:/.test(state.log), state.log.trim().split("\n").at(-1));

// 3. Fix metadata + optimize: repaired title/author drive the filename.
await page.check('[data-role="fix-metadata"]');
await page.uncheck('[data-role="rename"]');
await page.click(".zl-result button");
await waitStatus("Saved to /Books/Z-Library/Fixed Title - Fixed Author.epub");
up = await page.evaluate(() => window.__inspectUpload(1));
state = await page.evaluate(() => ({
  metadata: window.__metadataCalls,
  log: document.querySelector('[data-role="log"]').textContent,
}));
check("fix: metadata.dev called once", state.metadata === 1);
check(
  "fix: renamed after repair without rename toggle",
  up.name === "Fixed Title - Fixed Author.epub",
  up.name,
);
check("fix: OPF carries fixed title", up.opfText.includes("Fixed Title"));
check("fix: report logged", state.log.includes("FIX: title: hobbit_final_v2 → Fixed Title"));

// 4. Upload own EPUB with optimize on.
const fixtureB64 = await page.evaluate(async () => {
  const blob = await window.__fixtureEpub("Local Book", "Local Author");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
});
await page.uncheck('[data-role="fix-metadata"]');
await page.setInputFiles('[data-role="upload-file"]', {
  name: "local.epub",
  mimeType: "application/epub+zip",
  buffer: Buffer.from(fixtureB64, "base64"),
});
await page.click('[data-role="upload"]');
await waitStatus("Saved to /Books/Z-Library/local.epub");
up = await page.evaluate(() => window.__inspectUpload(2));
check(
  "upload: optimized (jpeg cover, no font)",
  !!up.cover && !up.paths.some((p) => p.endsWith(".ttf")),
);

// 5. Corrupt EPUB + optimize: original saved instead, status says so.
await page.setInputFiles('[data-role="upload-file"]', {
  name: "broken.epub",
  mimeType: "application/epub+zip",
  buffer: Buffer.from("this is not a zip"),
});
await page.click('[data-role="upload"]');
await waitStatus("Processing failed, so the original was saved instead");
up = await page.evaluate(() => window.__inspectUpload(3));
check(
  "fallback: original uploaded unchanged",
  up.name === "broken.epub" && up.size === 17,
  `${up.name} ${up.size}B`,
);
// 6. Fix a book already on the SD card, in place (fix only, no optimize).
await page.evaluate(async () => {
  window.__sd.set(
    "/Books/hobbit_final_v2.epub",
    await window.__fixtureEpub("hobbit_final_v2", "unknown"),
  );
  window.__sd.set("/Books/Keep.epub", await window.__fixtureEpub("Keep", "Someone"));
});
await page.uncheck('[data-role="optimize"]');
await page.check('[data-role="fix-metadata"]');
await page.fill('[data-role="sd-folder"]', "/Books");
await page.click('[data-role="sd-list"]');
try {
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-role="sd-results"]')
        .textContent.includes("hobbit_final_v2.epub"),
    null,
    { timeout: 5000 },
  );
} catch (e) {
  console.log("DEBUG status:", await status());
  console.log("DEBUG sd-results:", await page.textContent('[data-role="sd-results"]'));
  console.log("DEBUG sd keys:", await page.evaluate(() => [...window.__sd.keys()]));
  throw e;
}
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-role="sd-results"] .zl-result')];
  rows
    .find((r) => r.textContent.includes("hobbit_final_v2"))
    .querySelector("button")
    .click();
});
await waitStatus("Saved to /Books/Fixed Title - Fixed Author.epub");
state = await page.evaluate(() => ({
  sd: [...window.__sd.keys()],
  metadata: window.__metadataCalls,
}));
check(
  "sd fix: renamed in place, old name gone",
  state.sd.includes("/Books/Fixed Title - Fixed Author.epub") &&
    !state.sd.includes("/Books/hobbit_final_v2.epub"),
  state.sd.join(","),
);
check("sd fix: metadata.dev called again", state.metadata === 2);
up = await page.evaluate(() => window.__inspectUpload(4));
check(
  "sd fix: cover not optimized (fix only)",
  !up.cover && up.paths.some((p) => p.endsWith("cover.png")),
);

// 7. Apply with no options on: refused, book untouched.
await page.uncheck('[data-role="fix-metadata"]');
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-role="sd-results"] .zl-result')];
  rows
    .find((r) => r.textContent.includes("Keep.epub"))
    .querySelector("button")
    .click();
});
await waitStatus("Turn on at least one option");
check("sd fix: no-option apply refused", true);
// 8. Firmware without /js/epub-optimizer.js: fix+rename still work,
// optimize falls back to the original instead of failing the save.
await page.route("**/js/epub-optimizer.js", (r) => r.abort());
await page.goto(base);
await page.check('[data-role="fix-metadata"]');
await page.setInputFiles('[data-role="upload-file"]', {
  name: "oldfw.epub",
  mimeType: "application/epub+zip",
  buffer: Buffer.from(fixtureB64, "base64"),
});
await page.click('[data-role="upload"]');
await waitStatus("Saved to /Books/Z-Library/Fixed Title - Fixed Author.epub");
check("no-optimizer firmware: fix+rename still rename", true);
await page.uncheck('[data-role="fix-metadata"]');
await page.check('[data-role="optimize"]');
await page.setInputFiles('[data-role="upload-file"]', {
  name: "oldfw2.epub",
  mimeType: "application/epub+zip",
  buffer: Buffer.from(fixtureB64, "base64"),
});
await page.click('[data-role="upload"]');
await waitStatus("Processing failed, so the original was saved instead");
check("no-optimizer firmware: optimize falls back to original", true);
// 9. Indonesian language filter reaches the search request and persists.
await page.selectOption('[data-role="language"]', "indonesian");
await page.fill('[data-role="query"]', "bumi manusia");
await page.click('[data-role="search"]');
await page.waitForSelector(".zl-result button");
state = await page.evaluate(() => window.__searchBodies.at(-1));
check(
  "language: indonesian sent as languages[]",
  decodeURIComponent(state).includes("languages[]=indonesian"),
  state,
);
await page.reload();
await page.waitForSelector('[data-role="language"]');
check(
  "language: choice persists across reload",
  (await page.evaluate(() => document.querySelector('[data-role="language"]').value)) ===
    "indonesian",
);
await page.unroute("**/js/epub-optimizer.js");
// 10. Batch apply: two books processed, one corrupt, queue continues.
await page.evaluate(async () => {
  window.__sd.set("/Batch/aaa.epub", await window.__fixtureEpub("Alpha", "Author A"));
  window.__sd.set("/Batch/bbb.epub", new Blob(["not a zip"], { type: "application/epub+zip" }));
  window.__sd.set("/Batch/ccc.epub", await window.__fixtureEpub("Gamma", "Author C"));
});
await page.check('[data-role="optimize"]');
await page.uncheck('[data-role="fix-metadata"]');
await page.check('[data-role="rename"]');
await page.fill('[data-role="sd-folder"]', "/Batch");
await page.click('[data-role="sd-list"]');
await page.waitForFunction(() => document.querySelectorAll(".zl-sd-check").length === 3, null, {
  timeout: 5000,
});
// select-all checkbox is the first checkbox in the batch bar
await page.evaluate(() => {
  const bar = document.querySelector('[data-role="sd-results"] .zl-batch-bar');
  bar.querySelector('input[type="checkbox"]').click();
});
await page.evaluate(() => {
  [...document.querySelectorAll('[data-role="sd-results"] button')]
    .find((b) => b.textContent.includes("Apply options to selected"))
    .click();
});
await page.waitForFunction(
  () => document.querySelector('[data-role="status"]').textContent.includes("Batch done"),
  null,
  { timeout: 30000 },
);
state = await page.evaluate(() => ({
  sd: [...window.__sd.keys()],
  log: document.querySelector('[data-role="log"]').textContent,
  status: document.querySelector('[data-role="status"]').textContent,
}));
check(
  "batch: both good books renamed",
  state.sd.includes("/Batch/Alpha - Author A.epub") &&
    state.sd.includes("/Batch/Gamma - Author C.epub"),
  state.sd.join(","),
);
check("batch: corrupt book untouched", state.sd.includes("/Batch/bbb.epub"));
check(
  "batch: summary counts",
  state.status.includes("2 saved") && state.status.includes("1 failed"),
  state.status,
);
check("batch: failure logged", state.log.includes("FAILED, left untouched"));
console.log("BATCH LOG:", state.log);
// 11. Rename collision: existing canonical name must not be overwritten.
await page.evaluate(async () => {
  window.__sd.set("/Collide/Fixed Title - Fixed Author.epub", new Blob(["other edition"]));
  window.__sd.set("/Collide/hobbit2.epub", await window.__fixtureEpub("hobbit2", "unknown"));
});
await page.uncheck('[data-role="optimize"]');
await page.check('[data-role="fix-metadata"]');
await page.uncheck('[data-role="rename"]');
await page.fill('[data-role="sd-folder"]', "/Collide");
await page.click('[data-role="sd-list"]');
await page.waitForFunction(
  () => document.querySelector('[data-role="sd-results"]').textContent.includes("hobbit2.epub"),
  null,
  { timeout: 5000 },
);
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-role="sd-results"] .zl-result')];
  rows
    .find((r) => r.textContent.includes("hobbit2"))
    .querySelector("button")
    .click();
});
await page.waitForFunction(
  () => document.querySelector('[data-role="status"]').textContent.includes("Saved to"),
  null,
  { timeout: 30000 },
);
state = await page.evaluate(async () => ({
  sd: [...window.__sd.keys()],
  existing: await window.__sd.get("/Collide/Fixed Title - Fixed Author.epub").text(),
  log: document.querySelector('[data-role="log"]').textContent,
}));
check(
  "collision: saved with (2) suffix",
  state.sd.includes("/Collide/Fixed Title - Fixed Author (2).epub"),
  state.sd.join(","),
);
check("collision: existing book untouched", state.existing === "other edition");
check("collision: old source name removed", !state.sd.includes("/Collide/hobbit2.epub"));
check("collision: logged", state.log.includes("already exists"));

// 12. Case-only rename must not delete the just-written file.
await page.evaluate(async () => {
  window.__sd.set(
    "/Case/the trial - franz kafka.epub",
    await window.__fixtureEpub("The Trial", "Franz Kafka"),
  );
});
await page.uncheck('[data-role="fix-metadata"]');
await page.check('[data-role="rename"]');
await page.fill('[data-role="sd-folder"]', "/Case");
await page.click('[data-role="sd-list"]');
await page.waitForFunction(
  () => document.querySelector('[data-role="sd-results"]').textContent.includes("the trial"),
  null,
  { timeout: 5000 },
);
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-role="sd-results"] .zl-result')];
  rows
    .find((r) => r.textContent.includes("the trial"))
    .querySelector("button")
    .click();
});
await page.waitForFunction(
  () => document.querySelector('[data-role="status"]').textContent.includes("Saved to"),
  null,
  { timeout: 30000 },
);
state = await page.evaluate(() => ({
  sd: [...window.__sd.keys()],
  deletes: window.__deletes || [],
  log: document.querySelector('[data-role="log"]').textContent,
}));
check(
  "case rename: canonical name written",
  state.sd.includes("/Case/The Trial - Franz Kafka.epub"),
  state.sd.join(","),
);
check(
  "case rename: no delete issued for case-only change",
  !state.deletes.some((d) => d.toLowerCase().includes("the trial")),
  state.deletes.join(","),
);
// 13. No download link + quota exhausted explains itself.
await page.evaluate(() => {
  window.__quota = { downloads_today: 10, downloads_limit: 10 };
  window.__noLink = true;
});
await page.fill('[data-role="query"]', "test");
await page.click('[data-role="search"]');
await page.waitForSelector(".zl-result button");
await page.click(".zl-result button");
await page.waitForFunction(
  () =>
    document
      .querySelector('[data-role="status"]')
      .textContent.includes("Daily download limit reached"),
  null,
  { timeout: 10000 },
);
check("quota: limit error explained", true);
check(
  "quota: line updated to 0 left",
  await page.evaluate(() =>
    document.querySelector('[data-role="quota"]').textContent.includes("0 left"),
  ),
);
// 14. Book over 30 MB: optimize first so metadata.dev accepts it.
await page.evaluate(async () => {
  const base = await window.__fixtureEpub("Big Book", "Big Author");
  const zip = await window.__JSZip.loadAsync(await base.arrayBuffer());
  zip.file("OPS/padding.bin", new Uint8Array(31 * 1024 * 1024), { compression: "STORE" });
  const blob = await zip.generateAsync({
    type: "blob",
    mimeType: "application/epub+zip",
    compression: "STORE",
  });
  window.__sd.set("/Big/big.epub", blob);
  window.__bigSize = blob.size;
});
await page.uncheck('[data-role="optimize"]');
await page.check('[data-role="fix-metadata"]');
await page.uncheck('[data-role="rename"]');
await page.fill('[data-role="sd-folder"]', "/Big");
await page.click('[data-role="sd-list"]');
await page.waitForFunction(
  () => document.querySelector('[data-role="sd-results"]').textContent.includes("big.epub"),
  null,
  { timeout: 10000 },
);
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-role="sd-results"] .zl-result')];
  rows
    .find((r) => r.textContent.includes("big.epub"))
    .querySelector("button")
    .click();
});
await page.waitForFunction(
  () => document.querySelector('[data-role="status"]').textContent.includes("Saved to"),
  null,
  { timeout: 60000 },
);
state = await page.evaluate(() => ({
  sd: [...window.__sd.keys()],
  bigSize: window.__bigSize,
  metadataSizes: window.__metadataSizes,
  log: document.querySelector('[data-role="log"]').textContent,
}));
check(
  "big book: fixture really over 30 MB",
  state.bigSize >= 30 * 1024 * 1024,
  String(state.bigSize),
);
check(
  "big book: metadata.dev got optimized size under limit",
  state.metadataSizes.at(-1) < 30 * 1024 * 1024,
  String(state.metadataSizes.at(-1)),
);
check(
  "big book: repaired and renamed",
  state.sd.includes("/Big/Fixed Title - Fixed Author.epub"),
  state.sd.join(","),
);
check("big book: pre-optimize logged", state.log.includes("optimizing first"));

console.log("final status:", await status());

// 9. Multi-upload: several local EPUBs at once, one queue, all saved.
await page.uncheck('[data-role="fix-metadata"]');
await page.setInputFiles('[data-role="upload-file"]', [
  {
    name: "multi-a.epub",
    mimeType: "application/epub+zip",
    buffer: Buffer.from(fixtureB64, "base64"),
  },
  {
    name: "multi-b.epub",
    mimeType: "application/epub+zip",
    buffer: Buffer.from(fixtureB64, "base64"),
  },
  {
    name: "multi-c.epub",
    mimeType: "application/epub+zip",
    buffer: Buffer.from(fixtureB64, "base64"),
  },
]);
await page.click('[data-role="upload"]');
await waitStatus("Upload done: 3 saved");
state = await page.evaluate(() => ({ sd: [...window.__sd.keys()] }));
check(
  "multi-upload: all three saved",
  ["multi-a.epub", "multi-b.epub", "multi-c.epub"].every((n) =>
    state.sd.includes("/Books/Z-Library/" + n),
  ),
  state.sd.join(","),
);

// 15. CJK author romanized in OPF and filename (太宰治 -> Osamu Dazai).
await page.evaluate(async () => {
  window.__sd.set("/Cjk/dazai.epub", await window.__fixtureEpub("No Longer Human", "太宰治"));
});
await page.check('[data-role="optimize"]');
await page.uncheck('[data-role="fix-metadata"]');
await page.check('[data-role="rename"]');
await page.fill('[data-role="sd-folder"]', "/Cjk");
await page.click('[data-role="sd-list"]');
await page.waitForFunction(
  () => document.querySelector('[data-role="sd-results"]').textContent.includes("dazai.epub"),
  null,
  { timeout: 10000 },
);
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-role="sd-results"] .zl-result')];
  rows
    .find((r) => r.textContent.includes("dazai.epub"))
    .querySelector("button")
    .click();
});
await page.waitForFunction(
  () => document.querySelector('[data-role="log"]').textContent.includes("romanized"),
  null,
  { timeout: 30000 },
);
await page.waitForFunction(
  () => [...window.__sd.keys()].some((k) => k.includes("Osamu Dazai")),
  null,
  { timeout: 30000 },
);
state = await page.evaluate(async () => {
  const blob =
    window.__sd.get("/Cjk/No Longer Human - Osamu Dazai.epub") ||
    window.__sd.get("/Cjk/dazai.epub");
  let opf = "";
  if (blob) {
    const zip = await window.__JSZip.loadAsync(await blob.arrayBuffer());
    opf = await zip.file("OPS/content.opf").async("string");
  }
  return {
    sd: [...window.__sd.keys()],
    opf,
    log: document.querySelector('[data-role="log"]').textContent,
  };
});
check(
  "romanize: renamed with latin author",
  state.sd.includes("/Cjk/No Longer Human - Osamu Dazai.epub"),
  state.sd.join(","),
);
check(
  "romanize: OPF creator latin, original in file-as",
  state.opf.includes(">Osamu Dazai<") && state.opf.includes("太宰治"),
  state.opf.slice(0, 300),
);
check("romanize: logged", state.log.includes("romanized"));

await browser.close();
server.stop();
console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASS");
process.exit(failures ? 1 : 0);
