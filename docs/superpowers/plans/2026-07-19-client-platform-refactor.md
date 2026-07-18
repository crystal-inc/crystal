# Client Platform Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `apps/web` and `apps/native` into independent client composition roots over one shared product, with deterministic platform suffixes and no Tauri dependencies in the web or shared-product graphs.

**Architecture:** Move the complete shared product into `packages/client/product` and reusable UI into `packages/client/ui-kit`; keep platform integrations in endpoint apps. A typed `ClientHost` is installed before React renders and supplies navigation, file persistence, renderer selection, and viewport policy. Vite and TypeScript use one documented suffix precedence, while repository checks prevent platform dependencies from leaking across boundaries.

**Tech Stack:** pnpm 9 workspaces, Turborepo 2, TypeScript 5.9, React 19, Vite 8, Vitest 3, Tauri 2, Rust 1.96.

## Global Constraints

- Keep deployable endpoints at `apps/web`, `apps/native`, and `apps/server`.
- `apps/native` remains the Tauri host for macOS and iOS; do not rename it to `desktop`.
- `packages/client`, `packages/server`, `packages/plugins`, and `packages/tooling` are grouping directories without `package.json` files.
- Shared product covers profiles, workspaces, editor, settings, onboarding, and navigation; do not create a package per screen.
- Tauri JavaScript dependencies and direct `@tauri-apps/*` imports may exist only under `apps/native`.
- Browser-only host implementations may exist only under `apps/web`.
- A shared unsuffixed module is the default; add a suffixed variant only for a real platform difference.
- Supported precedence is host+OS, OS, host, family, then unsuffixed fallback.
- Select the client target through explicit package scripts and CLI modes, never through an environment variable or runtime detection.
- Reserve environment variables for externally injected deployment values such as API origins and credentials.
- Keep package import names stable when moving folders (`@repo/ui-kit`, `@repo/eslint-config`, and `@repo/typescript-config`).
- Every task must end in a working state; the client split in Task 3 is one atomic commit because no valid intermediate architecture can serve both composition roots without platform leakage.

---

## Target file map

```text
apps/web/
  src/main.tsx
  src/host/createWebHost.ts
  src/host/downloadBlob.ts
  __tests__/host/createWebHost.dom.test.tsx
  vite.config.ts

apps/native/
  index.html
  src/main.tsx
  src/host/createNativeHost.ts
  src/host/tauriRenderCoreHost.ts
  src/host/tauriViewportLock.ts
  __tests__/host/*.test.ts(x)
  vite.config.ts
  vitest.config.ts
  tsconfig*.json
  src-tauri/

packages/client/product/
  src/ProductApp.tsx
  src/navigation/routes.ts
  src/navigation/RouterProvider.tsx
  src/platform/ClientHost.ts
  src/platform/clientHostRegistry.ts
  src/platform/saveFile.ts
  src/features/**
  src/shared/**
  src/styles/index.css
  __tests__/**

packages/tooling/platform-resolution/
  src/index.ts
  __tests__/index.test.ts

scripts/check-platform-boundaries.mjs
```

---

### Task 1: Establish organizational package groups

**Files:**
- Modify: `pnpm-workspace.yaml`
- Move: `packages/ui-kit` → `packages/client/ui-kit`
- Move: `packages/eslint-config` → `packages/tooling/eslint-config`
- Move: `packages/typescript-config` → `packages/tooling/typescript-config`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: existing workspace package names.
- Produces: stable package imports with grouped physical paths.

- [ ] **Step 1: Extend workspace discovery**

Set the workspace list to:

```yaml
packages:
  - "apps/*"
  - "packages/*"
  - "packages/client/*"
  - "packages/server/*"
  - "packages/plugins/*"
  - "packages/tooling/*"
```

Keep the existing catalogs below this block unchanged.

- [ ] **Step 2: Move the packages without renaming them**

```bash
mkdir -p packages/client packages/tooling
git mv packages/ui-kit packages/client/ui-kit
git mv packages/eslint-config packages/tooling/eslint-config
git mv packages/typescript-config packages/tooling/typescript-config
```

- [ ] **Step 3: Recreate workspace links and update the lockfile**

Run: `pnpm install`

Expected: exit 0; package names remain `@repo/ui-kit`, `@repo/eslint-config`, and `@repo/typescript-config`; workspace links resolve their new locations.

- [ ] **Step 4: Verify moved packages and repository tooling**

Run: `pnpm --filter @repo/ui-kit test && pnpm --filter @repo/ui-kit check-types && pnpm lint`

Expected: all commands exit 0.

- [ ] **Step 5: Commit**

```bash
git add pnpm-workspace.yaml pnpm-lock.yaml packages/client/ui-kit packages/tooling
git commit -m "refactor(repo): group client and tooling packages"
```

---

### Task 2: Add the canonical platform-suffix policy

**Files:**
- Create: `packages/tooling/platform-resolution/package.json`
- Create: `packages/tooling/platform-resolution/src/index.ts`
- Create: `packages/tooling/platform-resolution/__tests__/index.test.ts`
- Create: `packages/tooling/platform-resolution/tsconfig.json`
- Create: `packages/tooling/platform-resolution/vitest.config.ts`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Produces: `PlatformTarget`, `moduleSuffixes(target)`, and `viteExtensions(target)`.
- Consumed by: web and native Vite/TypeScript configurations.

- [ ] **Step 1: Create package scaffolding and write failing suffix-order tests**

Create the private ESM JIT package `@repo/platform-resolution` with `test`, `check-types`, and `lint` scripts, the standard tooling-package ESLint/TypeScript configuration, and catalog versions of TypeScript/Vitest. Export `./src/index.ts`, but do not create that implementation file yet. Run `pnpm install` so the new filtered test command is available.

Create `__tests__/index.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { moduleSuffixes, viteExtensions } from '../src/index';

describe('moduleSuffixes', () => {
  it('uses web then shared fallback', () => {
    expect(moduleSuffixes({ host: 'web' })).toEqual(['.web', '']);
  });

  it('prefers Tauri iOS, iOS, Tauri, native, then shared', () => {
    expect(moduleSuffixes({ host: 'tauri', os: 'ios' })).toEqual([
      '.tauri.ios', '.ios', '.tauri', '.native', '',
    ]);
  });

  it('keeps React Native distinct while sharing OS variants', () => {
    expect(moduleSuffixes({ host: 'react-native', os: 'ios' })).toEqual([
      '.react-native.ios', '.ios', '.react-native', '.native', '',
    ]);
  });

  it('expands suffixes across source extensions in precedence order', () => {
    expect(viteExtensions({ host: 'tauri', os: 'macos' }).slice(0, 4)).toEqual([
      '.tauri.macos.tsx', '.tauri.macos.ts', '.tauri.macos.jsx', '.tauri.macos.js',
    ]);
  });
});
```

- [ ] **Step 2: Run RED**

Run: `pnpm --filter @repo/platform-resolution test`

Expected: FAIL because the package implementation does not exist.

- [ ] **Step 3: Implement the package**

Create `src/index.ts`:

```ts
export type NativeOs = 'macos' | 'ios' | 'windows' | 'linux' | 'android';
export type PlatformTarget =
  | { host: 'web' }
  | { host: 'tauri'; os: NativeOs }
  | { host: 'react-native'; os: Extract<NativeOs, 'ios' | 'android'> };

const SOURCE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.mts', '.json'] as const;

export function moduleSuffixes(target: PlatformTarget): string[] {
  if (target.host === 'web') return ['.web', ''];
  return [`.${target.host}.${target.os}`, `.${target.os}`, `.${target.host}`, '.native', ''];
}

export function viteExtensions(target: PlatformTarget): string[] {
  return moduleSuffixes(target).flatMap((suffix) =>
    SOURCE_EXTENSIONS.map((extension) => `${suffix}${extension}`),
  );
}
```

- [ ] **Step 4: Link and verify GREEN**

Run: `pnpm --filter @repo/platform-resolution test && pnpm --filter @repo/platform-resolution check-types && pnpm --filter @repo/platform-resolution lint`

Expected: all commands exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/tooling/platform-resolution pnpm-lock.yaml
git commit -m "feat(tooling): define platform module precedence"
```

---

### Task 3: Atomically split the shared product and endpoint hosts

**Files:**
- Create: `packages/client/product/package.json`
- Create: `packages/client/product/tsconfig.json`
- Create: `packages/client/product/vitest.config.ts`
- Move: `apps/web/src/assets` → `packages/client/product/src/assets`
- Move: `apps/web/src/features` → `packages/client/product/src/features`
- Move: `apps/web/src/shared` → `packages/client/product/src/shared`
- Move: `apps/web/src/app/App.tsx` → `packages/client/product/src/ProductApp.tsx`
- Move: `apps/web/src/app/router.tsx` → `packages/client/product/src/navigation/RouterProvider.tsx`
- Move: `apps/web/src/app/index.css` → `packages/client/product/src/styles/index.css`
- Move: `apps/web/src/env.ts` → `packages/client/product/src/env.ts`
- Move: `apps/web/__tests__` → `packages/client/product/__tests__`
- Create: `packages/client/product/src/navigation/routes.ts`
- Create: `packages/client/product/src/platform/ClientHost.ts`
- Create: `packages/client/product/src/platform/clientHostRegistry.ts`
- Create: `packages/client/product/src/platform/saveFile.ts`
- Create: `packages/client/product/src/platform/index.ts`
- Create: `apps/web/src/main.tsx`
- Create: `apps/web/src/host/createWebHost.ts`
- Create: `apps/web/src/host/downloadBlob.ts`
- Create: `apps/web/__tests__/host/createWebHost.dom.test.tsx`
- Create: `apps/native/index.html`
- Create: `apps/native/src/main.tsx`
- Create: `apps/native/src/host/createNativeHost.ts`
- Move: product Tauri renderer transport → `apps/native/src/host/tauriRenderCoreHost.ts`
- Move: product Tauri renderer tests → `apps/native/__tests__/host/tauriRenderCoreHost.test.ts`
- Create: `apps/native/src/host/tauriViewportLock.ts`
- Create: `apps/native/__tests__/host/createNativeHost.dom.test.tsx`
- Move: viewport-lock tests → `apps/native/__tests__/host/tauriViewportLock.dom.test.tsx`
- Create: `apps/native/vite.config.ts`
- Create: `apps/native/vitest.config.ts`
- Create: `apps/native/tsconfig.json`
- Create: `apps/native/tsconfig.app.json`
- Create: `apps/native/tsconfig.node.json`
- Create: `apps/native/tsconfig.macos.json`
- Create: `apps/native/tsconfig.ios.json`
- Modify: `apps/web/package.json`
- Modify: `apps/web/vite.config.ts`
- Modify: `apps/web/vitest.config.ts`
- Modify: `apps/web/tsconfig.app.json`
- Modify: `apps/native/package.json`
- Modify: `apps/native/src-tauri/tauri.conf.json`
- Modify: `apps/native/README.md`
- Modify: `package.json`
- Modify: `turbo.json`
- Modify: `pnpm-lock.yaml`
- Delete: old web application files superseded by the new composition root.
- Delete: `packages/client/product/src/shared/host/isTauri.ts`
- Delete: `packages/client/product/src/features/editor/core/engine/engineFlip.ts`

**Interfaces:**
- Produces: `@repo/product/ProductApp`, `@repo/product/platform`, `createWebHost(): ClientHost`, `createNativeHost({ os }): ClientHost`, and an independently built `apps/native/dist`.
- Consumes: `moduleSuffixes` and `viteExtensions` from Task 2.
- Atomicity: create exactly one implementation commit after web, macOS, iOS, product tests, and boundary scans pass. Do not commit a compatibility bridge or a state where Tauri is imported outside `apps/native`.

- [ ] **Step 1: Record the baseline and current detector inventory**

Run: `pnpm --filter web test && pnpm --filter web check-types && pnpm --filter web build`

Run: `rg -n "isTauri|__TAURI__|__TAURI_INTERNALS__|@tauri-apps" apps/web apps/native packages --glob '*.{ts,tsx,js,jsx,json}'`

Expected: web checks pass; the inventory identifies the current file-save, renderer-selection, viewport, invoke, and test call sites that this task must eliminate or move.

- [ ] **Step 2: Write failing composition-root and host tests**

Add tests proving:

- web installs a host with runtime `web`, OS `browser`, browser history, browser download persistence, WASM renderer, and no-op viewport policy;
- native installs runtime `tauri`, preserves `macos`/`ios`, uses Tauri file persistence, provides the native renderer factory, uses webview history, and applies/restores the viewport lock;
- `getClientHost()` throws before installation, returns the installed host, rejects double installation, and cleanup removes only its own host;
- product navigation, save, renderer, and viewport behavior use the installed host;
- web and native entries both import `@repo/product/ProductApp` and install their own host before rendering.

Run the new focused tests. Expected: FAIL because the product package and endpoint hosts do not exist.

- [ ] **Step 3: Define the platform-neutral host contract**

Create `ClientHost.ts`:

```ts
import type { RenderCoreHost } from '@repo/renderer';

export type ClientRuntime = 'web' | 'tauri';
export type ClientOs = 'browser' | 'macos' | 'ios' | 'windows' | 'linux' | 'android';
export type SaveResult = 'saved' | 'cancelled' | 'failed';

export interface NavigationHost {
  currentPath(): string;
  push(path: string): void;
  subscribe(listener: () => void): () => void;
}

export interface FileHost {
  save(data: Blob | Uint8Array | string, filename: string, mimeType: string): Promise<SaveResult>;
}

export interface NativeRenderCoreHost extends RenderCoreHost {
  setCanvasRect(x: number, y: number, w: number, h: number, dpr: number, viewportH: number): void;
  teardown(): void;
}

export type RendererHost =
  | { kind: 'wasm' }
  | { kind: 'native'; createHost(options: { onHostDead(reason: string): void }): NativeRenderCoreHost };

export interface ClientHost {
  runtime: ClientRuntime;
  os: ClientOs;
  navigation: NavigationHost;
  files: FileHost;
  renderer: RendererHost;
  configureViewport(document: Document): () => void;
}
```

`installClientHost(host)` rejects double installation, returns a cleanup scoped to that installation, and `getClientHost()` throws `Client host has not been installed` when empty. There is no optional accessor, compatibility host, deprecated export, or runtime detector.

- [ ] **Step 4: Move the complete product and its tests**

Move assets, features, platform-neutral shared code, application UI, routes, styles, environment schema, and product tests into `packages/client/product`. Keep the `@/*` internal alias and map it to product source in product/web/native tooling. Change `ProductApp` to a named export and move `ApiProvider` inside it.

Create private package `@repo/product` with source exports:

```json
{
  "exports": {
    "./ProductApp": "./src/ProductApp.tsx",
    "./platform": "./src/platform/index.ts",
    "./styles.css": "./src/styles/index.css"
  }
}
```

Declare only dependencies valid in both clients. Do not declare or import `@tauri-apps/*` in this package.

- [ ] **Step 5: Route every shared platform decision through `ClientHost`**

Required mapping:

| Current responsibility | Final mechanism |
| --- | --- |
| Mixed `saveFile` branch | `ClientHost.files.save` |
| `engineFlip`/renderer ternary | installed `ClientHost.renderer` |
| Webview viewport lock | installed `ClientHost.configureViewport` |
| `isTauri` environment detection | deleted; endpoint entry installs the host |
| Tauri invoke discovery | injected `invoke` from `@tauri-apps/api/core` in `apps/native` |

Delete detector-oriented tests and replace them with behavior tests in the owning app. Rewrite `one-production-backend.architecture.test.ts` to assert explicit host renderer selection and absence of runtime detection. The resulting code must read as if `ClientHost` had always existed: no migration aliases, detector mocks, `window` markers, compatibility comments, or forwarding wrappers.

- [ ] **Step 6: Implement the web composition root**

`createWebHost()` owns History API integration and `downloadBlob` using `URL.createObjectURL`, a transient download anchor, and URL revocation. It reports `{ runtime: 'web', os: 'browser' }`, provides `{ kind: 'wasm' }`, and returns a no-op viewport cleanup. Its file service catches failures and returns `'failed'`.

The entry imports product CSS, installs `createWebHost()` before rendering, registers HMR cleanup, configures the shared ID generator, and renders `ProductApp` under `StrictMode`. `apps/web` runtime dependencies are limited to its composition-root needs; Tauri dependencies are absent.

- [ ] **Step 7: Implement the native composition root**

Move the tested Tauri IPC transport to `apps/native`, inject `invoke` imported from `@tauri-apps/api/core`, and preserve its command protocol/cache behavior. `createNativeHost` owns static Tauri dialog/fs imports, byte conversion, native renderer creation, History API integration for product paths, and viewport lock policy.

The native entry imports product CSS, installs `createNativeHost({ os })`, registers HMR cleanup, configures the shared ID generator, and renders `ProductApp`. Native declares `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, and `@tauri-apps/plugin-fs`; no other JS workspace declares them.

- [ ] **Step 8: Configure explicit endpoint/target scripts**

Web uses `viteExtensions({ host: 'web' })` and TypeScript `moduleSuffixes: [".web", ""]`.

Native Vite maps CLI modes `tauri-macos`, `tauri-ios`, `tauri-windows`, `tauri-linux`, and `tauri-android` to the matching target. Unknown modes fail. Do not use `process.env`, `import.meta.env`, or `.env.<platform>` for platform identity.

Native scripts:

```json
{
  "dev": "pnpm dev:macos",
  "dev:macos": "vite --mode tauri-macos --host 127.0.0.1 --port 5174",
  "dev:ios": "vite --mode tauri-ios --host 127.0.0.1 --port 5174",
  "dev:native": "cd src-tauri && cargo tauri dev",
  "dev:ios:tauri": "cd src-tauri && cargo tauri ios dev 'iPad Pro 11-inch (M5)'",
  "build": "pnpm build:macos",
  "build:macos": "tsc -p tsconfig.macos.json && vite build --mode tauri-macos",
  "build:ios": "tsc -p tsconfig.ios.json && vite build --mode tauri-ios",
  "test": "pnpm test:macos",
  "test:macos": "vitest run --mode tauri-macos",
  "test:ios": "vitest run --mode tauri-ios",
  "check-types": "pnpm check-types:macos",
  "check-types:macos": "tsc -p tsconfig.macos.json --noEmit",
  "check-types:ios": "tsc -p tsconfig.ios.json --noEmit"
}
```

Point Tauri to `frontendDist: "../dist"` and `devUrl: "http://127.0.0.1:5174"`. Root commands start matching Vite/Tauri tasks without platform env variables.

- [ ] **Step 9: Verify the atomic boundary**

Run: `pnpm install`

Run: `pnpm --filter @repo/product test && pnpm --filter @repo/product check-types && pnpm --filter @repo/product lint`

Run: `pnpm --filter web test && pnpm --filter web check-types && pnpm --filter web build`

Run: `pnpm --filter native test:macos && pnpm --filter native check-types:macos && pnpm --filter native build:macos`

Run: `pnpm --filter native test:ios && pnpm --filter native check-types:ios && pnpm --filter native build:ios`

Run from `apps/native/src-tauri`: `cargo test && cargo clippy --all-targets -- -D warnings`

Run: `rg -n "isTauri|__TAURI__|__TAURI_INTERNALS__" apps packages --glob '*.{ts,tsx,js,jsx}'`

Run: `rg -n "@tauri-apps" apps/web packages --glob '*.{ts,tsx,js,jsx,json}'`

Expected: all checks exit 0; both `rg` commands print no matches; native builds `apps/native/dist`; Tauri no longer references `apps/web/dist`.

- [ ] **Step 10: Commit once**

```bash
git add apps/web apps/native packages/client/product package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json
git commit -m "refactor(client): split product from platform hosts"
```

---

### Task 4: Prove suffix replacement end to end

**Files:**
- Create: `packages/client/product/src/platform/probe.ts`
- Create: `packages/client/product/src/platform/probe.web.ts`
- Create: `packages/client/product/src/platform/probe.tauri.ts`
- Create: `packages/client/product/src/platform/probe.tauri.ios.ts`
- Create: `apps/web/__tests__/platform-resolution.test.ts`
- Create: `apps/native/__tests__/platform-resolution.test.ts`

**Interfaces:**
- Produces: test-only `resolvedPlatformProbe` values proving app resolver order.

- [ ] **Step 1: Add platform probe variants**

Each file exports `resolvedPlatformProbe`; use literal values `shared`, `web`, `tauri`, and `tauri-ios` respectively.

- [ ] **Step 2: Add app resolver tests**

Import the extensionless `@/platform/probe`. Web expects `web`; native macOS expects `tauri`; native iOS expects `tauri-ios`.

- [ ] **Step 3: Verify each target**

Run: `pnpm --filter web test -- platform-resolution.test.ts`

Run: `pnpm --filter native test:macos -- platform-resolution.test.ts`

Run: `pnpm --filter native test:ios -- platform-resolution.test.ts`

Expected: all three pass with the target-specific literal.

- [ ] **Step 4: Keep probes test-only and commit**

Do not export or import probes from production entrypoints.

```bash
git add packages/client/product/src/platform/probe* apps/web/__tests__ apps/native/__tests__
git commit -m "test(client): prove platform suffix precedence"
```

---

### Task 5: Enforce dependency and ownership boundaries

**Files:**
- Create: `scripts/check-platform-boundaries.mjs`
- Create: `scripts/__tests__/check-platform-boundaries.test.mjs`
- Modify: `package.json`
- Modify: `.github/workflows/*` only when existing CI does not run the root gates.

**Interfaces:**
- Produces: `pnpm lint:platform-boundaries`.

- [ ] **Step 1: Write failing fixture-based tests**

Cover rejection of Tauri imports below `packages/client`, Tauri dependencies in web, app imports from packages, and unknown suffixes. Cover acceptance of Tauri below native and all documented suffixes.

- [ ] **Step 2: Run RED**

Run: `node --test scripts/__tests__/check-platform-boundaries.test.mjs`

Expected: FAIL because the checker does not exist.

- [ ] **Step 3: Implement the scanner**

Walk source and manifests below `apps` and `packages`; print violations as `path:line message` and exit 1 on any violation. Ignore dependency/build/generated directories. Add:

```json
{
  "scripts": {
    "lint:platform-boundaries": "node scripts/check-platform-boundaries.mjs",
    "lint": "turbo run lint && pnpm lint:no-fnt && pnpm lint:platform-boundaries"
  }
}
```

- [ ] **Step 4: Verify GREEN and the repository**

Run: `node --test scripts/__tests__/check-platform-boundaries.test.mjs && pnpm lint:platform-boundaries`

Run: `pnpm lint && pnpm check-types && pnpm test && pnpm build`

Expected: all commands exit 0 with pristine output.

- [ ] **Step 5: Commit**

```bash
git add scripts package.json .github
git commit -m "test(repo): enforce client platform boundaries"
```

---

### Task 6: Update architecture documentation and operational commands

**Files:**
- Modify: `README.md`
- Modify: `apps/web/README.md`
- Modify: `apps/native/README.md`
- Modify: `docs/plans/2026-07-19-client-platform-architecture-design.md`

**Interfaces:**
- Produces: one documented source tree, suffix matrix, package ownership model, and verified developer commands.

- [ ] **Step 1: Document the final architecture**

Document composition roots, shared product, grouped tooling, app-owned dependencies, `ClientHost`, explicit CLI target selection, and why Rust remains in `apps/native/src-tauri`.

- [ ] **Step 2: Document suffix precedence**

| Target | Resolution order |
| --- | --- |
| Web | `.web` → shared |
| Tauri macOS | `.tauri.macos` → `.macos` → `.tauri` → `.native` → shared |
| Tauri iOS | `.tauri.ios` → `.ios` → `.tauri` → `.native` → shared |
| React Native iOS | `.react-native.ios` → `.ios` → `.react-native` → `.native` → shared |

State that `.ios` is OS-wide while `.tauri.ios` is host+OS-specific.

- [ ] **Step 3: Verify documented commands**

Run the documented web and native macOS development/build/test commands. Validate the iOS TypeScript/Vite build; keep simulator/device interaction explicitly manual.

- [ ] **Step 4: Run the final repository gate**

Run: `pnpm install --frozen-lockfile && pnpm lint && pnpm check-types && pnpm test && pnpm build`

Expected: all commands exit 0.

- [ ] **Step 5: Commit**

```bash
git add README.md apps/web/README.md apps/native/README.md docs/plans/2026-07-19-client-platform-architecture-design.md
git commit -m "docs: document client platform architecture"
```

---

## Manual acceptance checklist

- Web opens the workspace picker, enters an editor workspace, imports/exports files, and uses the WASM renderer.
- macOS Tauri opens the same product from `apps/native/dist`, uses native file dialogs and the Metal renderer, and never loads `apps/web/dist`.
- iOS Tauri resolves `.tauri.ios` before `.ios`, `.tauri`, `.native`, and shared files.
- Browser pinch zoom remains accessible; Tauri webview page zoom remains locked.
- Leaving the editor clears the native Metal layer rectangle.
- `apps/web/package.json` and `packages/client/product/package.json` contain no `@tauri-apps/*` dependencies.
- No source or test contains `isTauri`, `__TAURI__`, or `__TAURI_INTERNALS__`.
- A forbidden Tauri import in shared product fails `pnpm lint:platform-boundaries`.
- A future endpoint requires a composition root and target config, not a product fork.
