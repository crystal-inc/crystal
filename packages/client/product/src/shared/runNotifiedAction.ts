import { notify } from '@repo/ui-kit/feedback/notify';

/**
 * The outcome of a notified action, carrying whatever the action returned.
 *
 * A failure carries nothing: it has already been reported, so the caller's only
 * remaining decision is whether to run its follow-up.
 */
export type NotifiedActionResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false };

/**
 * Run one workspace action, report its failure to the user, and hand back what
 * it returned.
 *
 * Use this when the follow-up needs the command's ANSWER — selecting the Set a
 * duplicate just created, say. When the follow-up only needs to know whether to
 * run at all, `runNotifiedAction` is the same thing with the value dropped.
 *
 * Lives here rather than in a feature: it carries no domain of its own, and
 * "run an action, notify on failure" is a kind of thing, not a Tokens thing.
 *
 * `label` completes the sentence "Could not …", so pass a verb phrase:
 * `'delete Token'`, not `'Deletion'`.
 */
export async function runNotifiedActionForValue<T>(
  label: string,
  action: () => Promise<T>,
): Promise<NotifiedActionResult<T>> {
  try {
    return { ok: true, value: await action() };
  } catch {
    notify(`Could not ${label}`, { severity: 'error' });
    return { ok: false };
  }
}

/**
 * Run one workspace action and report its failure to the user.
 *
 * Any surface driving a canonical command needs the same "await it, and if it
 * rejects say so once" shape. Returning whether it succeeded lets a caller keep
 * its follow-up (close the rename input, clear the selection) on the success
 * path without re-catching.
 *
 * A plain function rather than a hook: it closes over nothing, so it is already
 * reference-stable, and a hook would confine it to components for no gain.
 */
export async function runNotifiedAction(
  label: string,
  action: () => Promise<unknown>,
): Promise<boolean> {
  return (await runNotifiedActionForValue(label, action)).ok;
}
