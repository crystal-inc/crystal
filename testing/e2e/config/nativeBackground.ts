/**
 * How a macOS embedded run treats the user's desktop. By default the app is
 * activated and brought to the front, as a person would open it. With
 * `CRYSTAL_E2E_BACKGROUND=1` it stays behind the user's windows, out of the
 * Dock and the app switcher, and never takes focus; its input reaches the
 * WebView in process. `CRYSTAL_E2E_VOLATILE_SESSION=1` additionally keeps the
 * session in memory instead of the Keychain, and only in background mode.
 */
export interface NativeBackgroundMode {
  readonly background: boolean;
  readonly volatileSession: boolean;
}

export function nativeBackgroundMode(
  env: Readonly<Record<string, string | undefined>> = process.env,
): NativeBackgroundMode {
  const background = env.CRYSTAL_E2E_BACKGROUND === '1';
  return {
    background,
    volatileSession: background && env.CRYSTAL_E2E_VOLATILE_SESSION === '1',
  };
}
