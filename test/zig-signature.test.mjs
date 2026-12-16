import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { verify } from "../minisign.mjs";
import { ZIG_PUBLIC_KEY } from "../zig-key.mjs";

const file = "zig-x86_64-linux-0.16.0.tar.xz";
const signature = readFileSync(new URL(`fixtures/${file}.minisig`, import.meta.url), "utf8");

test("a real Zig signature is read and checked against the archive's bytes", () => {
  assert.throws(
    () => verify(Buffer.from("not the archive"), signature, ZIG_PUBLIC_KEY, file),
    /does not match the file/,
  );
});

test("a real Zig signature is refused under another key", () => {
  const other = Buffer.from(ZIG_PUBLIC_KEY, "base64");
  other[2] ^= 1;
  assert.throws(
    () => verify(Buffer.from("x"), signature, other.toString("base64"), file),
    /different key/,
  );
});
