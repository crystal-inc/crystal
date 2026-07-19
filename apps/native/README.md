# apps/native

The independent Tauri composition root for Glaze on macOS, iOS, and future Tauri targets. It installs the native `ClientHost` before rendering the shared `@repo/product` `ProductApp`.

## Ownership

`src/host/createNativeHost.ts` owns Tauri navigation/history, native file saves, native renderer transport, and viewport policy. All `@tauri-apps/*` JavaScript dependencies and imports belong to this application, never to the shared product or web app.

`src-tauri/` is the remaining native Rust application. It owns Tauri commands, native renderer integration, plugin services, and Apple-specific integration. It is built and run by the Tauri CLI; it is not a shared package.

## Explicit targets and suffixes

Native frontend targets are explicit CLI modes:

```text
tauri-macos
tauri-ios
```

There is no platform environment variable and no runtime detection. The Vite resolver uses the selected mode to resolve modules in this order:

```text
macOS: feature.tauri.macos.tsx → feature.macos.tsx → feature.tauri.tsx
       → feature.native.tsx → feature.tsx
iOS:   feature.tauri.ios.tsx → feature.ios.tsx → feature.tauri.tsx
       → feature.native.tsx → feature.tsx
```

Use suffixes for truly different native behavior or presentation. For the same product capability, keep the product shared and inject the platform adapter through `ClientHost`.

## Commands

From the repository root:

```bash
pnpm native:dev
pnpm native:ios
pnpm native:build:macos
pnpm native:build:ios
```

Endpoint commands:

```bash
pnpm --filter native dev:macos
pnpm --filter native dev:ios
pnpm --filter native dev:native
pnpm --filter native dev:ios:tauri
pnpm --filter native build:macos
pnpm --filter native build:ios
pnpm --filter native test:macos
pnpm --filter native test:ios
pnpm --filter native check-types:macos
pnpm --filter native check-types:ios
```
