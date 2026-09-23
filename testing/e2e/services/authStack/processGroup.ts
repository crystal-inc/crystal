/**
 * Ties a detached process group to this process's lifetime.
 *
 * The API server runs detached so `stop()` can signal its whole group (tsx runs the real server
 * as a child of its own). The price is that it no longer dies with the WDIO launcher: Ctrl-C
 * makes WDIO shut its runner down and `process.exit()` WITHOUT running onComplete, which
 * orphaned a server still holding the API port — the next run then refused to start. The
 * containers do not need this, the testcontainers reaper removes them; the server process
 * has no such reaper.
 *
 * `exit` handlers must be synchronous, so the guard SIGKILLs rather than waiting for a drain;
 * an ordinary `stop()` disarms it first and keeps the graceful SIGTERM path.
 */
export function killProcessGroupOnExit(pid: number): () => void {
  const kill = (): void => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // the group has already gone
    }
  };
  process.once('exit', kill);
  return () => {
    process.off('exit', kill);
  };
}
