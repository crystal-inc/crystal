/**
 * Whether a key belongs to a ui-kit `Select` rather than to the table row or
 * cell that contains it: everything inside its open (portalled) list — Escape
 * closes only the list, Enter picks — anything on its trigger while the list
 * is open, and Enter / Space on the closed trigger, which open it. Escape and
 * Tab on the CLOSED trigger stay the container's.
 *
 * A container that handles Enter / Escape itself must return early when this
 * holds; preventing the default there cancels the trigger's native click.
 */
export function selectOwnsKey(target: EventTarget, key: string): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[role="listbox"]')) return true;
  const trigger = target.closest('[role="combobox"]');
  if (trigger === null) return false;
  if (trigger.getAttribute('aria-expanded') === 'true') return true;
  return key === 'Enter' || key === ' ';
}
