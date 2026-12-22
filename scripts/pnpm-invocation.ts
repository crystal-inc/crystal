import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';

/** Resolve the Node CLI or standalone executable provided by pnpm. */
export function pnpmInvocation(
  entryPoint: string,
  args: readonly string[],
  execPath = process.execPath,
): { executable: string; args: readonly string[] } {
  return /\.[cm]?js$/i.test(entryPoint)
    ? { executable: execPath, args: [entryPoint, ...args] }
    : { executable: entryPoint, args };
}

/** Resolve pnpm without a cmd.exe trampoline that could reinterpret arguments. */
export function windowsInvocation(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): ReturnType<typeof pnpmInvocation> {
  if (command !== 'pnpm') return { executable: command, args };

  const entryPoint = env.npm_execpath ?? '';
  const invocation = pnpmInvocation(entryPoint, args);
  if (
    !isAbsolute(entryPoint) ||
    !/\.exe$/i.test(invocation.executable) ||
    !statSync(entryPoint, { throwIfNoEntry: false })?.isFile()
  ) {
    throw new Error(
      'Start the desktop command through pnpm on Windows so npm_execpath points to its Node CLI or standalone executable.',
    );
  }
  return invocation;
}
