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
