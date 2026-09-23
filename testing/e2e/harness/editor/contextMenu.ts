import { browser } from '@wdio/globals';

import {
  findAllElements,
  isRetryableElementLookupError,
} from '../core/accessibility/element.ts';
import type { ControlElement } from '../core/input/controlActivation.ts';
import type { Input } from '../core/input/input.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from '../core/wait.ts';

/**
 * Opening a context menu and choosing something out of it — input and lookup,
 * which is what the harness is for. It says nothing about WHAT any entry does,
 * so layers, pages, Token Sets and Tokens all drive the same object.
 */
export interface ContextMenuHarness {
  /**
   * Right-click the given control and wait until its menu is on screen.
   *
   * A CONTROL rather than a rectangle. The two differ exactly when the control
   * is inside something that scrolls: a rect measured a moment earlier is a
   * promise about where the control WAS, and pressing it asks nothing about
   * what is there now. Measured on the Tokens panel, a chip eight type-groups
   * down reported `y = 1056` in a 720-tall viewport — the press went past the
   * bottom of the window and the only symptom was a menu that never opened.
   * `rightClickControl` scrolls the control into reach and settles on the point
   * being the control's own, so a control that cannot be reached is reported as
   * ITSELF, naming whatever is painted over it.
   */
  openOn(control: ControlElement): Promise<void>;
  /** Top-level item labels currently offered, in visual order. Submenu triggers appear by their own label. */
  itemLabels(): Promise<readonly string[]>;
  /** Item labels inside the named submenu trigger, in visual order. Opens it if needed. */
  submenuLabels(trigger: string): Promise<readonly string[]>;
  /** Activate a menu path: ['Fill'] for a flat item, ['Sizing', 'Width'] through a submenu. */
  select(path: readonly string[]): Promise<void>;
  /** Close without choosing anything. */
  dismiss(): Promise<void>;
}

export type ContextMenuInput = Pick<
  Input,
  'clickControl' | 'keyboard' | 'rightClickControl'
>;

const MENU_PANEL_SELECTOR = '[role="menu"]';
const MENU_ROW_SELECTOR = '[role="menuitem"]';
/**
 * A row that OWNS an open submenu. `aria-controls` is published only while that
 * submenu is open, which is what makes the pair below decidable.
 */
const OPEN_SUBMENU_TRIGGER_SELECTOR =
  '[role="menuitem"][aria-haspopup="menu"][aria-expanded="true"]';
const SUBMENU_HASPOPUP = 'menu';

/**
 * How many nested levels {@link ContextMenuHarness.dismiss} unwinds. Escape
 * closes the innermost open level, so a menu two submenus deep needs three
 * presses; the bound only stops an unclosable menu from looping forever.
 */
const MAX_MENU_DEPTH = 8;

/** One open menu panel: the element plus the id a trigger points at. */
interface MenuPanel {
  readonly element: WebdriverIO.Element;
  readonly id: string;
}

/** One row of a menu, by the label a reader sees on it. */
interface MenuRow {
  readonly element: WebdriverIO.Element;
  readonly label: string;
}

function requireVisibleName(value: string, subject: string): void {
  if (value.trim().length === 0) {
    throw new Error(`Context menu ${subject} cannot be empty`);
  }
}

/**
 * Every lookup below is a CSS role query against the DOM, so this reads a
 * WAI-ARIA menu directly rather than through a native accessibility bridge —
 * which is precisely what `web-chromium` and `macos-embedded` observe. A
 * profile that observes the native tree instead would find no `[role="menu"]`
 * at all, so it is told what is missing rather than shown an empty menu.
 */
function requireDomAccessibility(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): void {
  const adapter = accessibilityAdapterKey(target, automationProfile);
  if (adapter !== 'web-aria') {
    throw new Error(
      `Context menus are observed through WAI-ARIA roles, which automation profile ${JSON.stringify(automationProfile.id)} does not expose (accessibility adapter ${JSON.stringify(adapter)})`,
    );
  }
}

async function readMenuPanels(): Promise<readonly MenuPanel[]> {
  const elements = await findAllElements<WebdriverIO.Element>(
    browser,
    MENU_PANEL_SELECTOR,
  );
  const ids: Array<string | null> = [];
  for (const element of elements) {
    ids.push(await element.getAttribute('id'));
  }
  return elements.map((element, index) => {
    const id = ids[index];
    return Object.freeze({
      element,
      id: typeof id === 'string' ? id : '',
    });
  });
}

/** The panels currently owned by an expanded submenu trigger. */
async function readSubmenuPanelIds(): Promise<ReadonlySet<string>> {
  const triggers = await findAllElements<WebdriverIO.Element>(
    browser,
    OPEN_SUBMENU_TRIGGER_SELECTOR,
  );
  const owned: Array<string | null> = [];
  for (const trigger of triggers) {
    owned.push(await trigger.getAttribute('aria-controls'));
  }
  return new Set(
    owned.filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    ),
  );
}

/**
 * The rows of one panel, in document order — which for a menu laid out as a
 * column is the order a reader scans them in.
 *
 * A submenu is portalled to the document body rather than nested inside the
 * panel that opened it, so a panel's descendants are exactly its OWN rows and
 * never a submenu's.
 *
 * The label follows the row's DOM accessibility contract. WebKit's WebDriver
 * currently reports `getComputedLabel()` as the raw text content here, which
 * incorrectly includes descendants explicitly marked `aria-hidden`. Reading
 * the DOM directly keeps those decorative shortcut hints out of the action's
 * public name on both Chromium and the embedded WKWebView.
 */
async function readMenuRows(panel: MenuPanel): Promise<readonly MenuRow[]> {
  const elements = await findAllElements<WebdriverIO.Element>(
    panel.element,
    MENU_ROW_SELECTOR,
  );
  const labels: string[] = [];
  for (const element of elements) {
    labels.push(
      await browser.execute((row: Element) => {
        const explicitName = row.getAttribute('aria-label');
        if (explicitName !== null) return explicitName.trim();

        const clone = row.cloneNode(true) as Element;
        clone
          .querySelectorAll('[aria-hidden="true"]')
          .forEach((hidden) => hidden.remove());
        return (clone.textContent ?? '').trim();
      }, element),
    );
  }
  return elements.map((element, index) =>
    Object.freeze({ element, label: labels[index] ?? '' }),
  );
}

function selectRow(
  rows: readonly MenuRow[],
  label: string,
): WaitObservation<MenuRow> {
  const matches = rows.filter((row) => row.label === label);
  if (matches.length > 1) {
    throw new Error(
      `Expected one context menu item ${JSON.stringify(label)}, found ${matches.length}`,
    );
  }
  const match = matches[0];
  if (match === undefined) {
    return retryableObservation(
      new Error(
        `Context menu offers ${JSON.stringify(rows.map((row) => row.label))}, not ${JSON.stringify(label)}`,
      ),
    );
  }
  return observedValue(match);
}

export function createContextMenu(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: ContextMenuInput,
): ContextMenuHarness {
  const openPanels = async (): Promise<readonly MenuPanel[]> => {
    requireDomAccessibility(target, automationProfile);
    return readMenuPanels();
  };

  /**
   * The menu the user opened, as opposed to a submenu hanging off it.
   *
   * Both are portalled to the body and both are `[role="menu"]`, so nesting
   * cannot tell them apart. What can is ownership: every open submenu is named
   * by the `aria-controls` of the trigger that opened it, and the root is the
   * one panel no trigger claims.
   */
  const rootPanel = (): Promise<MenuPanel> =>
    waitUntilValue(
      async () => {
        try {
          const panels = await openPanels();
          const owned = await readSubmenuPanelIds();
          const roots = panels.filter((panel) => !owned.has(panel.id));
          if (roots.length > 1) {
            throw new Error(
              `Expected one open context menu, found ${roots.length}`,
            );
          }
          const root = roots[0];
          return root === undefined
            ? retryableObservation(new Error('No context menu is open'))
            : observedValue(root);
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      () => true,
      { description: 'an open context menu' },
    );

  const waitForRow = (panel: MenuPanel, label: string): Promise<MenuRow> =>
    waitUntilValue(
      async () => {
        try {
          return selectRow(await readMenuRows(panel), label);
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      () => true,
      { description: `context menu item ${JSON.stringify(label)}` },
    );

  /**
   * Step from a panel into the submenu one of its rows owns.
   *
   * The trigger is clicked only when it is not already expanded, because a
   * submenu also opens on hover and the pointer has to travel over the row to
   * reach it. `aria-controls` appearing on the row is what "the submenu is
   * open" means here — the same publication the panel resolution reads — so a
   * greyed, unopenable trigger fails as this submenu never opening.
   */
  const openSubmenu = async (
    panel: MenuPanel,
    trigger: string,
  ): Promise<MenuPanel> => {
    const row = await waitForRow(panel, trigger);
    if (
      (await row.element.getAttribute('aria-haspopup')) !== SUBMENU_HASPOPUP
    ) {
      throw new Error(
        `Context menu item ${JSON.stringify(trigger)} is not a submenu trigger`,
      );
    }
    if ((await row.element.getAttribute('aria-expanded')) !== 'true') {
      await input.clickControl(row.element);
    }
    return waitUntilValue(
      async () => {
        try {
          const current = selectRow(await readMenuRows(panel), trigger);
          if (current.kind === 'retryable') return current;
          const controls =
            await current.value.element.getAttribute('aria-controls');
          if (typeof controls !== 'string' || controls.length === 0) {
            return retryableObservation(
              new Error(
                `Submenu ${JSON.stringify(trigger)} is not expanded yet`,
              ),
            );
          }
          const opened = (await openPanels()).find(
            (candidate) => candidate.id === controls,
          );
          return opened === undefined
            ? retryableObservation(
                new Error(
                  `Submenu ${JSON.stringify(trigger)} names panel ${JSON.stringify(controls)}, which is not materialized`,
                ),
              )
            : observedValue(opened);
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      () => true,
      { description: `the ${JSON.stringify(trigger)} submenu to open` },
    );
  };

  const waitForClosed = async (description: string): Promise<void> => {
    await waitUntilValue(
      async () => {
        try {
          return observedValue((await openPanels()).length);
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      (count) => count === 0,
      { description },
    );
  };

  const labelsOf = async (panel: MenuPanel): Promise<readonly string[]> =>
    Object.freeze((await readMenuRows(panel)).map((row) => row.label));

  return Object.freeze({
    async openOn(control: ControlElement): Promise<void> {
      await input.rightClickControl(control);
      await rootPanel();
    },
    async itemLabels(): Promise<readonly string[]> {
      return labelsOf(await rootPanel());
    },
    async submenuLabels(trigger: string): Promise<readonly string[]> {
      requireVisibleName(trigger, 'submenu trigger');
      return labelsOf(await openSubmenu(await rootPanel(), trigger));
    },
    async select(path: readonly string[]): Promise<void> {
      const leaf = path[path.length - 1];
      if (leaf === undefined) {
        throw new Error('Context menu path requires at least one item');
      }
      for (const step of path) requireVisibleName(step, 'item name');

      let panel = await rootPanel();
      for (const trigger of path.slice(0, -1)) {
        panel = await openSubmenu(panel, trigger);
      }
      await input.clickControl((await waitForRow(panel, leaf)).element);
      // Choosing collapses the whole tree. Waiting for that means the next
      // observation is taken against the editor rather than through a panel
      // still covering it.
      await waitForClosed(
        `the context menu to close after choosing ${JSON.stringify(path.join(' > '))}`,
      );
    },
    async dismiss(): Promise<void> {
      // Escape closes the innermost open level, so an open submenu costs one
      // press of its own. Every press is followed by an observable wait for the
      // count to drop — nothing here sleeps for a fixed time.
      for (let level = 0; level < MAX_MENU_DEPTH; level += 1) {
        const open = (await openPanels()).length;
        if (open === 0) return;
        await input.keyboard.press('Escape');
        await waitUntilValue(
          async () => {
            try {
              return observedValue((await openPanels()).length);
            } catch (error: unknown) {
              if (isRetryableElementLookupError(error)) {
                return retryableObservation(error);
              }
              throw error;
            }
          },
          (count) => count < open,
          {
            description: `the context menu to close one of ${open} open levels`,
          },
        );
      }
      await waitForClosed(
        `the context menu to close within ${MAX_MENU_DEPTH} Escape presses`,
      );
    },
  });
}
