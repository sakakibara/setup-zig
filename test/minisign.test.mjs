import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { test } from "node:test";
import { verify } from "../minisign.mjs";

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const id = randomBytes(8);
  const text = Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64");
  return { privateKey, id, text };
}

function signFile(data, key, trusted, alg = "ED") {
  const message = alg === "ED" ? createHash("blake2b512").update(data).digest() : data;
  const sig = sign(null, message, key.privateKey);
  const line = Buffer.concat([Buffer.from(alg), key.id, sig]).toString("base64");
  const global = sign(null, Buffer.concat([sig, Buffer.from(trusted)]), key.privateKey);
  return [
    "untrusted comment: signature from minisign secret key",
    line,
    `trusted comment: ${trusted}`,
    global.toString("base64"),
    "",
  ].join("\n");
}

const data = Buffer.from("zig archive bytes");
const file = "zig-x86_64-linux-0.16.0.tar.xz";
const trusted = `timestamp:1776173777\tfile:${file}\thashed`;

test("accepts a valid signature", () => {
  const key = keypair();
  verify(data, signFile(data, key, trusted), key.text, file);
});

test("accepts CRLF line endings", () => {
  const key = keypair();
  verify(data, signFile(data, key, trusted).replaceAll("\n", "\r\n"), key.text, file);
});

test("rejects a changed file", () => {
  const key = keypair();
  assert.throws(
    () => verify(Buffer.from("zig archive bytez"), signFile(data, key, trusted), key.text, file),
    /does not match the file/,
  );
});

test("rejects a signature from another key", () => {
  const key = keypair();
  const other = keypair();
  assert.throws(() => verify(data, signFile(data, other, trusted), key.text, file), /different key/);
});

test("rejects another key that reuses the key id", () => {
  const key = keypair();
  const other = { ...keypair(), id: key.id };
  assert.throws(
    () => verify(data, signFile(data, other, trusted), key.text, file),
    /does not match the file/,
  );
});

test("rejects a changed trusted comment", () => {
  const key = keypair();
  const sig = signFile(data, key, trusted).replace(file, "zig-x86_64-linux-0.15.1.tar.xz");
  assert.throws(() => verify(data, sig, key.text, file), /trusted comment signature/);
});

test("rejects a signature for another file name", () => {
  const key = keypair();
  const other = "zig-x86_64-linux-0.15.1.tar.xz";
  const sig = signFile(data, key, `timestamp:1\tfile:${other}\thashed`);
  assert.throws(() => verify(data, sig, key.text, file), /another file/);
});

test("rejects a legacy unhashed signature", () => {
  const key = keypair();
  assert.throws(() => verify(data, signFile(data, key, trusted, "Ed"), key.text, file), /prehashed/);
});

test("rejects a malformed signature file", () => {
  const key = keypair();
  assert.throws(() => verify(data, "not a signature", key.text, file), /malformed signature file/);
  const lines = signFile(data, key, trusted).split("\n");
  lines[1] = lines[1].slice(4);
  assert.throws(() => verify(data, lines.join("\n"), key.text, file), /malformed signature/);
});

test("rejects a malformed public key", () => {
  const key = keypair();
  assert.throws(() => verify(data, signFile(data, key, trusted), "RWQ=", file), /malformed public key/);
});
