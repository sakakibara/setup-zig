import { execFileSync } from "node:child_process";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { EOL } from "node:os";
import path from "node:path";
import { verify } from "./minisign.mjs";

const ZIG_PUBLIC_KEY = "RWSGOq2NVecA2UPNdBUZykf1CCb147pkmdtYxgb3Ti+JO/wCYvhbAb/U";

const PLATFORMS = {
  "linux-x64": "x86_64-linux",
  "linux-arm64": "aarch64-linux",
  "darwin-arm64": "aarch64-macos",
  "win32-x64": "x86_64-windows",
};

function fail(message) {
  const escaped = message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  console.log(`::error::${escaped}`);
  process.exit(1);
}

async function download(url) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      last = `HTTP ${res.status}`;
      if (res.status === 404) break;
    } catch (err) {
      last = err.message;
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 5_000));
  }
  fail(`could not download ${url}: ${last}`);
}

const version = (process.env.INPUT_VERSION || "").trim();
const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
if (!parts) fail(`version must be a Zig release such as 0.16.0, got "${version}"`);
const [major, minor, patch] = parts.slice(1).map(Number);
if (major === 0 && (minor < 14 || (minor === 14 && patch < 1))) {
  fail(`Zig ${version} is not supported; the oldest supported release is 0.14.1`);
}

const platform = PLATFORMS[`${process.platform}-${process.arch}`];
if (!platform) fail(`unsupported runner: ${process.platform}-${process.arch}`);
const windows = process.platform === "win32";

const name = `zig-${platform}-${version}`;
const file = name + (windows ? ".zip" : ".tar.xz");
const url = `https://ziglang.org/download/${version}/${file}`;

const [archive, signature] = await Promise.all([download(url), download(`${url}.minisig`)]);
try {
  verify(archive, signature.toString("utf8"), ZIG_PUBLIC_KEY, file);
} catch (err) {
  fail(`${file}: ${err.message}`);
}
console.log(`${file}: signature verified`);

const root = path.join(process.env.RUNNER_TEMP, "setup-zig");
const bin = path.join(root, name);
await rm(bin, { recursive: true, force: true });
await mkdir(root, { recursive: true });
const archivePath = path.join(root, file);
await writeFile(archivePath, archive);
const tar = windows ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
execFileSync(tar, ["-xf", archivePath, "-C", root], { stdio: "inherit" });
await rm(archivePath);

const reported = execFileSync(path.join(bin, windows ? "zig.exe" : "zig"), ["version"])
  .toString()
  .trim();
if (reported !== version) fail(`the installed zig reports ${reported}, expected ${version}`);
await appendFile(process.env.GITHUB_PATH, bin + EOL);
console.log(`installed Zig ${version} at ${bin}`);
