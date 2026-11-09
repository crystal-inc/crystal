import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
/** No shell, no raw stderr in diagnostics (commands may handle private data). */
export async function command(
  program,
  args,
  {
    outputFile,
    inputFile,
    cwd,
    timeout = 120000,
    signal,
    env = process.env,
    guard,
  } = {},
) {
  const input = inputFile ? openSync(inputFile, 'r') : 'ignore';
  const output = outputFile ? openSync(outputFile, 'w', 0o600) : 'pipe';
  try {
    guard?.();
    return await new Promise((resolve, reject) => {
      let stdout = '',
        bytes = 0,
        failure;
      const child = spawn(program, args, {
        cwd,
        stdio: [input, output, 'pipe'],
        timeout,
        signal,
        env,
      });
      const monitor = guard
        ? setInterval(() => {
            try {
              guard();
            } catch (error) {
              failure ??= error;
              child.kill('SIGTERM');
            }
          }, 250)
        : null;
      monitor?.unref();
      child.stdout?.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) {
          failure ??= Error(`${program}: excessive command output`);
          child.kill('SIGTERM');
        } else stdout += chunk.toString();
      });
      child.stderr.on('data', () => {});
      child.once('error', () => {
        failure ??= Error(`Cannot run ${program} ${args[0] ?? ''}`);
      });
      child.once('close', (code, signal) => {
        if (monitor) clearInterval(monitor);
        if (failure) reject(failure);
        else resolve({ code: signal ? -1 : code, stdout });
      });
    });
  } finally {
    if (typeof input === 'number') closeSync(input);
    if (typeof output === 'number') closeSync(output);
  }
}
