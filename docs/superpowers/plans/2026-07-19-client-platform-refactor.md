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

---

## Target file map

```text
apps/web/
  src/main.tsx                         browser composition root
  src/host/createWebHost.ts            browser navigation/files/renderer policy
  src/host/downloadBlob.ts             browser-only download implementation
  __tests__/host/createWebHost.dom.test.tsx
  vite.config.ts                       web suffix resolution and product alias

apps/native/
  index.html
  src/main.tsx                         Tauri composition root
  src/host/createNativeHost.ts         Tauri navigation/files/renderer policy
  src/host/tauriRenderCoreHost.ts      Tauri IPC implementation
  src/host/tauriViewportLock.ts        native-webview viewport policy
  __tests__/host/*.test.ts(x)
  vite.config.ts                       Tauri+OS suffix resolution
  vitest.config.ts
  tsconfig*.json
  src-tauri/tauri.conf.json            points at apps/native frontend

packages/client/product/
  src/ProductApp.tsx                   complete shared React product
  src/navigation/routes.ts             route model and path codec
  src/navigation/RouterProvider.tsx    host-driven product navigation
  src/platform/ClientHost.ts            platform-neutral host contracts
  src/platform/clientHostRegistry.ts    installed-host access for non-React code
  src/platform/saveFile.ts              product-facing file operation
  src/features/**                       current product features
  src/shared/**                         current platform-neutral client utilities
  src/styles/index.css                  shared product styling
  __tests__/**                          shared product tests
  package.json
  vite.config.ts
  vitest.config.ts
  tsconfig.json

packages/tooling/platform-resolution/
  src/index.ts                          canonical suffix generation
  __tests__/index.test.ts
  package.json
  tsconfig.json
  vitest.config.ts

scripts/check-platform-boundaries.mjs   dependency and import guardrail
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
- Produces: stable imports with grouped physical paths.

- [ ] **Step 1: Extend workspace discovery before moving packages**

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

- [ ] **Step 2: Move the existing packages without renaming them**

```bash
mkdir -p packages/client packages/tooling
git mv packages/ui-kit packages/client/ui-kit
git mv packages/eslint-config packages/tooling/eslint-config
git mv packages/typescript-config packages/tooling/typescript-config
```

- [ ] **Step 3: Regenerate workspace links and lockfile paths**

Run: `pnpm install --lockfile-only`

Expected: exit 0; package names remain `@repo/ui-kit`, `@repo/eslint-config`, and `@repo/typescript-config`.

- [ ] **Step 4: Verify the moved packages independently**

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

**Interfaces:**
- Produces: `PlatformTarget`, `moduleSuffixes(target)`, and `viteExtensions(target)`.
- Consumed by: both Vite apps and their target-specific TypeScript configs.

- [ ] **Step 1: Write the failing suffix-order tests**

Create `packages/tooling/platform-resolution/__tests__/index.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { moduleSuffixes, viteExtensions } from '../src/index';

describe('moduleSuffixes', () => {
  it('uses web then shared fallback for the browser client', () => {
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

  it('expands each suffix across source extensions in precedence order', () => {
    expect(viteExtensions({ host: 'tauri', os: 'macos' }).slice(0, 4)).toEqual([
      '.tauri.macos.tsx', '.tauri.macos.ts', '.tauri.macos.jsx', '.tauri.macos.js',
    ]);
  });
});
```

- [ ] **Step 2: Run the test and confirm the missing-module failure**

Run: `pnpm exec vitest run packages/tooling/platform-resolution/__tests__/index.test.ts`

Expected: FAIL because `../src/index` does not exist.

- [ ] **Step 3: Implement the suffix policy**

Create `packages/tooling/platform-resolution/src/index.ts`:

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

Create a private JIT package named `@repo/platform-resolution` exporting `./src/index.ts`; use the existing tooling packages' TypeScript, ESLint, and Vitest dependency versions.

- [ ] **Step 4: Run package verification**

Run: `pnpm --filter @repo/platform-resolution test && pnpm --filter @repo/platform-resolution check-types`

Expected: both commands exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/tooling/platform-resolution pnpm-lock.yaml
git commit -m "feat(tooling): define platform module precedence"
```

---

### Task 3: Create the shared product package and preserve behavior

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
- Modify: `apps/web/src/app/main.tsx`
- Modify: `apps/web/vite.config.ts`
- Modify: `apps/web/vitest.config.ts`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `@repo/product/ProductApp`, `@repo/product/styles.css`, and shared product source.
- Preserves temporarily: the `@/*` internal alias, mapped to `packages/client/product/src` by every consuming app.

- [ ] **Step 1: Add a failing web composition-root test**

Create `apps/web/__tests__/composition-root.architecture.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('web composition root', () => {
  it('renders the shared product package', () => {
    const source = readFileSync(new URL('../src/app/main.tsx', import.meta.url), 'utf8');
    expect(source).toContain("from '@repo/product/ProductApp'");
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter web test -- composition-root.architecture.test.ts`

Expected: FAIL because the current entry imports local `./App`.

- [ ] **Step 3: Move product source and tests mechanically**

```bash
mkdir -p packages/client/product/src/navigation packages/client/product/src/styles
git mv apps/web/src/assets packages/client/product/src/assets
git mv apps/web/src/features packages/client/product/src/features
git mv apps/web/src/shared packages/client/product/src/shared
git mv apps/web/src/app/App.tsx packages/client/product/src/ProductApp.tsx
git mv apps/web/src/app/router.tsx packages/client/product/src/navigation/RouterProvider.tsx
git mv apps/web/src/app/index.css packages/client/product/src/styles/index.css
git mv apps/web/src/env.ts packages/client/product/src/env.ts
git mv apps/web/__tests__ packages/client/product/__tests__
mkdir -p apps/web/__tests__
git mv packages/client/product/__tests__/composition-root.architecture.test.ts apps/web/__tests__/
```

Rename imports of `./router` in `ProductApp.tsx` to `./navigation/RouterProvider`, change its default export to the named `ProductApp` export, and move the existing `ApiProvider` wrapper from the old entrypoint into `ProductApp` so query behavior is unchanged. Keep the `@/*` imports unchanged in this task to make the move reviewable.

- [ ] **Step 4: Define the product package**

Create a private ESM JIT package named `@repo/product` with these exports:

```json
{
  "exports": {
    "./ProductApp": "./src/ProductApp.tsx",
    "./styles.css": "./src/styles/index.css"
  }
}
```

Move every current runtime dependency of `apps/web` into this package except `react-dom` and app-only Vite tooling. Keep the two Tauri plugin dependencies temporarily because the compatibility path still uses them; Task 6 removes them atomically after both endpoint hosts are installed. Add the existing React, Vitest, Testing Library, fake IndexedDB, TypeScript, and ESLint dependencies required by the moved source and tests.

- [ ] **Step 5: Make the web app a thin entrypoint**

Change `apps/web/src/app/main.tsx` to import product CSS and `ProductApp`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setIdGenerator } from '@repo/shared';
import { ProductApp } from '@repo/product/ProductApp';
import { nanoid } from 'nanoid';
import '@repo/product/styles.css';
import { applyTauriViewportLock } from './tauriViewportLock';

setIdGenerator(() => nanoid());
applyTauriViewportLock();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ProductApp />
  </StrictMode>,
);
```

Keep `@repo/shared`, `@repo/product`, `nanoid`, React, and React DOM as the web app's only runtime dependencies at this intermediate checkpoint.

- [ ] **Step 6: Point web tooling at product source**

In `apps/web/vite.config.ts`, map `@` to `../../packages/client/product/src` and use `viteExtensions({ host: 'web' })`. Move the current Vitest projects to `packages/client/product/vitest.config.ts`, updating `@engine-test` to `../../engine/__tests__`. Leave only the composition-root architecture test in `apps/web`.

Add `.web` to the product TypeScript `moduleSuffixes`:

```json
{
  "compilerOptions": {
    "moduleSuffixes": [".web", ""],
    "paths": { "@/*": ["./src/*"] }
  }
}
```

- [ ] **Step 7: Verify behavior after the move**

Run: `pnpm --filter @repo/product test && pnpm --filter @repo/product check-types && pnpm --filter web test && pnpm --filter web build`

Expected: all commands exit 0; `apps/web/dist` is produced.

- [ ] **Step 8: Commit**

```bash
git add apps/web packages/client/product package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json
git commit -m "refactor(client): extract shared product from web app"
```

---

### Task 4: Introduce the typed client-host seam with a compatibility bridge

**Files:**
- Create: `packages/client/product/src/platform/ClientHost.ts`
- Create: `packages/client/product/src/platform/clientHostRegistry.ts`
- Create: `packages/client/product/src/platform/index.ts`
- Create: `packages/client/product/src/platform/saveFile.ts`
- Create: `packages/client/product/__tests__/platform/clientHostRegistry.test.ts`
- Create: `packages/client/product/__tests__/platform/saveFile.test.ts`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `packages/client/product/src/navigation/RouterProvider.tsx`
- Modify: `packages/client/product/src/features/editor/core/workspace/useCanvasEngine.ts`

**Interfaces:**
- Produces: `ClientHost`, `NavigationHost`, `FileHost`, `RendererHost`, `installClientHost`, `getClientHost`, and temporary `getClientHostOrNull`.
- Consumed by: product navigation, export operations, and canvas setup.

- [ ] **Step 1: Write failing registry tests**

Test that `getClientHost()` throws before installation, `getClientHostOrNull()` returns `null`, installation exposes the host through both accessors, and the cleanup returned by `installClientHost()` removes only the same installation.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `pnpm --filter @repo/product test -- clientHostRegistry.test.ts`

Expected: FAIL because the registry does not exist.

- [ ] **Step 3: Define the host contract**

Create `ClientHost.ts` with this public surface:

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

- [ ] **Step 4: Implement explicit installation**

`installClientHost(host)` stores one host and throws if another host is already installed. It returns a cleanup function. `getClientHost()` throws `Client host has not been installed` when empty. `getClientHostOrNull()` is the temporary strangler seam used until both endpoint apps install a host in Task 6. Export the contract and all three functions from `platform/index.ts`, and add the `./platform` package export.

- [ ] **Step 5: Route product operations through the host**

Implement product `saveFile()` to prefer `getClientHostOrNull()?.files.save(...)`, preserving the existing browser/Tauri implementation as a compatibility fallback. Change `RouterProvider` to prefer an installed navigation host and otherwise preserve the current History API behavior. Route parsing and route-to-path conversion remain in the product.

Change `useCanvasEngine` to use the installed renderer when present and otherwise preserve `resolveCanvasBackend()` plus the existing local Tauri transport. The WASM branch remains local. `wireCanvasRect` stays platform-neutral because it accepts `NativeRenderCoreHost`.

- [ ] **Step 6: Install and dispose viewport policy in `ProductApp`**

When a host is installed, call `host.configureViewport(document)` on mount and invoke its returned cleanup on unmount. Keep the existing application-global viewport call as the no-host compatibility path until Task 6.

- [ ] **Step 7: Replace product imports and remove detection**

Update the three production `saveFile` consumers and their tests to import `@/platform/saveFile`. Keep the old mixed implementation private to the compatibility branch; Task 6 deletes it after both endpoints install a host.

- [ ] **Step 8: Verify the contract**

Run: `pnpm --filter @repo/product test && pnpm --filter @repo/product check-types`

Expected: exit 0; the existing web and Tauri behavior remain unchanged when no host is installed.

- [ ] **Step 9: Commit**

```bash
git add packages/client/product
git commit -m "refactor(client): introduce typed host boundary"
```

---

### Task 5: Implement and test the browser host

**Files:**
- Create: `apps/web/src/host/downloadBlob.ts`
- Create: `apps/web/src/host/createWebHost.ts`
- Create: `apps/web/__tests__/host/createWebHost.dom.test.tsx`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: `ClientHost` and `installClientHost` from `@repo/product/platform`.
- Produces: `createWebHost(): ClientHost`.

- [ ] **Step 1: Write failing web-host tests**

Test that the host reports `{ runtime: 'web', os: 'browser' }`, uses pathname/history/popstate for navigation, saves through a transient download anchor, selects `{ kind: 'wasm' }`, and leaves viewport zoom unchanged.

- [ ] **Step 2: Run and verify the missing implementation failure**

Run: `pnpm --filter web test -- createWebHost.dom.test.tsx`

Expected: FAIL because `createWebHost` does not exist.

- [ ] **Step 3: Implement the web host**

Create a browser-only `downloadBlob` using `URL.createObjectURL`, an `<a download>`, `click()`, and `URL.revokeObjectURL`. `files.save` calls it and returns `'saved'`, catching failures and returning `'failed'`. Navigation wraps `window.location.pathname`, `window.history.pushState`, and `popstate`. Renderer is `{ kind: 'wasm' }`; viewport returns a no-op cleanup.

- [ ] **Step 4: Verify the adapter without changing runtime selection yet**

Run: `pnpm --filter web test && pnpm --filter web check-types && pnpm --filter web build`

Expected: all commands exit 0. Do not install the host in `main.tsx` yet: Tauri still consumes `apps/web/dist` at this checkpoint and must continue through the compatibility path.

- [ ] **Step 5: Commit**

```bash
git add apps/web pnpm-lock.yaml
git commit -m "feat(web): add browser client host"
```

---

### Task 6: Turn `apps/native` into an independent Tauri frontend

**Files:**
- Create: `apps/native/index.html`
- Create: `apps/native/src/main.tsx`
- Create: `apps/native/src/host/createNativeHost.ts`
- Move: `packages/client/product/src/features/editor/core/engine/hosts/tauriRenderCoreHost.ts` → `apps/native/src/host/tauriRenderCoreHost.ts`
- Move: corresponding Tauri host tests → `apps/native/__tests__/host/tauriRenderCoreHost.test.ts`
- Move: `packages/client/product/__tests__/app/tauriViewportLock.dom.test.tsx` → `apps/native/__tests__/host/tauriViewportLock.dom.test.tsx`
- Create: `apps/native/src/host/tauriViewportLock.ts`
- Create: `apps/native/__tests__/host/createNativeHost.dom.test.tsx`
- Create: `apps/native/vite.config.ts`
- Create: `apps/native/vitest.config.ts`
- Create: `apps/native/tsconfig.json`
- Create: `apps/native/tsconfig.app.json`
- Create: `apps/native/tsconfig.node.json`
- Modify: `apps/native/package.json`
- Modify: `apps/native/src-tauri/tauri.conf.json`
- Modify: `apps/web/src/app/main.tsx`
- Modify: `packages/client/product/src/ProductApp.tsx`
- Modify: `packages/client/product/src/navigation/RouterProvider.tsx`
- Modify: `packages/client/product/src/features/editor/core/workspace/useCanvasEngine.ts`
- Modify: `packages/client/product/__tests__/editor/core/engine/one-production-backend.architecture.test.ts`
- Delete: `packages/client/product/src/shared/host/isTauri.ts`
- Delete: `packages/client/product/src/shared/utils/saveFile.ts`
- Delete: `packages/client/product/src/features/editor/core/engine/engineFlip.ts`
- Delete: `packages/client/product/__tests__/shared/utils/saveFile.dom.test.tsx`
- Delete: `packages/client/product/__tests__/editor/core/engine/engineFlip.dom.test.tsx`
- Delete: `apps/web/src/app/tauriViewportLock.ts`
- Modify: `package.json`
- Modify: `turbo.json`
- Modify: `apps/native/README.md`

**Interfaces:**
- Consumes: `ClientHost`, `NativeRenderCoreHost`, `ProductApp`, and product CSS.
- Produces: `createNativeHost({ os }): ClientHost` and an independently built `apps/native/dist`.

- [ ] **Step 1: Write failing native-host tests**

Test that the host reports runtime `tauri`, preserves the supplied OS, delegates file save to Tauri dialog/fs adapters, exposes the native renderer factory, uses webview history for product paths, and applies then restores the viewport zoom lock.

- [ ] **Step 2: Run and verify the missing implementation failure**

Run: `pnpm --filter native test`

Expected: FAIL because the native frontend/test configuration is absent.

- [ ] **Step 3: Create the native Vite application**

Give `apps/native` the same React/Vite/Tailwind compiler setup as web, importing `@repo/product/styles.css`. Its main file installs `createNativeHost`, configures the shared ID generator, and renders `ProductApp` under `StrictMode`.

Add native runtime dependencies:

```json
{
  "@repo/product": "workspace:*",
  "@repo/shared": "workspace:*",
  "@repo/renderer": "workspace:*",
  "@tauri-apps/api": "^2.0.0",
  "@tauri-apps/plugin-dialog": "^2.0.0",
  "@tauri-apps/plugin-fs": "^2.0.0",
  "nanoid": "^5.1.7",
  "react": "catalog:react-19",
  "react-dom": "catalog:react-19"
}
```

- [ ] **Step 4: Move and inject the Tauri renderer transport**

Move the existing tested transport into `apps/native`. Replace global `window.__TAURI__.core.invoke` resolution with an injected `invoke` imported from `@tauri-apps/api/core`. Keep the command protocol and cache behavior unchanged. `createNativeHost` passes a closure returning this transport through `renderer.createHost`.

- [ ] **Step 5: Implement native file and viewport policies**

Use static imports of `save` from `@tauri-apps/plugin-dialog` and `writeFile` from `@tauri-apps/plugin-fs`; convert strings and `Blob`s to `Uint8Array` exactly as the current mixed implementation does. Keep cancellation and failure results unchanged. Move the current viewport-lock algorithm here and make its cleanup restore the original meta content.

- [ ] **Step 6: Point Tauri at its own frontend**

Change `apps/native/src-tauri/tauri.conf.json` build settings to:

```json
{
  "frontendDist": "../dist",
  "devUrl": "http://127.0.0.1:5174"
}
```

Configure native Vite on `127.0.0.1:5174`. Add explicit macOS and iOS variants for the `dev`, `build`, `test`, and `check-types` scripts, plus the existing `lint` and Tauri commands. Keep generic Turbo tasks as aliases to the macOS variants. Make both native Vite development tasks depend on `@repo/render-core#build:wasm` in `turbo.json`.

- [ ] **Step 7: Configure target-specific suffixes**

The Vite config receives an explicit CLI mode and maps `tauri-macos`, `tauri-ios`, `tauri-windows`, `tauri-linux`, and `tauri-android` to the corresponding `{ host: 'tauri', os }` value passed to `viteExtensions`. An unknown mode fails with a readable error. Do not read `process.env`, `import.meta.env`, or a `.env.<platform>` file to determine the platform.

Add `tsconfig.macos.json` and `tsconfig.ios.json` extending `tsconfig.app.json` with the exact module suffix arrays from `moduleSuffixes`. Define the current native scripts as:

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

Set root scripts to provide the target explicitly:

```json
{
  "native:dev": "turbo run native#dev:macos native#dev:native",
  "native:ios": "turbo run native#dev:ios native#dev:ios:tauri"
}
```

These scripts are the platform declaration. No `VITE_PLATFORM`, `GLAZE_NATIVE_OS`, or equivalent configuration variable exists.

- [ ] **Step 8: Install both endpoint hosts and remove compatibility code**

In the web entrypoint install `createWebHost()` before rendering. In the native entrypoint install `createNativeHost({ os })` before rendering. Register HMR disposal in both:

```ts
const disposeHost = installClientHost(host);
if (import.meta.hot) import.meta.hot.dispose(disposeHost);
```

Change product navigation, files, renderer selection, and viewport policy to require `getClientHost()`. Delete `getClientHostOrNull`, `isTauri`, the mixed save implementation, the old web-owned viewport lock, and every compatibility branch. Remove `@tauri-apps/*` dependencies from `@repo/product` and `web`.

Migrate every current runtime-detection call site; none may be preserved under a new name:

| Current responsibility | Current source after Task 3 | Final owner and mechanism |
| --- | --- | --- |
| File save branch | `packages/client/product/src/shared/utils/saveFile.ts` | Product calls `ClientHost.files.save`; `apps/web` owns browser downloads and `apps/native` owns Tauri dialog/fs |
| Renderer selection | `packages/client/product/src/features/editor/core/engine/engineFlip.ts` | `useCanvasEngine` switches on the installed `ClientHost.renderer` value |
| Webview viewport lock | `apps/web/src/app/tauriViewportLock.ts` | `apps/native` supplies `ClientHost.configureViewport`; web supplies a no-op |
| Tauri environment detection | `packages/client/product/src/shared/host/isTauri.ts` | Deleted; endpoint composition roots select the host explicitly |
| Tauri invoke discovery | `apps/native/src/host/tauriRenderCoreHost.ts` after the move | Inject `invoke` from `@tauri-apps/api/core`; never inspect `window.__TAURI__` or `window.__TAURI_INTERNALS__` |

Replace the old detector-oriented tests as part of the same step:

- delete `engineFlip.dom.test.tsx`; renderer selection is covered by web/native host tests;
- delete the mixed `saveFile.dom.test.tsx`; browser and Tauri persistence are covered in their owning apps;
- move and rewrite `tauriViewportLock.dom.test.tsx` so it directly tests the native host policy without installing a Tauri marker on `window`;
- rewrite `one-production-backend.architecture.test.ts` to assert explicit host-provided renderer selection and the absence of runtime Tauri detection, rather than matching an `isTauri()` ternary.

The resulting production code and tests must read as if `ClientHost` had always been the platform boundary. Do not leave migration aliases, deprecated exports, detector mocks, `window` markers, compatibility comments, or forwarding wrappers.

- [ ] **Step 9: Verify native targets, web isolation, and Rust host**

Run: `pnpm --filter native test:macos && pnpm --filter native check-types:macos && pnpm --filter native build:macos`

Run: `pnpm --filter native test:ios && pnpm --filter native check-types:ios && pnpm --filter native build:ios`

Run from `apps/native/src-tauri`: `cargo test && cargo clippy --all-targets -- -D warnings`

Run: `pnpm --filter web test && pnpm --filter web check-types && pnpm --filter web build`

Run: `rg -n "isTauri|__TAURI__|__TAURI_INTERNALS__" apps packages --glob '*.{ts,tsx,js,jsx}'`

Expected: every build/test command exits 0; native builds write `apps/native/dist`; Tauri no longer refers to `apps/web/dist`; the `rg` command prints no matches; `pnpm --filter web why @tauri-apps/plugin-dialog` and `pnpm --filter web why @tauri-apps/plugin-fs` print no dependency path.

- [ ] **Step 10: Commit**

```bash
git add apps/native packages/client/product package.json turbo.json pnpm-lock.yaml
git commit -m "feat(native): add independent Tauri client frontend"
```

---

### Task 7: Prove suffix replacement end to end

**Files:**
- Create: `packages/client/product/src/platform/probe.ts`
- Create: `packages/client/product/src/platform/probe.web.ts`
- Create: `packages/client/product/src/platform/probe.tauri.ts`
- Create: `packages/client/product/src/platform/probe.tauri.ios.ts`
- Create: `apps/web/__tests__/platform-resolution.test.ts`
- Create: `apps/native/__tests__/platform-resolution.test.ts`

**Interfaces:**
- Produces test-only `resolvedPlatformProbe` values proving app resolver order.

- [ ] **Step 1: Add platform probe variants**

Each file exports a different literal:

```ts
export const resolvedPlatformProbe = 'shared' as const;
```

Use `'web'`, `'tauri'`, and `'tauri-ios'` respectively in the suffixed files.

- [ ] **Step 2: Add web and native resolution tests**

The web test expects `'web'`. Native macOS expects `'tauri'`. Native iOS expects `'tauri-ios'`. Import the extensionless module `@/platform/probe` in every test.

- [ ] **Step 3: Run each resolver configuration**

Run: `pnpm --filter web test -- platform-resolution.test.ts`

Run: `pnpm --filter native test:macos -- platform-resolution.test.ts`

Run: `pnpm --filter native test:ios -- platform-resolution.test.ts`

Expected values: `web`, `tauri`, and `tauri-ios` respectively.

- [ ] **Step 4: Keep the proof out of production exports**

Do not export the probe from `@repo/product`; it exists solely to test extensionless internal resolution. Confirm neither production entry imports it.

- [ ] **Step 5: Commit**

```bash
git add packages/client/product/src/platform/probe* apps/web/__tests__ apps/native/__tests__
git commit -m "test(client): prove platform suffix precedence"
```

---

### Task 8: Enforce dependency and ownership boundaries

**Files:**
- Create: `scripts/check-platform-boundaries.mjs`
- Create: `scripts/__tests__/check-platform-boundaries.test.mjs`
- Modify: `package.json`
- Modify: `.github/workflows/*` only if CI does not already run root `lint`, `check-types`, `test`, and `build`.

**Interfaces:**
- Produces: root `lint:platform-boundaries` command.

- [ ] **Step 1: Write failing fixture-based boundary tests**

Cover these cases with temporary fixture trees:

- reject `@tauri-apps/api` imported below `packages/client`;
- reject a Tauri dependency declared by `apps/web/package.json`;
- reject imports from `apps/native` or `apps/web` inside any package;
- reject an unrecognized suffix such as `.desktop.tsx`;
- allow `.web`, `.native`, `.tauri`, `.tauri.macos`, `.tauri.ios`, `.macos`, `.ios`, `.windows`, `.linux`, `.android`, `.react-native`, `.react-native.ios`, and `.react-native.android`;
- allow Tauri dependencies and imports below `apps/native`.

- [ ] **Step 2: Run and verify failure**

Run: `node --test scripts/__tests__/check-platform-boundaries.test.mjs`

Expected: FAIL because the checker does not exist.

- [ ] **Step 3: Implement the repository scanner**

The script walks source files and package manifests below `apps` and `packages`, reports every violation as `path:line message`, and exits 1 if any exist. Ignore `node_modules`, `dist`, `target`, generated Apple sources, fixtures explicitly owned by the checker tests, and lockfiles.

Expose:

```json
{
  "scripts": {
    "lint:platform-boundaries": "node scripts/check-platform-boundaries.mjs",
    "lint": "turbo run lint && pnpm lint:no-fnt && pnpm lint:platform-boundaries"
  }
}
```

- [ ] **Step 4: Verify the real repository**

Run: `node --test scripts/__tests__/check-platform-boundaries.test.mjs && pnpm lint:platform-boundaries`

Expected: tests pass and the real repository reports no violations.

- [ ] **Step 5: Run the complete repository gate**

Run: `pnpm lint && pnpm check-types && pnpm test && pnpm build`

Expected: all four commands exit 0.

- [ ] **Step 6: Commit**

```bash
git add scripts package.json .github
git commit -m "test(repo): enforce client platform boundaries"
```

---

### Task 9: Update architecture documentation and operational commands

**Files:**
- Modify: `README.md`
- Modify: `apps/web/README.md`
- Modify: `apps/native/README.md`
- Modify: `docs/plans/2026-07-19-client-platform-architecture-design.md`

**Interfaces:**
- Produces: one documented source tree, suffix matrix, package-creation rules, and verified developer commands.

- [ ] **Step 1: Document the final tree and ownership rules**

Document `apps/*` composition roots, `packages/client/product`, grouped tooling, app-owned dependencies, `ClientHost`, and why Tauri Rust stays in `apps/native/src-tauri`.

- [ ] **Step 2: Document the suffix matrix**

Include this precedence table:

| Target | Resolution order |
| --- | --- |
| Web | `.web` → shared |
| Tauri macOS | `.tauri.macos` → `.macos` → `.tauri` → `.native` → shared |
| Tauri iOS | `.tauri.ios` → `.ios` → `.tauri` → `.native` → shared |
| Future RN iOS | `.react-native.ios` → `.ios` → `.react-native` → `.native` → shared |

State that `.ios` expresses an OS-wide implementation while `.tauri.ios` expresses a Tauri-on-iOS implementation.

- [ ] **Step 3: Verify every documented command**

Run the documented web development/build/test commands and native macOS development/build/test commands. Validate the iOS TypeScript/Vite build locally; keep simulator/device verification explicitly manual.

- [ ] **Step 4: Final verification**

Run: `pnpm install --frozen-lockfile && pnpm lint && pnpm check-types && pnpm test && pnpm build`

Expected: all commands exit 0 from a clean checkout state.

- [ ] **Step 5: Commit**

```bash
git add README.md apps/web/README.md apps/native/README.md docs/plans/2026-07-19-client-platform-architecture-design.md
git commit -m "docs: document client platform architecture"
```

---

## Manual acceptance checklist

- Web opens the workspace picker, enters an editor workspace, imports/exports files, and uses the WASM renderer.
- macOS Tauri opens the same product from `apps/native/dist`, uses native file dialogs and the Metal renderer, and does not load `apps/web/dist`.
- iOS Tauri resolves `.tauri.ios` before `.ios`, `.tauri`, `.native`, and shared files.
- Browser pinch zoom remains accessible; Tauri webview page zoom remains locked.
- Leaving the editor clears the native Metal layer rectangle.
- `apps/web/package.json` and `packages/client/product/package.json` contain no `@tauri-apps/*` dependencies.
- A deliberate forbidden Tauri import in `packages/client/product` fails `pnpm lint:platform-boundaries`.
- Adding a future endpoint requires a composition root and target config, not a fork of the product tree.
