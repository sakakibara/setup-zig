# setup-zig

A GitHub Action that installs a Zig release from ziglang.org and adds it to
`PATH`. The job fails unless the download's minisign signature verifies
against the Zig public key built into the action.

## Usage

```yaml
- uses: <this repository>@<commit sha>
  with:
    version: 0.16.0
```

`version` is required and names a release such as `0.16.0`. Nightly builds
are not supported.

## What it checks

The action downloads `zig-<arch>-<os>-<version>` (`.tar.xz`, or `.zip` on
Windows) and its `.minisig` from `https://ziglang.org/download/<version>/`,
then, before extracting anything:

- verifies the archive's signature with the key
  `RWSGOq2NVecA2UPNdBUZykf1CCb147pkmdtYxgb3Ti+JO/wCYvhbAb/U`, published at
  https://ziglang.org/download/;
- verifies the signature on the trusted comment;
- checks that the trusted comment names the file that was asked for, so a
  validly signed archive of another release or platform is refused.

After extracting, it checks that `zig version` prints the requested version.

The action uses Node.js's built-in crypto and has no dependencies.

## Compatibility

- **Zig:** releases from 0.14.1, the first to use the
  `zig-<arch>-<os>-<version>` archive names. CI installs 0.14.1 and 0.17.1.
- **Runners:** Linux x86_64 and aarch64, macOS aarch64, and Windows x86_64,
  each tested in CI. Other runners are refused.
- **Runtime:** the runner's Node.js 24.
