export type PlatformTarget = { host: 'web' } | { host: 'tauri' };

const SOURCE_EXTENSIONS = [
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.mjs',
  '.mts',
  '.json',
] as const;

export function moduleSuffixes(target: PlatformTarget): string[] {
  return [`.${target.host}`, ''];
}

export function viteExtensions(target: PlatformTarget): string[] {
  return moduleSuffixes(target).flatMap((suffix) =>
    SOURCE_EXTENSIONS.map((extension) => `${suffix}${extension}`),
  );
}

/**
 * Publish the E2E build kind as a statically-replaced boolean.
 *
 * Product code branches on `import.meta.env.VITE_E2E === 'true'`, which folds to
 * a constant at build time so the bundler drops E2E-only dynamic imports from
 * every normal bundle. Each application would otherwise inline its own copy of
 * this, and the two would drift.
 */
export function e2eBuildFlagPlugin(): {
  name: string;
  config: (
    config: unknown,
    env: { mode: string },
  ) => {
    define: Record<string, string>;
  };
} {
  return {
    name: 'crystal:e2e-build-flag',
    config: (_config, { mode }) => ({
      define: {
        'import.meta.env.VITE_E2E': JSON.stringify(
          mode === 'e2e' ? 'true' : 'false',
        ),
      },
    }),
  };
}
