# desktop

Electron wrapper for the web app. Uses `electron-vite` for builds. No custom logic — renders `apps/web` in a native window.

## Development

```bash
pnpm desktop:dev    # from monorepo root
pnpm dev            # from this directory
```

## Build

```bash
pnpm build:mac
pnpm build:win
pnpm build:linux
```
