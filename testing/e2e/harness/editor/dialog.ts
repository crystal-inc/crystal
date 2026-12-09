import { browser } from '@wdio/globals';

import {
  findAllElements,
  isRetryableElementLookupError,
} from '../core/accessibility/element.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import {
  createPropertyControl,
  type PropertyControl,
  type PropertyControlInput,
} from './properties.ts';

/**
 * One open dialog, addressed by the name it announces.
 *
 * It exists because a name is only unique in a place. The Token modal asks for
 * a `Width`, a `Font family` and a `Line height` while the inspector is showing
 * the selected node's `Width`, `Font family` and `Line height` — so a
 * document-scoped lookup cannot resolve either one, and the only way a spec
 * could dodge that was to keep the canvas selection empty while authoring. That
 * precondition is test mechanics living in a spec, and it rules out the whole
 * class of case where the point IS to re-author a Token while the node bound to
 * it stays selected.
 *
 * `property` returns the same {@link PropertyControl} `harness.editor.property`
 * returns, so a spec reads the same either way — only the place it looked
 * differs.
 */
export interface DialogHarness {
  /** The single control with this accessible name INSIDE this dialog. */
  property(name: string): Promise<PropertyControl>;
  /**
   * The controls of one named group inside this dialog — a `<fieldset>` named
   * by its `<legend>`, or a `role="group"` named by `aria-label`.
   *
   * For a form that shows one name twice at once: the Token editor offers a
   * `Color` TYPE and, for a composite, a `Color` FIELD of the value. Scoping to
   * the value's group says which one the case means.
   */
  group(name: string): Pick<DialogHarness, 'property'>;
  /** Wait until this dialog is on screen. */
  waitForOpen(): Promise<void>;
  /** Wait until this dialog is gone. */
  waitForClosed(): Promise<void>;
}

const DIALOG_SELECTOR = '[role="dialog"]';
const GROUP_SELECTOR = 'fieldset, [role="group"]';

/** A group's accessible name: its `aria-label`, else a fieldset's legend. */
async function readGroupName(element: WebdriverIO.Element): Promise<string> {
  const label = await element.getAttribute('aria-label');
  if (typeof label === 'string' && label.trim().length > 0) return label.trim();
  if ((await element.getTagName()).toLowerCase() !== 'fieldset') return '';
  const legends = await findAllElements<WebdriverIO.Element>(element, 'legend');
  const legend = legends[0];
  if (legend === undefined) return '';
  const text = await legend.getProperty('textContent');
  return typeof text === 'string' ? text.trim() : '';
}

/** One open dialog and the name it announces. */
interface OpenDialog {
  readonly element: WebdriverIO.Element;
  readonly title: string;
}

/**
 * Every lookup here is a CSS role query against the DOM, so this reads WAI-ARIA
 * directly rather than through a native accessibility bridge — which is what
 * `web-chromium` and `macos-embedded` observe. A profile reading the native tree
 * finds no `[role="dialog"]` at all, so it is told what is missing rather than
 * shown an empty document.
 */
function requireDomAccessibility(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): void {
  const adapter = accessibilityAdapterKey(target, automationProfile);
  if (adapter !== 'web-aria') {
    throw new Error(
      `Dialogs are observed through WAI-ARIA roles, which automation profile ${JSON.stringify(automationProfile.id)} does not expose (accessibility adapter ${JSON.stringify(adapter)})`,
    );
  }
}

/** Quote a value for an `[attr="…"]` selector. */
function escapeAttributeValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

/**
 * What the dialog is CALLED, by the first two steps of the accessible-name
 * algorithm — the only two a dialog in this app uses. `aria-labelledby` wins
 * (the Token modal points at its own `Edit Token` / `New Token` header), and
 * `aria-label` covers the ui-kit `Dialog`, which states its name inline. An id
 * list is joined in order, as the algorithm says.
 *
 * A dialog that names itself neither way reports an empty title, and so simply
 * never answers to one — which is the right outcome for the unnamed popovers
 * (the colour picker, `Popover`) that also carry `role="dialog"`.
 */
async function readDialogTitle(element: WebdriverIO.Element): Promise<string> {
  const labelledBy = await element.getAttribute('aria-labelledby');
  if (typeof labelledBy === 'string' && labelledBy.trim().length > 0) {
    const parts = await Promise.all(
      labelledBy
        .trim()
        .split(/\s+/)
        .map(async (id) => {
          const labels = await findAllElements<WebdriverIO.Element>(
            browser,
            `[id="${escapeAttributeValue(id)}"]`,
          );
          const texts = await Promise.all(
            labels.map(async (label) => (await label.getText()).trim()),
          );
          return texts.join(' ').trim();
        }),
    );
    return parts.filter((part) => part.length > 0).join(' ');
  }
  const label = await element.getAttribute('aria-label');
  return typeof label === 'string' ? label.trim() : '';
}

async function readOpenDialogs(): Promise<readonly OpenDialog[]> {
  const elements = await findAllElements<WebdriverIO.Element>(
    browser,
    DIALOG_SELECTOR,
  );
  const titles = await Promise.all(elements.map(readDialogTitle));
  return elements.map((element, index) =>
    Object.freeze({ element, title: titles[index] ?? '' }),
  );
}

/** How many times a stuck overlay is offered the user's own dismissal before
 *  the harness stops and names it. Nested surfaces are the reason it is more
 *  than one: a colour picker over a Token modal is two Escapes. */
const DISMISS_ATTEMPTS = 4;

/**
 * Leave no overlay standing.
 *
 * A scenario reset rebuilds the document, the selection and the viewport, but a
 * dialog is React state inside the panel that opened it and survives all three.
 * That is invisible while every case passes and ruinous the moment one does
 * not: a case that dies before its Save leaves its modal open, and the modal
 * then covers the layer rows the NEXT case clicks and offers a second control
 * for every field name it shares with the inspector. Measured on the macOS run:
 * one leaked `New Token` modal accounted for 36 unreachable controls and 35
 * ambiguous lookups — 71 failures with one cause.
 *
 * Escape is the user's own dismissal, so this closes surfaces the way the
 * product says they close rather than reaching past it. A surface that will not
 * go is reported BY NAME, because "something is still open" is the one fact
 * that makes the next failure legible.
 */
export async function dismissOpenOverlays(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  pressEscape: () => Promise<void>,
): Promise<void> {
  requireDomAccessibility(target, automationProfile);
  for (let attempt = 0; attempt < DISMISS_ATTEMPTS; attempt += 1) {
    const open = await readOpenDialogs();
    if (open.length === 0) return;
    await pressEscape();
  }
  const remaining = await readOpenDialogs();
  if (remaining.length === 0) return;
  throw new Error(
    `An earlier case left ${remaining.length} overlay(s) open that Escape does not close: ${JSON.stringify(
      remaining.map((dialog) => dialog.title || '<unnamed>'),
    )}`,
  );
}

export function createDialog(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PropertyControlInput,
  title: string,
): DialogHarness {
  if (title.trim().length === 0) {
    throw new Error('Dialog accessible name cannot be empty');
  }

  const openDialogs = async (): Promise<readonly OpenDialog[]> => {
    requireDomAccessibility(target, automationProfile);
    return readOpenDialogs();
  };

  const matching = (dialogs: readonly OpenDialog[]): readonly OpenDialog[] =>
    dialogs.filter((dialog) => dialog.title === title);

  /**
   * The one dialog with this name, re-resolved on every call. Two dialogs
   * answering to one name is a screen the test cannot mean and no amount of
   * waiting resolves it, so that is fatal; none yet is the ordinary case of
   * asking while the overlay is still mounting.
   */
  const resolve = (): Promise<WebdriverIO.Element> =>
    waitUntilValue(
      async () => {
        try {
          const dialogs = await openDialogs();
          const matches = matching(dialogs);
          if (matches.length > 1) {
            throw new Error(
              `Expected one open dialog named ${JSON.stringify(title)}, found ${matches.length}`,
            );
          }
          const match = matches[0];
          return match === undefined
            ? retryableObservation(
                new Error(
                  `Open dialogs are ${JSON.stringify(dialogs.map((dialog) => dialog.title))}, not ${JSON.stringify(title)}`,
                ),
              )
            : observedValue(match.element);
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      () => true,
      { description: `an open dialog named ${JSON.stringify(title)}` },
    );

  /** The one group with this name inside the dialog, re-resolved per read. */
  const resolveGroup =
    (groupName: string) => (): Promise<WebdriverIO.Element> =>
      waitUntilValue(
        async () => {
          try {
            const dialog = await resolve();
            const candidates = await findAllElements<WebdriverIO.Element>(
              dialog,
              GROUP_SELECTOR,
            );
            const names = await Promise.all(candidates.map(readGroupName));
            const matches = candidates.filter(
              (_, index) => names[index] === groupName,
            );
            if (matches.length > 1) {
              throw new Error(
                `Expected one group named ${JSON.stringify(groupName)} in dialog ${JSON.stringify(title)}, found ${matches.length}`,
              );
            }
            const match = matches[0];
            return match === undefined
              ? retryableObservation(
                  new Error(
                    `Dialog ${JSON.stringify(title)} has groups ${JSON.stringify(names)}, not ${JSON.stringify(groupName)}`,
                  ),
                )
              : observedValue(match);
          } catch (error: unknown) {
            if (isRetryableElementLookupError(error)) {
              return retryableObservation(error);
            }
            throw error;
          }
        },
        () => true,
        {
          description: `a group named ${JSON.stringify(groupName)} in dialog ${JSON.stringify(title)}`,
        },
      );

  return Object.freeze({
    group(groupName: string): Pick<DialogHarness, 'property'> {
      if (groupName.trim().length === 0) {
        throw new Error('Dialog group name cannot be empty');
      }
      return Object.freeze({
        async property(name: string): Promise<PropertyControl> {
          return createPropertyControl(
            target,
            automationProfile,
            input,
            name,
            resolveGroup(groupName),
          );
        },
      });
    },
    async property(name: string): Promise<PropertyControl> {
      // `resolve` is handed over as the SCOPE rather than called once here: the
      // modal re-renders as the form is typed into, and a control pinned to the
      // container as it looked at lookup time would go stale mid-edit.
      return createPropertyControl(
        target,
        automationProfile,
        input,
        name,
        resolve,
      );
    },
    async waitForOpen(): Promise<void> {
      await resolve();
    },
    async waitForClosed(): Promise<void> {
      await waitUntilValue(
        async () => {
          try {
            return observedValue(matching(await openDialogs()).length);
          } catch (error: unknown) {
            if (isRetryableElementLookupError(error)) {
              return retryableObservation(error);
            }
            throw error;
          }
        },
        (count) => count === 0,
        { description: `the ${JSON.stringify(title)} dialog to close` },
      );
    },
  });
}
