// Types for scripts/dev-stack.js, so TypeScript configs can import the plain-node module.
export type DevStackMode = 'native' | 'web';

export interface DevStack {
  readonly slot: number;
  readonly apiPort: number;
  readonly apiOrigin: string;
  readonly nativePort: number;
  readonly nativeOrigin: string;
  readonly webPort: number;
  readonly webOrigin: string;
  readonly nativeAuthScheme: string;
  readonly nativeAppName: string;
}

type Env = Readonly<Record<string, string | undefined>>;

export const DEV_STACK_ENV: 'CRYSTAL_DEV_STACK';
export const MAX_DEV_SLOT: number;
export const DEV_STACK_MODES: readonly DevStackMode[];

export function devStack(slot: number): DevStack;
export function frontendPort(stack: DevStack, mode: DevStackMode): number;
export function frontendOrigin(stack: DevStack, mode: DevStackMode): string;
export function nativeDevIdentifier(
  stack: DevStack,
  canonicalIdentifier: string,
): string;
export function devStackEnv(
  stack: DevStack,
): Record<'CRYSTAL_DEV_STACK', string>;
export function currentDevStack(env?: Env): DevStack;
export function requireFreePort(port: number): Promise<void>;
export function findFreeSlot(
  mode: DevStackMode,
  isFree?: (port: number) => Promise<boolean>,
): Promise<DevStack>;
export function resolveLauncherStack(
  mode: DevStackMode,
  slot: number | undefined,
): Promise<DevStack>;
export function describeDevStack(stack: DevStack, mode: DevStackMode): string;
export function serverEnv(
  stack: DevStack,
  mode: DevStackMode,
  env?: Env,
): Record<string, string>;
export function shellExports(values: Readonly<Record<string, string>>): string;
export function parseSlotArgument(args: readonly string[]): number | undefined;
export function runCli(argv: readonly string[], env?: Env): string;
