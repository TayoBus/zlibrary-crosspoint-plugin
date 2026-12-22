// Build the SD package zip. Fails if manifest and package versions drift.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const manifest = JSON.parse(readFileSync("zlibrary.crosspoint-plugin/manifest.json", "utf8"));
if (pkg.version !== manifest.version) {
  console.error(
    `Version mismatch: package.json ${pkg.version} vs manifest.json ${manifest.version}`,
  );
  process.exit(1);
}
execFileSync("bun", ["run", "build"], { stdio: "inherit" });
mkdirSync("dist", { recursive: true });
const zip = `dist/zlibrary-crosspoint-plugin-${pkg.version}.zip`;
execFileSync("zip", ["-r", "-FS", zip, "zlibrary.crosspoint-plugin"], {
  stdio: "inherit",
});
console.log(`Packaged ${zip}`);
