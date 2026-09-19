/**
 * Ambient `import.meta.env` shape, mirroring `@repo/renderer`'s own
 * `src/env.d.ts`. Global ambient declaration files only enter a `tsc`
 * program via that program's own "include" globs — never transitively
 * through another package's module graph — so `@repo/renderer`'s copy is
 * invisible here even though this package now type-checks
 * `RenderCoreCanvasEngine.ts` (which reads `import.meta.env.DEV`) while
 * resolving `RenderCoreHost` from `@repo/renderer`'s root barrel. Declaring
 * the identical shape locally satisfies that read without adding a `vite`
 * dependency this headless package has no other reason to carry.
 */
interface ImportMetaEnv {
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
