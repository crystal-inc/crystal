import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';
import { nativeDevServer, nativePlatformTarget } from '../vite.config';

declare const __NATIVE_PLATFORM_PROBE__: 'tauri';

describe('native platform resolution', () => {
  it('uses one Tauri target for every native operating system', () => {
    expect(nativePlatformTarget).toEqual({ host: 'tauri' });
  });

  it('keeps the fixed Vite port synchronized with the Tauri dev URL', () => {
    const tauriConfig = JSON.parse(
      readFileSync(join(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'),
    ) as { build: { devUrl: string } };

    expect(nativeDevServer).toEqual({
      host: 'localhost',
      port: 5172,
      strictPort: true,
    });
    expect(tauriConfig.build.devUrl).toBe(
      `http://${nativeDevServer.host}:${nativeDevServer.port}`,
    );
  });

  it('allows the 48px webview titlebar to start native window dragging', () => {
    const capability = JSON.parse(
      readFileSync(join(process.cwd(), 'src-tauri/capabilities/default.json'), 'utf8'),
    ) as { permissions: string[] };

    expect(capability.permissions).toContain('core:window:allow-start-dragging');
  });

  it('selects the target-specific probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe(__NATIVE_PLATFORM_PROBE__);
  });
});
