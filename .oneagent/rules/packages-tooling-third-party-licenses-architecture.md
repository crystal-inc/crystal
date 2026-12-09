---
name: "@repo/third-party-licenses architecture"
description: "Architecture and API docs for @repo/third-party-licenses"
globs: "packages/tooling/third-party-licenses/**"
applyTo: "packages/tooling/third-party-licenses/**"
paths:
  - "packages/tooling/third-party-licenses/**"
---

# @repo/third-party-licenses

Generates the third-party notices file each Crystal application ships; the application names what it distributes in its own `thirdPartyLicenses.ts` script.

Rust crates and npm packages are read from Cargo and pnpm, while software no package manager reports is committed by hand: `notices/bundled/` for every application, and an application's own directory for the rest.

Update `notices/bundled/` when the `skia-bindings` version or features, the Emscripten toolchain, or a bundled font changes.
