import { windowsInvocation } from '../../../../scripts/pnpm-invocation.ts';
import { catalogArchitecture } from './nodeRuntime.ts';

/** Validate explicit staging targets before they become filesystem paths. */
export function desktopHelperTarget(platform: string, arch: string) {
  if (
    (platform !== 'win32' && platform !== 'linux') ||
    (arch !== 'x64' && arch !== 'arm64')
  )
    throw new Error(`Unsupported desktop target: ${platform}-${arch}`);
  return { platform, arch } as const;
}

/** Use the same target for Cargo metadata and the bundle that ships its notices. */
export function desktopTarget(): string | undefined {
  const { platform, arch } = process;
  if (platform !== 'win32' && platform !== 'linux') return undefined;
  const cpu = catalogArchitecture(desktopHelperTarget(platform, arch).arch);
  return platform === 'win32'
    ? `${cpu}-pc-windows-msvc`
    : `${cpu}-unknown-linux-gnu`;
}

/** Node cannot spawn a pnpm.cmd shim directly. Keep each argument separate,
 * including the Tauri JSON configuration and paths containing spaces. */
export function buildInvocation(command: string, args: readonly string[]) {
  return process.platform === 'win32'
    ? windowsInvocation(command, args, process.env)
    : { executable: command, args };
}
