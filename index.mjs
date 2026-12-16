import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { EOL } from "node:os";
import path from "node:path";
import { fetchVerified } from "./download.mjs";
import { verify } from "./minisign.mjs";
import { ZIG_PUBLIC_KEY } from "./zig-key.mjs";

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
const action = process.env.GITHUB_ACTION_REPOSITORY;
const source = action ? `github-${action.replace("/", "-")}` : "setup-zig";

let archive;
try {
  const got = await fetchVerified({
    version,
    file,
    source,
    check: (data, signature) => verify(data, signature, ZIG_PUBLIC_KEY, file),
    fetchImpl: fetch,
    randomInt,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: (line) => console.log(line),
  });
  archive = got.archive;
  console.log(`${file}: signature verified, downloaded from ${got.from}`);
} catch (err) {
  fail(err.message);
}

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
