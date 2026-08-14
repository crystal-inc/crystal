import {
  findAllElements,
  isRetryableElementLookupError,
  readAccessibleName,
  selectorForSelectedMarker,
} from '../core/accessibility/element.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from '../core/wait.ts';
import { findCanvasRoot } from './canvas.ts';

export interface SelectionSnapshot {
  readonly names: readonly string[];
  readonly elementIds: readonly string[];
}

/**
 * How the product's accessibility mirror marks a selected scene node.
 *
 * The mirror never renders `aria-selected` on `role="img"`/`role="group"` scene
 * elements. The spatial mirror exposes its scene as a standards-valid
 * multiselectable tree, so the ONE black-box selection signal is the treeitem's
 * native `aria-selected` state (mapped to `XCUIElement.selected` by WebKit).
 * This is real accessible state — never the diagnostic-only `data-node-id`.
 */

async function readName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<string> {
  try {
    return await readAccessibleName(target, automationProfile, element);
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      error.message === 'Element is missing its accessible name'
    ) {
      throw new Error('A selected scene node is missing its accessible name');
    }
    throw error;
  }
}

async function observeSelectionSnapshot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WaitObservation<SelectionSnapshot>> {
  let root: WebdriverIO.Element;
  let marked: readonly WebdriverIO.Element[];
  try {
    root = await findCanvasRoot(target, automationProfile);
    marked = await findAllElements(
      root,
      selectorForSelectedMarker(target, automationProfile),
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }

  try {
    const selected = await Promise.all(
      marked.map(async (element) => ({
        name: await readName(target, automationProfile, element),
        elementId: element.elementId,
      })),
    );
    selected.sort(
      (left, right) =>
        left.name.localeCompare(right.name) ||
        left.elementId.localeCompare(right.elementId),
    );
    return observedValue(
      Object.freeze({
        names: Object.freeze(selected.map(({ name }) => name)),
        elementIds: Object.freeze(selected.map(({ elementId }) => elementId)),
      }),
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }
}

async function observeSelectedNames(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WaitObservation<readonly string[]>> {
  const snapshot = await observeSelectionSnapshot(target, automationProfile);
  return snapshot.kind === 'retryable'
    ? snapshot
    : observedValue(snapshot.value.names);
}

/**
 * The accessible names of the currently selected scene nodes, sorted. Retries only
 * transient stale/no-such-element observations (a mid-reconcile frame), never a
 * specific value — the scenario composes its own wait when it needs a settled set.
 */
export async function readSelectedNames(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<readonly string[]> {
  return waitUntilValue(
    () => observeSelectedNames(target, automationProfile),
    () => true,
    {
      description: 'canvas selection',
    },
  );
}

/**
 * Captures the currently selected accessible elements, including their driver
 * identities. Consumers can use it to wait for a selection-changing UI action
 * even when the old and new elements have the same accessible name.
 */
export async function readSelectionSnapshot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<SelectionSnapshot> {
  return waitUntilValue(
    () => observeSelectionSnapshot(target, automationProfile),
    () => true,
    { description: 'canvas selection snapshot' },
  );
}

function selectionChanged(
  previous: SelectionSnapshot,
  current: SelectionSnapshot,
): boolean {
  return (
    previous.elementIds.length !== current.elementIds.length ||
    previous.elementIds.some(
      (elementId, index) => elementId !== current.elementIds[index],
    )
  );
}

export async function waitForSelectionChange(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  previous: SelectionSnapshot,
): Promise<void> {
  await waitUntilValue(
    () => observeSelectionSnapshot(target, automationProfile),
    (current) => selectionChanged(previous, current),
    { description: 'canvas selection to change' },
  );
}

export async function waitForSelectedNames(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  expected: readonly string[],
): Promise<void> {
  const expectedNames = [...expected].sort();
  await waitUntilValue(
    () => observeSelectedNames(target, automationProfile),
    (actual) =>
      actual.length === expectedNames.length &&
      actual.every((name, index) => name === expectedNames[index]),
    {
      description: `canvas selection ${JSON.stringify(expectedNames)}`,
    },
  );
}
