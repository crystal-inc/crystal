export type PlatformTarget =
  | { host: 'web' }
  | { host: 'tauri' };

const SOURCE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.mts', '.json'] as const;

export function moduleSuffixes(target: PlatformTarget): string[] {
  return [`.${target.host}`, ''];
}

export function viteExtensions(target: PlatformTarget): string[] {
  return moduleSuffixes(target).flatMap((suffix) =>
    SOURCE_EXTENSIONS.map((extension) => `${suffix}${extension}`),
  );
}
