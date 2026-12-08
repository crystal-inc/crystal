// Options every package's Vitest config shares, the way @repo/eslint-config and
// @repo/typescript-config share theirs. Plain JS so Node loads it without a build.

/** Budgets for shared, loaded CI runners, where Vitest's 5s default flakes. */
export const testTimeouts = { testTimeout: 20_000, hookTimeout: 30_000 };

/** A config's own `exclude` replaces Vitest's default, so it restates this. */
export const excludeVendor = ['**/node_modules/**', '**/dist/**'];

/** `*.types.test.ts` files are typecheck-only (.oneagent/rules/testing-conventions.md). */
export const typecheckOnlyTests = {
  exclude: [...excludeVendor, '__tests__/**/*.types.test.ts'],
  typecheck: { enabled: true, include: ['__tests__/**/*.types.test.ts'] },
};
