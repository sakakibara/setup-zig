# setup-zig

A GitHub Action that installs a Zig release and adds it to `PATH`. It
downloads from the Zig community mirrors, falling back to ziglang.org, and
the job fails unless the download's minisign signature verifies against the
Zig public key built into the action.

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
Windows) and its `.minisig` as https://ziglang.org/download/community-mirrors/
asks of automated tools. It reads the mirror list from ziglang.org and tries
the mirrors in a random order, each once, for at most five minutes in all.
Then, or when the list cannot be read, it uses
`https://ziglang.org/download/<version>/`, up to three times when a failure
may pass on a retry. Requests to a mirror carry a `source` query parameter:
`github-<owner>-<repository>` of the action as the workflow names it, or
`setup-zig` when the workflow runs it from a local path. Redirects are
followed only to `https` URLs.

A download is used only if, before anything is extracted:

- the archive's signature verifies with the key
  `RWSGOq2NVecA2UPNdBUZykf1CCb147pkmdtYxgb3Ti+JO/wCYvhbAb/U`, published at
  https://ziglang.org/download/;
- the signature on the trusted comment verifies;
- the trusted comment names the file that was asked for, so a validly signed
  archive of another release or platform is refused.

A download that fails any check is discarded and the next mirror, or
ziglang.org, is tried; a ziglang.org download that fails a check ends the
step. Each archive is capped at 512 MiB and each signature at 64 KiB.

After extracting, it checks that `zig version` prints the requested version.

The action uses Node.js's built-in crypto and has no dependencies.

## Compatibility

- **Zig:** releases from 0.14.1, the first to use the
  `zig-<arch>-<os>-<version>` archive names. CI installs 0.14.1 and 0.17.1.
- **Runners:** Linux x86_64 and aarch64, macOS aarch64, and Windows x86_64,
  each tested in CI. Other runners are refused.
- **Runtime:** the runner's Node.js 24.
