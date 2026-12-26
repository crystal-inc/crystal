// crystal — the design ⇄ code contract of any project, from the command line.
//
//   crystal init   [dir] [--run "<command>"]   map the program, write .crystal/
//   crystal check  [dir]                       who is ahead, and what to change in the code where the
//                                              design is; exits 1 when the two differ
//   crystal follow [dir]                       code → design
//   crystal connect [dir] [--stack "<stack>"]   design first: brief for the code (exit 1) until
//                                              it shows the design, then bind the design
//
// `--run` is the command that serves the program, with `{port}` for the port
// it should listen on (`vite --port {port} --strictPort`); it is kept in
// .crystal/crystal.json for the next commands and for CI.
//
// No command changes the source code of a project. `crystal apply` (design →
// code) is unfinished: it runs only with `--experimental`, and the usage does
// not name it.

import { resolve } from 'node:path';
import { createNodeHost } from './nodeHost';
import {
  applyProject,
  checkProject,
  connectProject,
  followProject,
  init,
  type Output,
} from './commands';
import {
  CONFIG_PATH,
  DEFAULT_VIEWPORT,
  readConfig,
  writeState,
  type ProjectConfig,
} from './project';

const USAGE = `usage: crystal <init|check|follow|connect> [dir] [--run "<command with {port}>"] [--stack "<stack>"]`;
const COMMANDS = ['init', 'check', 'apply', 'follow', 'connect'];
const EXPERIMENTAL = '--experimental';

/** Ctrl-C and its kin, with the exit code a shell expects of each. */
const INTERRUPTS = [
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const;

/**
 * The exit code of the first interrupt. The listeners stay on, so a repeated
 * Ctrl-C does not cut the clean-up short.
 */
function interrupted(): Promise<number> {
  return new Promise((resolve) => {
    for (const [signal, code] of INTERRUPTS)
      process.on(signal, () => resolve(code));
  });
}

/** `--name value` from the arguments, and the arguments without it. */
function option(
  args: readonly string[],
  name: string,
): { value: string | undefined; present: boolean; rest: string[] } {
  const at = args.indexOf(name);
  if (at < 0) return { value: undefined, present: false, rest: [...args] };
  return {
    value: args[at + 1],
    present: true,
    rest: args.filter((_, i) => i !== at && i !== at + 1),
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...args] = argv.filter((arg) => arg !== EXPERIMENTAL);
  const runOption = option(args, '--run');
  const stackOption = option(runOption.rest, '--stack');
  const run = runOption.value;
  const dir = resolve(stackOption.rest[0] ?? '.');
  if (
    !command ||
    !COMMANDS.includes(command) ||
    (runOption.present && !run) ||
    (stackOption.present && !stackOption.value)
  ) {
    process.stderr.write(USAGE + '\n');
    return 2;
  }

  if (command === 'apply' && !argv.includes(EXPERIMENTAL)) {
    process.stderr.write(
      'crystal does not change the code of a project. `crystal check` lists what to change in it, and where.\n',
    );
    return 2;
  }

  let config = await readConfig(dir);
  if (run) {
    config = { ...config, run } satisfies ProjectConfig;
    await writeState(dir, CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  }
  if (!config) {
    process.stderr.write(
      `No ${CONFIG_PATH} in ${dir}. Say how the project runs: crystal init --run "npm run dev -- --port {port}"\n`,
    );
    return 2;
  }

  const host = createNodeHost(dir, config);
  const step = (s: string) => process.stderr.write(`· ${s}\n`);
  const work = async (): Promise<number> => {
    const out: Output =
      command === 'init'
        ? await init(dir, host, config.viewport ?? DEFAULT_VIEWPORT, step)
        : command === 'check'
          ? await checkProject(dir, host)
          : command === 'apply'
            ? await applyProject(dir, host, step)
            : command === 'follow'
              ? await followProject(dir, host)
              : await connectProject(
                  dir,
                  host,
                  config.viewport ?? DEFAULT_VIEWPORT,
                  stackOption.value ?? 'the stack this project already uses',
                  step,
                );
    process.stdout.write(out.lines.join('\n') + '\n');
    return out.exitCode;
  };
  try {
    return await Promise.race([work(), interrupted()]);
  } finally {
    await host.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(2);
  },
);
