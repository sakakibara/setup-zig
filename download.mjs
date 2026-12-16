// Fetching a Zig release from the community mirrors, then ziglang.org, as
// https://ziglang.org/download/community-mirrors/ asks of automated tools.

export const MIRROR_LIST = "https://ziglang.org/download/community-mirrors.txt";
export const ARCHIVE_LIMIT = 512 * 1024 * 1024;
export const SIGNATURE_LIMIT = 64 * 1024;
export const MIRROR_BUDGET = 300_000;
const LIST_LIMIT = 64 * 1024;
const MIRROR_ATTEMPT = 150_000;
const OFFICIAL_ATTEMPT = 330_000;
const MAX_REDIRECTS = 5;

export function parseMirrors(text) {
  const seen = new Set();
  const mirrors = [];
  for (const line of text.split("\n")) {
    const entry = line.trim();
    if (!/^https:\/\/[^\s?#]+$/.test(entry)) continue;
    let url;
    try {
      url = new URL(entry);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.username || url.password) continue;
    const base = url.href.replace(/\/+$/, "");
    if (seen.has(base)) continue;
    seen.add(base);
    mirrors.push(base);
  }
  return mirrors;
}

export function shuffle(items, randomInt) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function mirrorUrl(base, file, source) {
  const url = new URL(`${base}/${file}`);
  if (source) url.searchParams.set("source", source);
  return url.href;
}

function reason(err) {
  const cause = err.cause?.code ?? err.cause?.message;
  return cause ? `${err.message} (${cause})` : err.message;
}

// A failure that asking the same source again would not fix.
class Final extends Error {}

async function get(fetchImpl, url, limit, signal) {
  let res;
  for (let hop = 0; ; hop++) {
    res = await fetchImpl(url, { signal, redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(res.status)) break;
    await res.body?.cancel();
    const location = res.headers.get("location");
    if (!location) throw new Error(`HTTP ${res.status} without a location`);
    const next = new URL(location, url);
    if (next.protocol !== "https:") throw new Final(`redirect to ${next.protocol} refused`);
    if (hop + 1 >= MAX_REDIRECTS) throw new Final(`more than ${MAX_REDIRECTS} redirects`);
    url = next.href;
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw res.status === 404 ? new Final("HTTP 404") : new Error(`HTTP ${res.status}`);
  }
  const declared = Number(res.headers.get("content-length"));
  if (declared > limit) {
    await res.body?.cancel();
    throw new Final(`${declared} bytes is over the ${limit}-byte limit`);
  }
  const chunks = [];
  let size = 0;
  if (res.body) {
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > limit) throw new Final(`over the ${limit}-byte limit`);
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks);
}

// Returns the archive whose signature `check(archive, signatureText)`
// accepted (it throws otherwise).  Mirrors are tried once each in a random
// order, and only while MIRROR_BUDGET ms have not passed; each mirror
// attempt ends at that budget.  ziglang.org follows, up to three times for
// a failure that may pass.  Throws, listing every attempt, when no source
// serves a verified archive.
export async function fetchVerified({
  version,
  file,
  source,
  check,
  fetchImpl,
  randomInt,
  sleep,
  log,
  now = Date.now,
  timeout = (ms) => AbortSignal.timeout(ms),
}) {
  const failures = [];

  let mirrors = [];
  for (let n = 1; n <= 3; n++) {
    try {
      const list = await get(fetchImpl, MIRROR_LIST, LIST_LIMIT, timeout(30_000));
      mirrors = shuffle(parseMirrors(list.toString("utf8")), randomInt);
      break;
    } catch (err) {
      if (n === 3 || err instanceof Final) {
        failures.push(`mirror list: ${reason(err)}`);
        log(`could not read the mirror list (${reason(err)}); using ziglang.org`);
        break;
      }
      await sleep(n * 2_000);
    }
  }

  async function attempt(archiveUrl, signatureUrl, signal) {
    const signature = await get(fetchImpl, signatureUrl, SIGNATURE_LIMIT, signal);
    const archive = await get(fetchImpl, archiveUrl, ARCHIVE_LIMIT, signal);
    try {
      check(archive, signature.toString("utf8"));
    } catch (err) {
      throw new Final(err.message);
    }
    return archive;
  }

  const deadline = now() + MIRROR_BUDGET;
  for (const base of mirrors) {
    const left = deadline - now();
    if (left <= 0) {
      failures.push("mirrors: time budget spent");
      log("mirrors took too long; using ziglang.org");
      break;
    }
    try {
      const archive = await attempt(
        mirrorUrl(base, file, source),
        mirrorUrl(base, `${file}.minisig`, source),
        timeout(Math.min(MIRROR_ATTEMPT, left)),
      );
      return { archive, from: base };
    } catch (err) {
      failures.push(`${base}: ${reason(err)}`);
      log(`${base}: ${reason(err)}; trying the next source`);
    }
  }

  const official = `https://ziglang.org/download/${version}/${file}`;
  for (let n = 1; n <= 3; n++) {
    try {
      const archive = await attempt(official, `${official}.minisig`, timeout(OFFICIAL_ATTEMPT));
      return { archive, from: "https://ziglang.org" };
    } catch (err) {
      failures.push(`ziglang.org: ${reason(err)}`);
      if (err instanceof Final) break;
      if (n < 3) await sleep(n * 5_000);
    }
  }
  throw new Error(`no source served a verified ${file}:\n${failures.join("\n")}`);
}
