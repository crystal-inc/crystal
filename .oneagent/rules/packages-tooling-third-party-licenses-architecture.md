---
name: "@repo/third-party-licenses architecture"
description: "Architecture and API docs for @repo/third-party-licenses"
globs: "packages/tooling/third-party-licenses/**"
applyTo: "packages/tooling/third-party-licenses/**"
paths:
  - "packages/tooling/third-party-licenses/**"
---

# @repo/third-party-licenses

Generates the third-party notices file a Crystal application ships: every piece of
third-party software it distributes, with its version, license, source link and
license text, as those licenses require. It runs at build time only; nothing in
the product imports it.

## What an application names

Each application owns one small script that calls `writeThirdPartyLicenses` with
what it distributes, and where the file goes:

| Application   | Script                                | Output                                                      |
| ------------- | ------------------------------------- | ----------------------------------------------------------- |
| `apps/native` | `scripts/build/thirdPartyLicenses.ts` | `Contents/Resources/THIRD_PARTY_LICENSES` in the app bundle |
| `apps/web`    | `scripts/thirdPartyLicenses.ts`       | `/THIRD_PARTY_LICENSES.txt` in the production build         |

- **Rust crates**: `cargo metadata` of the application's manifest for its targets,
  normal dependencies only, this repository's own crates excluded.
- **npm packages**: `pnpm licenses list --prod` for the application's filters;
  pnpm itself leaves out workspace packages.
- **Bundled software**: what no package manager reports, one committed file per
  item, starting with a header (`Name:`, `Version:`, `License:`, `Source:`), a
  blank line, then the upstream license text.
  - `notices/bundled/` is shared by every application: the C/C++ libraries in
    the prebuilt Skia binaries (FreeType only in the WebAssembly build, which
    the desktop app also loads for text measurement), the Emscripten runtime and
    musl linked into that build, and the fonts the product bundles.
  - An application's own items live in its own notice directory, such as the
    Node runtime in `apps/native/third-party-notices/`.

A package without a license file gets the standard text of its declared SPDX
license from `notices/licenses/`; the generator names every package it still has
no text for. Packages with identical license texts share one copy.

## Keeping it current

Update `notices/bundled/` when the `skia-bindings` version or its enabled
features change, when the Emscripten toolchain changes what it links, and when
the product adds or replaces a bundled font.

```bash
pnpm --filter @repo/third-party-licenses test
pnpm --filter @repo/third-party-licenses check-types
pnpm --filter @repo/third-party-licenses lint
```
