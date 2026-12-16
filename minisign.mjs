import { createHash, createPublicKey, verify as ed25519Verify } from "node:crypto";

function decode(text, length, what) {
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== length || bytes.toString("base64") !== text) {
    throw new Error(`malformed ${what}`);
  }
  return bytes;
}

function publicKey(raw) {
  return createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") },
    format: "jwk",
  });
}

export function verify(data, signatureText, publicKeyText, fileName) {
  const pk = decode(publicKeyText, 42, "public key");
  if (pk.subarray(0, 2).toString("latin1") !== "Ed") {
    throw new Error("the public key is not a minisign Ed25519 key");
  }
  const lines = signatureText.split("\n").map((line) => line.replace(/\r$/, ""));
  if (
    lines.length < 4 ||
    !lines[0].startsWith("untrusted comment: ") ||
    !lines[2].startsWith("trusted comment: ")
  ) {
    throw new Error("malformed signature file");
  }
  const sig = decode(lines[1], 74, "signature");
  if (sig.subarray(0, 2).toString("latin1") !== "ED") {
    throw new Error("the signature is not a prehashed (ED) minisign signature");
  }
  if (!sig.subarray(2, 10).equals(pk.subarray(2, 10))) {
    throw new Error("the signature was made with a different key");
  }
  const key = publicKey(pk.subarray(10));
  const digest = createHash("blake2b512").update(data).digest();
  if (!ed25519Verify(null, digest, key, sig.subarray(10))) {
    throw new Error("the signature does not match the file");
  }
  const trusted = lines[2].slice("trusted comment: ".length);
  const globalSig = decode(lines[3], 64, "trusted comment signature");
  const signed = Buffer.concat([sig.subarray(10), Buffer.from(trusted, "utf8")]);
  if (!ed25519Verify(null, signed, key, globalSig)) {
    throw new Error("the trusted comment signature does not match");
  }
  if (!trusted.split("\t").includes(`file:${fileName}`)) {
    throw new Error(`the signature is for another file (${trusted})`);
  }
}
