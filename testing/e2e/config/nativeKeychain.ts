import { execFile } from 'node:child_process';

/**
 * The Keychain entry the packaged app keeps its refresh token in: service = the app's bundle
 * identifier, account = this name (`tauri-plugin-crystal-credentials`, `keychain.rs`). The E2E
 * build runs under the worktree's persistent development identifier — the same one `native:dev`
 * uses — so a session a run left behind would still be in the developer's Keychain tomorrow.
 */
export const NATIVE_REFRESH_TOKEN_ACCOUNT = 'refresh-token';

/** `errSecItemNotFound`, as `/usr/bin/security` reports it through its exit status. */
const ITEM_NOT_FOUND_EXIT_CODE = 44;

export type SecurityCommand = (
  args: readonly string[],
) => Promise<Readonly<{ exitCode: number; stderr: string }>>;

const runSecurity: SecurityCommand = (args) =>
  new Promise((resolveRun) => {
    execFile('/usr/bin/security', [...args], (error, _stdout, stderr) => {
      const exitCode =
        error === null
          ? 0
          : typeof error.code === 'number'
            ? error.code
            : -1;
      resolveRun({ exitCode, stderr: String(stderr) });
    });
  });

function entryArgs(service: string): string[] {
  if (service.length === 0) {
    throw new Error('A Keychain service name is required to address the refresh token');
  }
  return ['-s', service, '-a', NATIVE_REFRESH_TOKEN_ACCOUNT];
}

function securityFailure(
  action: string,
  service: string,
  result: Readonly<{ exitCode: number; stderr: string }>,
): Error {
  return new Error(
    `Could not ${action} the E2E refresh token for ${service} (security exit ${result.exitCode}): ${result.stderr.trim()}`,
  );
}

/**
 * Deletes the app's refresh-token entry from outside the app. This is the launcher's backstop
 * around a run: the worker signs out through the product, which clears the entry through the
 * app's own `clear_refresh_token`, but a crashed app or a killed worker never gets that far. It
 * works on an item the app created — deleting needs no access to the secret — and never reads it.
 */
export async function forgetNativeRefreshToken(
  service: string,
  run: SecurityCommand = runSecurity,
): Promise<'removed' | 'absent'> {
  const args = entryArgs(service);
  const result = await run(['delete-generic-password', ...args]);
  if (result.exitCode === 0) return 'removed';
  if (result.exitCode === ITEM_NOT_FOUND_EXIT_CODE) return 'absent';
  throw securityFailure('delete', service, result);
}

/** Whether the entry exists — attributes only, the secret is never read. */
export async function nativeRefreshTokenExists(
  service: string,
  run: SecurityCommand = runSecurity,
): Promise<boolean> {
  const args = entryArgs(service);
  const result = await run(['find-generic-password', ...args]);
  if (result.exitCode === 0) return true;
  if (result.exitCode === ITEM_NOT_FOUND_EXIT_CODE) return false;
  throw securityFailure('look up', service, result);
}
