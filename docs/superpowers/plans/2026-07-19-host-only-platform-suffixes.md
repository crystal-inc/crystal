# Host-only Platform Suffixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce client module resolution to the current hosts only: `.web` then shared for web and `.tauri` then shared for every Tauri target.

**Architecture:** Keep operating-system selection in explicit Tauri CLI modes and native host configuration, but remove it from the module resolver. The platform resolver accepts only a host, TypeScript/Vite use identical host-only precedence, and repository checks reject every removed or speculative suffix.

**Tech Stack:** TypeScript 5.9, Vite 8, Vitest 3, Node test runner, pnpm 9.

---

## File map

- `packages/tooling/platform-resolution/src/index.ts`: canonical host-only resolver.
- `apps/native/vite.config.ts`, `apps/native/vitest.config.ts`: validate Tauri CLI modes while resolving the same Tauri suffix order.
- `apps/native/tsconfig.{macos,ios}.json`: identical TypeScript suffix order for both builds.
- `packages/client/product/src/platform/probe*`, `apps/{web,native}/__tests__/platform-resolution.test.ts`: end-to-end precedence proof.
- `scripts/check-platform-boundaries.mjs` and fixtures: accepted suffix policy.
- `README.md`, `apps/native/README.md`, architecture docs: contributor contract.

### Task 1: Simplify resolver and endpoint resolution

**Files:**
- Modify: `packages/tooling/platform-resolution/__tests__/index.test.ts`
- Modify: `packages/tooling/platform-resolution/src/index.ts`
- Modify: `apps/native/vite.config.ts`
- Modify: `apps/native/vitest.config.ts`
- Modify: `apps/native/tsconfig.macos.json`
- Modify: `apps/native/tsconfig.ios.json`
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

- [ ] **Step 4: Decouple build mode validation from suffix resolution**

In native Vite config, validate `tauri-(macos|ios|windows|linux|android)` modes but return `{ host: 'tauri' }` for module resolution. Both native TypeScript configs must use:

```json
"moduleSuffixes": [".tauri", ""]
```

In Vitest, expect `tauri` for both macOS and iOS modes. Delete the iOS-only probe so both modes resolve `probe.tauri.ts`.

- [ ] **Step 5: Verify both Tauri targets and web**

Run:

```bash
pnpm --filter @repo/platform-resolution test
pnpm --filter web test -- platform-resolution
pnpm --filter native test:macos -- platform-resolution
pnpm --filter native test:ios -- platform-resolution
pnpm --filter web check-types
pnpm --filter native check-types:macos
pnpm --filter native check-types:ios
```

Expected: all focused commands exit 0 and both native probes resolve `tauri`.

- [ ] **Step 6: Commit**

```bash
git add packages/tooling/platform-resolution/src/index.ts packages/tooling/platform-resolution/__tests__/index.test.ts \
  apps/native/vite.config.ts apps/native/vitest.config.ts apps/native/tsconfig.macos.json \
  apps/native/tsconfig.ios.json apps/native/__tests__/platform-resolution.test.ts \
  packages/client/product/src/platform/probe.tauri.ios.ts
git diff --cached -- .private/glaze-ai
git commit -m "refactor(client): use host-only platform suffixes"
```

### Task 2: Enforce and document the reduced contract

**Files:**
- Modify: `scripts/check-platform-boundaries.mjs`
- Modify: `scripts/__tests__/check-platform-boundaries.test.mjs`
- Modify/Delete: `scripts/__tests__/fixtures/check-platform-boundaries/valid/**`
- Modify: `scripts/__tests__/fixtures/check-platform-boundaries/platform-policy/**`
- Modify: `README.md`
- Modify: `apps/native/README.md`
- Modify: `docs/plans/2026-07-19-client-platform-architecture-design.md`
- Modify: `docs/superpowers/plans/2026-07-19-client-platform-refactor.md`

- [ ] **Step 1: Make removed suffixes fail the boundary fixture**

Keep only `.web` and `.tauri` in the valid fixture. Add representative `.native`, `.ios`, `.macos`, `.tauri.ios`, `.tauri.macos`, and `.react-native` files to the rejected policy fixture, with exact expected diagnostics.

- [ ] **Step 2: Run boundary tests and verify RED**

Run: `node --test scripts/__tests__/check-platform-boundaries.test.mjs`

Expected: FAIL because the checker still documents and accepts the removed suffixes.

- [ ] **Step 3: Reduce the checker policy**

Set `DOCUMENTED_SUFFIXES` to only `.tauri` and `.web`. Add a separate removed/known platform-start set containing `native`, `ios`, `macos`, `android`, `windows`, `linux`, and `react`; union it with documented starts and existing undocumented platform tokens when building `PLATFORM_SUFFIX_STARTS`. The `react` start is required because `react-native` is split at the first punctuation boundary. Preserve Tauri dependency ownership and runtime-detector checks. Assert exact diagnostics for every removed suffix listed in Step 1 so none can silently become ordinary filename text.

- [ ] **Step 4: Rewrite documentation as the final contract**

Document only:

| Target | Resolution order |
| --- | --- |
| Web | `.web` → shared |
| Tauri macOS and iOS | `.tauri` → shared |

Remove OS/native/React Native suffix examples and future-target promises. Retain `tauri-macos` and `tauri-ios` only as explicit build-mode names.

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
  scripts/__tests__/fixtures/check-platform-boundaries/valid \
  scripts/__tests__/fixtures/check-platform-boundaries/platform-policy \
  README.md apps/native/README.md docs/plans/2026-07-19-client-platform-architecture-design.md \
  docs/superpowers/plans/2026-07-19-client-platform-refactor.md
git diff --cached -- .private/glaze-ai
git status --short
git commit -m "docs: document host-only platform suffixes"
git push origin codex/client-platform-architecture
```

Do not stage or commit `.private/glaze-ai`.
