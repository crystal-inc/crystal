# Host-only Platform Suffixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce client module resolution to the current hosts only: `.web` then shared for web and `.tauri` then shared for every Tauri target.

**Architecture:** Give the native composition root one fixed Tauri target and keep operating-system selection in the Tauri CLI and Rust compilation target. The platform resolver accepts only a host and TypeScript/Vite use identical host-only precedence. Other suffix-like filenames have no platform semantics and are not policed by repository checks.

**Tech Stack:** TypeScript 5.9, Vite 8, Vitest 3, Node test runner, pnpm 9.

---

## File map

- `packages/tooling/platform-resolution/src/index.ts`: canonical host-only resolver.
- `apps/native/vite.config.ts`, `apps/native/vitest.config.ts`: resolve the fixed Tauri suffix order.
- `apps/native/tsconfig.app.json`: the single native frontend TypeScript configuration.
- `packages/client/product/src/platform/probe*`, `apps/{web,native}/__tests__/platform-resolution.test.ts`: end-to-end precedence proof.
- `scripts/check-platform-boundaries.mjs` and fixtures: dependency/runtime boundaries without filename policing.
- `README.md`, `apps/native/README.md`, architecture docs: contributor contract.

### Task 1: Simplify resolver and endpoint resolution

**Files:**
- Modify: `packages/tooling/platform-resolution/__tests__/index.test.ts`
- Modify: `packages/tooling/platform-resolution/src/index.ts`
- Modify: `apps/native/vite.config.ts`
- Modify: `apps/native/vitest.config.ts`
- Modify: `apps/native/tsconfig.app.json`
- Delete: `apps/native/tsconfig.macos.json`
- Delete: `apps/native/tsconfig.ios.json`
- Modify: `apps/native/__tests__/platform-resolution.test.ts`
- Delete: `packages/client/product/src/platform/probe.tauri.ios.ts`

- [ ] **Step 1: Write host-only resolver expectations**

Change resolver tests to assert:

```ts
expect(moduleSuffixes({ host: 'web' })).toEqual(['.web', '']);
expect(moduleSuffixes({ host: 'tauri' })).toEqual(['.tauri', '']);
expect(viteExtensions({ host: 'tauri' }).slice(0, 4)).toEqual([
  '.tauri.tsx', '.tauri.ts', '.tauri.jsx', '.tauri.js',
]);
```

Remove OS and React Native cases.

- [ ] **Step 2: Run the resolver test and verify RED**

Run: `pnpm --filter @repo/platform-resolution test`

Expected: FAIL because the implementation still requires an OS for Tauri and returns OS/native suffixes.

- [ ] **Step 3: Implement the minimal resolver**

Define:

```ts
export type PlatformTarget = { host: 'web' | 'tauri' };

export function moduleSuffixes(target: PlatformTarget): string[] {
  return target.host === 'web' ? ['.web', ''] : ['.tauri', ''];
}
```

Keep `viteExtensions` as the source-extension expansion over `moduleSuffixes`.

- [ ] **Step 4: Use one native frontend configuration**

In native Vite and Vitest config, use a fixed `{ host: 'tauri' }` target. The native application TypeScript config must use:

```json
"moduleSuffixes": [".tauri", ""]
```

In Vitest, expect `tauri`. Delete the iOS-only probe so every native run resolves `probe.tauri.ts`. Delete the per-OS TypeScript configs because the Tauri/Rust target—not JavaScript module resolution—selects macOS or iOS.

- [ ] **Step 5: Verify both Tauri targets and web**

Run:

```bash
pnpm --filter @repo/platform-resolution test
pnpm --filter web test -- platform-resolution
pnpm --filter native test:macos -- platform-resolution
pnpm --filter web check-types
pnpm --filter native check-types:macos
```

Expected: all focused commands exit 0 and both native probes resolve `tauri`.

- [ ] **Step 6: Commit**

```bash
git add packages/tooling/platform-resolution/src/index.ts packages/tooling/platform-resolution/__tests__/index.test.ts \
  apps/native/vite.config.ts apps/native/vitest.config.ts apps/native/tsconfig.app.json \
  apps/native/tsconfig.macos.json apps/native/tsconfig.ios.json \
  apps/native/__tests__/platform-resolution.test.ts \
  packages/client/product/src/platform/probe.tauri.ios.ts
git diff --cached -- .private/glaze-ai
git commit -m "refactor(client): use host-only platform suffixes"
```

### Task 2: Remove filename policing and document the reduced contract

**Files:**
- Modify: `scripts/check-platform-boundaries.mjs`
- Modify: `scripts/__tests__/check-platform-boundaries.test.mjs`
- Modify: `scripts/__tests__/fixtures/check-platform-boundaries/valid/**`
- Modify: `scripts/__tests__/fixtures/check-platform-boundaries/platform-policy/**`
- Modify: `README.md`
- Modify: `apps/native/README.md`
- Modify: `docs/plans/2026-07-19-client-platform-architecture-design.md`
- Modify: `docs/superpowers/plans/2026-07-19-client-platform-refactor.md`

- [ ] **Step 1: Prove suffix-like filenames are ordinary**

Keep representative `.native`, `.ios`, `.macos`, `.tauri.ios`, `.tauri.macos`, and `.react-native` filenames in the passing `valid` fixture, add an arbitrary `.desktop` filename there, and rename the valid-fixture test to state that suffix-like filenames are ordinary. Keep detector tokens in the rejected policy fixture so the tests prove filename acceptance does not weaken runtime-detection rules.

- [ ] **Step 2: Run boundary tests and verify RED**

Run: `node --test scripts/__tests__/check-platform-boundaries.test.mjs`

Expected: FAIL because the checker still rejects suffix-like filenames.

- [ ] **Step 3: Remove suffix-name policy from the checker**

Delete `DOCUMENTED_SUFFIXES`, platform-suffix start classification, and undocumented-suffix diagnostics. Preserve Tauri dependency ownership, package/app import direction, grouping-directory, symlink, malformed-manifest, and runtime-detector checks unchanged. The checker must not infer intent from a filename.

- [ ] **Step 4: Rewrite documentation as the final contract**

Document only:

| Target | Resolution order |
| --- | --- |
| Web | `.web` → shared |
| Tauri macOS and iOS | `.tauri` → shared |

Document `.web` and `.tauri` as the only names with resolution semantics. Do not describe other names as removed, legacy, invalid, or forbidden; they are ordinary filenames. Document macOS and iOS as Tauri CLI/Rust targets sharing one JavaScript frontend configuration.

- [ ] **Step 5: Run final focused verification**

Run:

```bash
pnpm --filter @repo/platform-resolution test
node --test scripts/__tests__/check-platform-boundaries.test.mjs
pnpm lint:platform-boundaries
pnpm lint
git diff --check
```

Expected: resolver tests, all boundary fixtures, lint, and diff check pass.

- [ ] **Step 6: Commit and update the existing PR branch**

```bash
git add scripts/check-platform-boundaries.mjs scripts/__tests__/check-platform-boundaries.test.mjs \
  scripts/__tests__/fixtures/check-platform-boundaries/platform-policy \
  scripts/__tests__/fixtures/check-platform-boundaries/valid \
  README.md apps/native/README.md docs/plans/2026-07-19-client-platform-architecture-design.md \
  docs/superpowers/plans/2026-07-19-client-platform-refactor.md
git diff --cached -- .private/glaze-ai
git status --short
git commit -m "docs: document host-only platform suffixes"
git push origin codex/client-platform-architecture
```

Do not stage or commit `.private/glaze-ai`.
