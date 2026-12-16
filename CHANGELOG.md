# Changelog

All notable changes to this project are documented here. Format based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); this project
follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-17

### Added

- Installs a Zig release, 0.14.1 or newer, on Linux x86_64 and aarch64,
  macOS aarch64 and Windows x86_64 runners, and adds it to `PATH`. The
  `version` input names the release.
- Downloads from the Zig community mirrors in a random order, for at most
  five minutes, then, if none served a verified archive, from ziglang.org.
- Uses a download only after its minisign signature verifies against the
  Zig public key and the signed trusted comment names the requested file,
  and checks that `zig version` prints the requested version.

[Unreleased]: https://github.com/sakakibara/setup-zig/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/sakakibara/setup-zig/releases/tag/v1.0.0
