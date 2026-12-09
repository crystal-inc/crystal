import { writeFileSync } from 'node:fs';

export const EMBEDDED_SESSION_MARKER_ENV =
  'CRYSTAL_TEST_LIVE_MACOS_EMBEDDED_SESSION_MARKER';
export const EMBEDDED_SESSION_MARKER_CONTENT = 'embedded-session-started\n';

type MarkerEnvironment = Readonly<Record<string, string | undefined>>;

export function writeEmbeddedSessionMarker(
  env: MarkerEnvironment = process.env,
): void {
  const markerPath = env[EMBEDDED_SESSION_MARKER_ENV];
  if (markerPath === undefined || markerPath.trim().length === 0) {
    throw new Error(
      `${EMBEDDED_SESSION_MARKER_ENV} must name the opt-in live test marker path`,
    );
  }
  writeFileSync(markerPath, EMBEDDED_SESSION_MARKER_CONTENT, {
    encoding: 'utf8',
    flag: 'wx',
  });
}
