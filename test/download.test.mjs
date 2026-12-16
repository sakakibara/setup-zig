import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ARCHIVE_LIMIT,
  MIRROR_BUDGET,
  MIRROR_LIST,
  fetchVerified,
  mirrorUrl,
  parseMirrors,
  shuffle,
} from "../download.mjs";

const file = "zig-x86_64-linux-0.16.0.tar.xz";
const official = `https://ziglang.org/download/0.16.0/${file}`;
const source = "github-owner-setup-zig";
const good = "GOOD";

// A route is a body string, an HTTP status number, an Error to throw, or
// { redirect: url }, { body, length } (a declared length), or
// { stream: n } (n bytes with no declared length).
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, "manual");
    const r = routes[url];
    if (r === undefined) return new Response(null, { status: 404 });
    if (r instanceof Error) throw r;
    if (typeof r === "number") return new Response(null, { status: r });
    if (typeof r === "string") return new Response(r);
    if (r.redirect) return new Response(null, { status: 302, headers: { location: r.redirect } });
    if (r.stream) return new Response(Buffer.alloc(r.stream));
    return new Response(r.body, { headers: { "content-length": String(r.length) } });
  };
  return { impl, calls };
}

function run(routes, extra = {}) {
  const f = fakeFetch(routes);
  const logs = [];
  const sleeps = [];
  const checked = [];
  const promise = fetchVerified({
    version: "0.16.0",
    file,
    source,
    check: (archive, signature) => {
      checked.push(archive.toString());
      if (archive.toString() !== good || signature !== `sig:${good}`) throw new Error("bad signature");
    },
    fetchImpl: f.impl,
    randomInt: (n) => n - 1,
    sleep: async (ms) => sleeps.push(ms),
    log: (l) => logs.push(l),
    timeout: () => undefined,
    ...extra,
  });
  return { promise, calls: f.calls, logs, sleeps, checked };
}

function mirror(base, archive, signature) {
  return {
    [mirrorUrl(base, file, source)]: archive,
    [mirrorUrl(base, `${file}.minisig`, source)]: signature,
  };
}

const officialGood = { [official]: good, [`${official}.minisig`]: `sig:${good}` };

test("parseMirrors keeps plain https base URLs once, without a trailing slash", () => {
  const text = [
    "https://a.example/zig",
    "https://a.example/zig/",
    "http://plain.example",
    "https://q.example/?x=1",
    "https://e.example/?",
    "https://h.example/#",
    "https://user:pw@b.example",
    "javascript:alert(1)",
    "not a url",
    " https://c.example \r",
    "",
  ].join("\n");
  assert.deepEqual(parseMirrors(text), ["https://a.example/zig", "https://c.example"]);
});

test("shuffle is a permutation driven by randomInt", () => {
  const items = ["a", "b", "c", "d"];
  assert.deepEqual(shuffle(items, (n) => n - 1), items);
  const moved = shuffle(items, () => 0);
  assert.deepEqual([...moved].sort(), items);
  assert.notDeepEqual(moved, items);
});

test("mirrorUrl adds the source parameter", () => {
  assert.equal(mirrorUrl("https://m.example/zig", file, "github-o-r"), `https://m.example/zig/${file}?source=github-o-r`);
});

test("a verified mirror download is used and ziglang.org is not asked", async () => {
  const r = run({ [MIRROR_LIST]: "https://m1.example\n", ...mirror("https://m1.example", good, `sig:${good}`) });
  assert.equal((await r.promise).from, "https://m1.example");
  assert.ok(!r.calls.some((u) => u.startsWith("https://ziglang.org/download/0.16.0")));
});

test("a mirror serving a bad signature is skipped", async () => {
  const r = run({
    [MIRROR_LIST]: "https://bad.example\nhttps://m2.example\n",
    ...mirror("https://bad.example", "EVIL", `sig:${good}`),
    ...mirror("https://m2.example", good, `sig:${good}`),
  });
  const got = await r.promise;
  assert.equal(got.from, "https://m2.example");
  assert.equal(got.archive.toString(), good);
  assert.deepEqual(r.checked, ["EVIL", good]);
  assert.ok(r.logs.some((l) => l.includes("bad.example") && l.includes("bad signature")));
});

test("each failing mirror is tried once, then ziglang.org", async () => {
  const r = run({
    [MIRROR_LIST]: "https://down.example\nhttps://slow.example\n",
    ...mirror("https://down.example", 503, 503),
    ...mirror("https://slow.example", new Error("timed out"), new Error("timed out")),
    ...officialGood,
  });
  assert.equal((await r.promise).from, "https://ziglang.org");
  for (const base of ["https://down.example", "https://slow.example"]) {
    assert.equal(r.calls.filter((u) => u.startsWith(base)).length, 1, base);
  }
});

test("the mirror list is retried, then ziglang.org is used", async () => {
  const r = run({ [MIRROR_LIST]: 500, ...officialGood });
  assert.equal((await r.promise).from, "https://ziglang.org");
  assert.equal(r.calls.filter((u) => u === MIRROR_LIST).length, 3);
  assert.deepEqual(r.sleeps, [2000, 4000]);
});

test("ziglang.org is retried only for a failure that may pass", async () => {
  const transient = run({ [MIRROR_LIST]: "", [`${official}.minisig`]: 502 });
  await assert.rejects(transient.promise, /no source served a verified/);
  assert.equal(transient.calls.filter((u) => u === `${official}.minisig`).length, 3);
  assert.deepEqual(transient.sleeps, [5000, 10000]);

  const missing = run({ [MIRROR_LIST]: "" });
  await assert.rejects(missing.promise, /ziglang.org: HTTP 404/);
  assert.equal(missing.calls.filter((u) => u === `${official}.minisig`).length, 1);

  const bad = run({ [MIRROR_LIST]: "", [official]: "EVIL", [`${official}.minisig`]: `sig:${good}` });
  await assert.rejects(bad.promise, /ziglang.org: bad signature/);
  assert.equal(bad.calls.filter((u) => u === official).length, 1);
});

test("a response declared over the limit is refused unread and not retried", async () => {
  const r = run({
    [MIRROR_LIST]: "",
    [`${official}.minisig`]: `sig:${good}`,
    [official]: { body: "x", length: ARCHIVE_LIMIT + 1 },
  });
  await assert.rejects(r.promise, /over the \d+-byte limit/);
  assert.deepEqual(r.checked, []);
  assert.equal(r.calls.filter((u) => u === official).length, 1);
});

test("a body over the limit without a declared length is cut off", async () => {
  const r = run({ [MIRROR_LIST]: "", [`${official}.minisig`]: { stream: 64 * 1024 + 1 } });
  await assert.rejects(r.promise, /ziglang.org: over the 65536-byte limit/);
  assert.deepEqual(r.checked, []);
});

test("https redirects are followed and others refused", async () => {
  const base = "https://m.example";
  const r = run({
    [MIRROR_LIST]: `${base}\nhttps://n.example\n`,
    [mirrorUrl(base, `${file}.minisig`, source)]: { redirect: "http://m.example/x.minisig" },
    [mirrorUrl(base, file, source)]: good,
    [mirrorUrl("https://n.example", `${file}.minisig`, source)]: { redirect: "/real/sig" },
    "https://n.example/real/sig": `sig:${good}`,
    [mirrorUrl("https://n.example", file, source)]: good,
  });
  const got = await r.promise;
  assert.equal(got.from, "https://n.example");
  assert.ok(!r.calls.some((u) => u.startsWith("http://")));
  assert.ok(r.logs.some((l) => l.includes("redirect to http: refused")));
});

test("network errors name their cause", async () => {
  const err = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  const r = run({ [MIRROR_LIST]: "https://m.example\n", ...mirror("https://m.example", err, err), ...officialGood });
  await r.promise;
  assert.ok(r.logs.some((l) => l.includes("fetch failed (ECONNREFUSED)")));
});

test("mirrors stop when the time budget is spent", async () => {
  let t = 0;
  const r = run(
    {
      [MIRROR_LIST]: "https://m1.example\nhttps://m2.example\n",
      ...mirror("https://m1.example", 503, 503),
      ...mirror("https://m2.example", good, `sig:${good}`),
      ...officialGood,
    },
    {
      now: () => {
        t += MIRROR_BUDGET / 2 + 1;
        return t;
      },
    },
  );
  assert.equal((await r.promise).from, "https://ziglang.org");
  assert.ok(!r.calls.some((u) => u.startsWith("https://m2.example")));
});

test("a mirror attempt gets no more than the budget left", async () => {
  const asked = [];
  let t = 0;
  const r = run(
    { [MIRROR_LIST]: "https://m1.example\n", ...mirror("https://m1.example", good, `sig:${good}`) },
    {
      now: () => {
        const v = t;
        t = MIRROR_BUDGET - 1_000;
        return v;
      },
      timeout: (ms) => {
        asked.push(ms);
        return undefined;
      },
    },
  );
  await r.promise;
  assert.deepEqual(asked, [30_000, 1_000]);
});
