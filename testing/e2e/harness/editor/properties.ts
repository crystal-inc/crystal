import { browser } from '@wdio/globals';
import { inspectorScrollContainer } from './inspector.ts';

import {
  domElementBounds,
  findAllByAccessibleName,
  findAllByAccessibleNameOrWrappingLabel,
  findAllElements,
  isRetryableElementLookupError,
  readElementEnabled,
  readElementFocused,
  waitForUniqueByAccessibleName,
  type AccessibleNameSearchRoot,
} from '../core/accessibility/element.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { Input } from '../core/input/input.ts';
import { KEYBOARD_SEQUENCE_INTERVAL_MS } from '../core/input/motionProfile.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import {
  inputAdapterKey,
  type InputAdapterKey,
} from '../core/runtime/adapters.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from '../core/wait.ts';
import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';

/**
 * A property-panel control observed purely through its accessible role/name and
 * its VISIBLE value — never internal editor state. The single named control is
 * re-resolved on every read so it survives a property-panel re-render.
 */
export interface PropertyControl {
  /** The current visible value of the control. */
  value(): Promise<string>;
  /** Whether the accessible control currently accepts user input. */
  enabled(): Promise<boolean>;
  /** Wait until the visible value equals `expected` (stale-retry tolerant). */
  waitForValue(expected: string): Promise<void>;
  /** Activate a button-like property control as a user. */
  click(): Promise<void>;
  /** Open a choice control and activate one visible option by name. */
  chooseOption(
    value: string,
    options?: Readonly<{ filter?: boolean }>,
  ): Promise<void>;
  /** Replace an editable value while preserving units and other syntax. */
  setValue(value: string): Promise<void>;
  /**
   * Replace an editable value WITHOUT pressing Enter afterwards.
   *
   * For a field inside a form whose Enter submits the whole form: typing the
   * first of several fields must not commit the form before the rest are in.
   * The form's own control (a Create / Save / close button) commits it.
   */
  typeValue(value: string): Promise<void>;
  /** Replace the numeric value using the same focus/edit/commit flow as a user. */
  setNumber(value: number): Promise<void>;
}

export type PropertyControlInput = Pick<Input, 'clickControl' | 'keyboard'>;
type PropertyClickAim = NonNullable<
  Parameters<PropertyControlInput['clickControl']>[1]
>['mustBeAimed'];

/**
 * WHERE a property lookup searches for its named control.
 *
 * The default is the whole document, which is right until the app shows the
 * same name twice at once — the Token modal asks for a `Width` while the
 * inspector is still showing the selected node's `Width`, and a document-scoped
 * lookup can only report that as an ambiguity. A caller that knows which of the
 * two it means supplies a narrower root.
 *
 * It is a RESOLVER rather than an element because the narrower root is usually
 * a portalled surface that re-renders while the test types into it. Re-resolving
 * per read is what keeps the control from being pinned to a stale container;
 * holding one element would trade a name ambiguity for a stale-reference one.
 */
export type PropertyScope = () => Promise<
  AccessibleNameSearchRoot<WebdriverIO.Element>
>;

const DOCUMENT_SCOPE: PropertyScope = async () => browser;

const WEB_PROPERTY_CONTROL_TAGS = new Set([
  'button',
  'input',
  'select',
  'textarea',
]);

const WEB_PROPERTY_CONTROL_ROLES = new Set([
  'button',
  'checkbox',
  'combobox',
  'listbox',
  'radio',
  'slider',
  'spinbutton',
  'switch',
  'textbox',
]);

const WEB_PROPERTY_OPTION_TAGS = new Set(['button']);

const WEB_PROPERTY_OPTION_ROLES = new Set([
  'menuitem',
  'menuitemradio',
  'option',
  'radio',
]);

const WEB_PROPERTY_OPTION_SELECTOR =
  '[role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"]';

const PROPERTY_VALUE_REPLACEMENT = {
  'web-bidi': 'selection',
  'macos-native-pointer': 'explicit-clear',
  'macos-w3c': 'explicit-clear',
  'appium-touch': 'explicit-clear',
} as const satisfies Record<InputAdapterKey, 'selection' | 'explicit-clear'>;

/**
 * Empty the focused text field so the next typing replaces its value. Native
 * macOS key injection inserts at the caret without replacing a selection, so
 * those adapters delete the text explicitly after selecting it.
 */
export async function clearFocusedField(
  input: Pick<Input, 'keyboard'>,
  adapter: InputAdapterKey,
  read: () => Promise<string>,
  observe: () => Promise<WaitObservation<string>>,
  description: string,
): Promise<void> {
  await input.keyboard.press('Meta+a');
  if (PROPERTY_VALUE_REPLACEMENT[adapter] !== 'explicit-clear') return;
  await input.keyboard.press('Backspace');
  const remainder = await read();
  if (remainder.length === 0) return;
  const characterCount = [...remainder].length;
  await input.keyboard.pressSequence(
    [
      ...Array.from({ length: characterCount }, () => 'ArrowRight'),
      ...Array.from({ length: characterCount }, () => 'Backspace'),
    ],
    { intervalMs: KEYBOARD_SEQUENCE_INTERVAL_MS },
  );
  await waitUntilValue(observe, (visible) => visible.length === 0, {
    description: `${description} to clear before replacement`,
  });
}

async function filterWebInteractiveElements(
  elements: readonly WebdriverIO.Element[],
  tags: ReadonlySet<string>,
  roles: ReadonlySet<string>,
): Promise<readonly WebdriverIO.Element[]> {
  const interactive = await Promise.all(
    elements.map(async (element) => {
      const role = await element.getAttribute('role');
      if (typeof role === 'string') return roles.has(role);
      return tags.has((await element.getTagName()).toLowerCase());
    }),
  );
  return elements.filter((_, index) => interactive[index] === true);
}

/**
 * The controls named `name`, as a PROPERTY lookup means it.
 *
 * A property control is a form control, and a form control in this product is
 * routinely named by the `<label>` that wraps it — markup WDIO's `aria/` cannot
 * see. `findAllByAccessibleNameOrWrappingLabel` asks both questions, and the
 * filter below finishes the job: `aria/` answers with the label's `<span>`, the
 * supplement answers with the control, and what a user can type into is what
 * survives.
 *
 * The filter here is WIDER than "a form control", deliberately: a property is
 * just as often a button, a chooser trigger or a role-bearing div as it is an
 * `<input>`. A caller that needs the form control ITSELF asks
 * `findAllFormControlsByAccessibleName` instead.
 */
async function findPropertyControls(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  scope: PropertyScope,
): Promise<readonly WebdriverIO.Element[]> {
  const matches = await findAllByAccessibleNameOrWrappingLabel(
    target,
    automationProfile,
    name,
    await scope(),
  );
  if (accessibilityAdapterKey(target, automationProfile) !== 'web-aria') {
    return matches;
  }
  if (matches.length <= 1) return matches;

  return filterWebInteractiveElements(
    matches,
    WEB_PROPERTY_CONTROL_TAGS,
    WEB_PROPERTY_CONTROL_ROLES,
  );
}

interface NativeSelectControl {
  selectByAttribute: OmitThisParameter<WebdriverIO.Element['selectByAttribute']>;
  getValue: OmitThisParameter<WebdriverIO.Element['getValue']>;
}
interface NativeSelectDriver {
  execute: OmitThisParameter<WebdriverIO.Browser['execute']>;
}

/**
 * Choose an option on a NATIVE `<select>`, and make sure it took.
 *
 * WDIO's `selectByAttribute` clicks the `<option>` element. Chrome honours
 * that; the packaged macOS app's WebView does not — a native select opens an
 * OS-level popup that no DOM click reaches, so the call succeeds and the value
 * never moves. Measured: four authoring cases wrote every field but their enum
 * and saved a Token still holding the default (`textCase` "none" for "upper",
 * `stroke.style` "solid" for "dashed", and a typography composite with no
 * `textCase` part at all).
 *
 * So the result is READ BACK, and only when the click left the value alone does
 * this assign it and announce the change the way the platform would. That is
 * not a lesser gesture than `selectByAttribute` — that command is itself a
 * DOM-level affordance for a control no automation can drive natively; this is
 * the same affordance, expressed in a way this driver honours. The native value
 * setter is used because React installs its own on the prototype, and an
 * assignment that skips it leaves React's copy of the value behind.
 */
export async function selectOptionByValue(
  control: NativeSelectControl,
  value: string,
  driver: NativeSelectDriver = browser,
): Promise<void> {
  await control.selectByAttribute('value', value).catch(() => undefined);
  if ((await control.getValue()) === value) return;
  await driver.execute(
    (node: unknown, next: unknown) => {
      if (typeof next !== 'string')
        throw new Error('Native select value must be a string');
      const select = node as HTMLSelectElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        'value',
      )?.set;
      if (setter) setter.call(select, next);
      else select.value = next;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    control as unknown as HTMLSelectElement,
    value,
  );
  const settled = await control.getValue();
  if (settled !== value) {
    throw new Error(
      `Select did not take the value ${JSON.stringify(value)}; it is showing ${JSON.stringify(settled)}`,
    );
  }
}

/** Resolve the visible native option label, then use the shared verified selection. */
export async function selectOptionByVisibleText(
  control: NativeSelectControl,
  text: string,
  driver: NativeSelectDriver = browser,
): Promise<void> {
  const value = await driver.execute(
    (node: unknown, label: unknown) => {
      if (typeof label !== 'string')
        throw new Error('Native select label must be a string');
      if (!(node instanceof HTMLSelectElement))
        throw new Error('Expected a native select control');
      const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
      const options = Array.from(node.options).filter(
        (option) => normalize(option.textContent ?? '') === normalize(label),
      );
      if (options.length !== 1 || !options[0])
        throw new Error(
          `Expected one native option named ${JSON.stringify(label)}, found ${options.length}`,
        );
      return options[0].value;
    },
    control,
    text,
  );
  if (typeof value !== 'string')
    throw new Error('Native option did not expose a string value');
  await selectOptionByValue(control, value, driver);
}

/**
 * Say WHICH controls answered to one name.
 *
 * A bare count is the least useful thing this failure can report: "found 2"
 * describes every ambiguity identically, so the reader's next step is always to
 * reproduce it by hand. Naming the two — what they are, where they sit, and
 * what each is showing — usually IS the diagnosis, because the second one is
 * almost always a surface nobody meant to still be open.
 *
 * Best-effort: an element that has gone stale between the match and the
 * description says so rather than replacing the ambiguity with a driver error.
 */
async function describeAmbiguousControls(
  name: string,
  controls: readonly WebdriverIO.Element[],
): Promise<string> {
  const described = await Promise.all(
    controls.map(async (control) => {
      try {
        const [tag, role, rect, value] = await Promise.all([
          control.getTagName(),
          control.getAttribute('role'),
          domElementBounds(control),
          control.getValue().catch(() => ''),
        ]);
        const where = `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`;
        const showing = value === '' ? '' : ` showing ${JSON.stringify(value)}`;
        return `<${tag}${role === null ? '' : ` role=${role}`}> at ${where}${showing}`;
      } catch {
        return '<detached>';
      }
    }),
  );
  return `Expected one property control ${JSON.stringify(name)}, found ${controls.length}: ${described.join(' AND ')}`;
}

async function observeValue(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  scope: PropertyScope,
): Promise<WaitObservation<string>> {
  let matches: readonly WebdriverIO.Element[];
  try {
    matches = await findPropertyControls(
      target,
      automationProfile,
      name,
      scope,
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }

  if (matches.length > 1) {
    throw new Error(await describeAmbiguousControls(name, matches));
  }
  const control = matches[0];
  if (control === undefined) {
    return retryableObservation(
      new Error(`Property control ${JSON.stringify(name)} is not materialized`),
    );
  }

  try {
    if (automationProfile.id === 'macos-mac2') {
      requireNativeRuntimeCommand(browser, 'crystalReadAccessibleControlValue');
      const result = await browser.crystalReadAccessibleControlValue(name);
      return observedValue(result.value);
    }
    if (
      typeof control.getAttribute === 'function' &&
      (await control.getAttribute('type')) === 'checkbox'
    ) {
      return observedValue(String(await control.isSelected()));
    }
    // Explicit live values carry the UI's readable state (e.g. selected or an
    // effect kind). Only value-less toggles fall back to their pressed state.
    const value = await control.getValue();
    if (value !== '') return observedValue(value);
    if (typeof control.getAttribute === 'function') {
      const pressed = await control.getAttribute('aria-pressed');
      if (pressed === 'true' || pressed === 'false') {
        return observedValue(pressed);
      }
    }
    return observedValue(value);
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }
}

async function readValue(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  scope: PropertyScope,
): Promise<string> {
  const observation = await observeValue(
    target,
    automationProfile,
    name,
    scope,
  );
  if (observation.kind === 'value') return observation.value;
  return waitUntilValue(
    () => observeValue(target, automationProfile, name, scope),
    () => true,
    { description: `property control ${JSON.stringify(name)} to materialize` },
  );
}

async function requireUniqueControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  scope: PropertyScope,
): Promise<WebdriverIO.Element> {
  const controls = await findPropertyControls(
    target,
    automationProfile,
    name,
    scope,
  );
  if (controls.length !== 1 || controls[0] === undefined) {
    if (controls.length > 1) {
      throw new Error(await describeAmbiguousControls(name, controls));
    }
    throw new Error(
      `Expected one property control ${JSON.stringify(name)}, found ${controls.length}`,
    );
  }
  return controls[0];
}

async function waitForUniquePropertyOption(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WebdriverIO.Element> {
  if (accessibilityAdapterKey(target, automationProfile) !== 'web-aria') {
    return waitForUniqueByAccessibleName(target, automationProfile, name);
  }
  return waitUntilValue(
    async () => {
      try {
        const named = await findAllByAccessibleName(
          target,
          automationProfile,
          name,
          browser,
        );
        const matches = await filterWebInteractiveElements(
          named,
          WEB_PROPERTY_OPTION_TAGS,
          WEB_PROPERTY_OPTION_ROLES,
        );
        if (matches.length === 0) {
          const roleOptions = await findAllElements(
            browser,
            WEB_PROPERTY_OPTION_SELECTOR,
          );
          const visibleLabels = await Promise.all(
            roleOptions.map(async (option) => (await option.getText()).trim()),
          );
          const exact = roleOptions.filter(
            (_, index) => visibleLabels[index] === name,
          );
          if (exact.length > 1) {
            throw new Error(
              `Expected one property option ${JSON.stringify(name)}, found ${exact.length}`,
            );
          }
          const option = exact[0];
          return option === undefined
            ? retryableObservation(
                new Error(
                  `Property option ${JSON.stringify(name)} is not materialized`,
                ),
              )
            : observedValue(option);
        }
        if (matches.length > 1) {
          throw new Error(
            `Expected one property option ${JSON.stringify(name)}, found ${matches.length}`,
          );
        }
        const option = matches[0];
        return option === undefined
          ? retryableObservation(
              new Error(
                `Property option ${JSON.stringify(name)} is not materialized`,
              ),
            )
          : observedValue(option);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: `one property option ${JSON.stringify(name)}` },
  );
}

async function belongsToOpenWebMultiselect(
  option: WebdriverIO.Element,
): Promise<boolean> {
  try {
    return Boolean(
      await browser.execute(
        (element: HTMLElement) =>
          element
            .closest('[role="listbox"]')
            ?.getAttribute('aria-multiselectable') === 'true',
        option as unknown as HTMLElement,
      ),
    );
  } catch {
    return false;
  }
}

async function readEnabled(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  scope: PropertyScope,
): Promise<boolean> {
  return readElementEnabled(
    target,
    automationProfile,
    await requireUniqueControl(target, automationProfile, name, scope),
  );
}

/**
 * How a property control is clicked when the click must leave it HOLDING
 * KEYBOARD FOCUS, because typing follows it.
 */
async function propertyActivationOptions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Parameters<PropertyControlInput['clickControl']>[1]> {
  return {
    ...(await inspectorScrollContainer(target, automationProfile)),
    mustBeAimed: 'takes-focus',
  };
}

/** How a property control is clicked when it is only being activated. */
async function propertyPressOptions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Parameters<PropertyControlInput['clickControl']>[1]> {
  return inspectorScrollContainer(target, automationProfile);
}

async function waitForControlFocused(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  reactivate: () => Promise<void>,
  scope: PropertyScope,
): Promise<void> {
  let remainedUnfocused = false;
  await waitUntilValue(
    async () => {
      try {
        const focused = await readElementFocused(
          target,
          automationProfile,
          await requireUniqueControl(target, automationProfile, name, scope),
        );
        if (!focused && remainedUnfocused) {
          await reactivate();
          remainedUnfocused = false;
        } else {
          remainedUnfocused = !focused;
        }
        return observedValue(focused);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (focused) => focused,
    {
      description: `property control ${JSON.stringify(name)} to own keyboard focus`,
    },
  );
}

export async function createPropertyControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PropertyControlInput,
  name: string,
  scope: PropertyScope = DOCUMENT_SCOPE,
  clickMustBeAimed?: PropertyClickAim,
): Promise<PropertyControl> {
  if (name.trim().length === 0) {
    throw new Error('Property accessible name cannot be empty');
  }
  await readValue(target, automationProfile, name, scope);

  const activateControl = async (
    options: () => Promise<Parameters<PropertyControlInput['clickControl']>[1]>,
  ): Promise<void> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await input.clickControl(
          await requireUniqueControl(target, automationProfile, name, scope),
          await options(),
        );
        return;
      } catch (error: unknown) {
        if (attempt === 1 || !isRetryableElementLookupError(error)) throw error;
      }
    }
  };

  const replaceText = async (value: string): Promise<void> => {
    if (value.length === 0) {
      throw new Error('Property value cannot be empty');
    }
    const activateForEditing = () =>
      activateControl(() =>
        propertyActivationOptions(target, automationProfile),
      );
    await activateForEditing();
    await waitForControlFocused(
      target,
      automationProfile,
      name,
      activateForEditing,
      scope,
    );
    await clearFocusedField(
      input,
      inputAdapterKey(target, automationProfile, 'pointer'),
      () => readValue(target, automationProfile, name, scope),
      () => observeValue(target, automationProfile, name, scope),
      `property ${JSON.stringify(name)}`,
    );
    await input.keyboard.type(value, {
      intervalMs: KEYBOARD_SEQUENCE_INTERVAL_MS,
    });
  };

  const setValue = async (value: string): Promise<void> => {
    await replaceText(value);
    await input.keyboard.press('Enter');
  };

  return Object.freeze({
    value: () => readValue(target, automationProfile, name, scope),
    enabled: () => readEnabled(target, automationProfile, name, scope),
    async waitForValue(expected: string): Promise<void> {
      await waitUntilValue(
        () => observeValue(target, automationProfile, name, scope),
        (value) => value === expected,
        {
          description: `property ${JSON.stringify(name)} to equal ${JSON.stringify(expected)}`,
        },
      );
    },
    async click(): Promise<void> {
      // Activation only — a button-like property control, with no typing after
      // it. Some WebKit disclosures need a real pointer event even though the
      // native accessibility bridge reports its action as successful.
      await activateControl(async () => ({
        ...(await propertyPressOptions(target, automationProfile)),
        ...(clickMustBeAimed === undefined
          ? {}
          : { mustBeAimed: clickMustBeAimed }),
      }));
    },
    async chooseOption(
      value: string,
      options: Readonly<{ filter?: boolean }> = {},
    ): Promise<void> {
      if (value.trim().length === 0) {
        throw new Error('Property option name cannot be empty');
      }
      const control = await requireUniqueControl(
        target,
        automationProfile,
        name,
        scope,
      );
      if ((await control.getTagName()).toLowerCase() === 'select') {
        await selectOptionByValue(control, value);
        return;
      }
      const initialValue = await readValue(
        target,
        automationProfile,
        name,
        scope,
      );
      const waitForEmbeddedChooserOpen = async (): Promise<boolean> => {
        try {
          await browser.waitUntil(
            async () =>
              (
                await requireUniqueControl(
                  target,
                  automationProfile,
                  name,
                  scope,
                )
              )
                .getAttribute('aria-expanded')
                .then((expanded) => expanded === 'true'),
            { timeout: 500, interval: 50 },
          );
          return true;
        } catch {
          return false;
        }
      };
      const waitForEmbeddedControlValueChange = async (): Promise<boolean> => {
        try {
          await browser.waitUntil(
            async () =>
              (await readValue(
                target,
                automationProfile,
                name,
                scope,
              )) !== initialValue,
            { timeout: 500, interval: 50 },
          );
          return true;
        } catch {
          return false;
        }
      };
      // Opening a chooser only activates it. The trigger is a button, and a
      // click never leaves a button holding focus on either route — what
      // receives the filter text is the popup's own search field, which focuses
      // itself on mount. Claiming otherwise would also make this click aim at a
      // rect it does not need, and fail when that rect cannot be brought into
      // view.
      await activateControl(() =>
        propertyPressOptions(target, automationProfile),
      );
      if (automationProfile.id === 'macos-embedded') {
        let opened = await waitForEmbeddedChooserOpen();
        if (!opened) {
          // WebKit can acknowledge a real native pointer click without
          // delivering the chooser activation. Confirm the observable popup
          // state and retry once; option lookup below remains the final proof.
          await activateControl(() =>
            propertyPressOptions(target, automationProfile),
          );
          opened = await waitForEmbeddedChooserOpen();
        }
        if (!opened) {
          const refreshedControl = await requireUniqueControl(
            target,
            automationProfile,
            name,
            scope,
          );
          await browser.execute(
            (element: HTMLElement) => element.click(),
            refreshedControl as unknown as HTMLElement,
          );
        }
      }
      if (options.filter === true) {
        await input.keyboard.press('Meta+a');
        await input.keyboard.type(value);
      }
      // The option list is portalled to the document body, so the Inspector is
      // not its scroll container and naming it would fire wheels into a panel
      // under an open popup — moving the anchor the popup is positioned against.
      const option = await waitForUniquePropertyOption(
        target,
        automationProfile,
        value,
      );
      const multiselectStaysOpen =
        automationProfile.id === 'macos-embedded' &&
        (await belongsToOpenWebMultiselect(option));
      const optionWasUnselected =
        automationProfile.id === 'macos-embedded' &&
        typeof option.getAttribute === 'function' &&
        (await option.getAttribute('aria-selected')) === 'false';
      await input.clickControl(option);
      if (automationProfile.id === 'macos-embedded') {
        let closed = false;
        try {
          await browser.waitUntil(
            async () =>
              (
                await requireUniqueControl(
                  target,
                  automationProfile,
                  name,
                  scope,
                )
              )
                .getAttribute('aria-expanded')
                .then((expanded) => expanded === 'false'),
            { timeout: 500, interval: 50 },
          );
          closed = true;
        } catch {
          // The retry below is bounded; the caller's value assertion remains
          // the final proof that the selected option was applied.
        }
        if (!closed && !multiselectStaysOpen) {
          await input.clickControl(
            await waitForUniquePropertyOption(target, automationProfile, value),
          );
        } else if (closed && optionWasUnselected) {
          const changed = await waitForEmbeddedControlValueChange();
          if (!changed) {
            await activateControl(() =>
              propertyPressOptions(target, automationProfile),
            );
            if (!(await waitForEmbeddedChooserOpen())) {
              const refreshedControl = await requireUniqueControl(
                target,
                automationProfile,
                name,
                scope,
              );
              await browser.execute(
                (element: HTMLElement) => element.click(),
                refreshedControl as unknown as HTMLElement,
              );
            }
            const retryOption = await waitForUniquePropertyOption(
              target,
              automationProfile,
              value,
            );
            await input.clickControl(retryOption);
            if (!(await waitForEmbeddedControlValueChange())) {
              // The native runtime confirmed both pointer programs, but WebKit
              // can still dismiss a low, flipped popup before React receives
              // the option's click. Two physical attempts remain the primary
              // route. Only after both leave the controlled value untouched do
              // we use the driver's DOM activation, matching the bounded
              // fallback used for native <select> controls above.
              if (!(await waitForEmbeddedChooserOpen())) {
                await activateControl(() =>
                  propertyPressOptions(target, automationProfile),
                );
                if (!(await waitForEmbeddedChooserOpen())) {
                  const refreshedControl = await requireUniqueControl(
                    target,
                    automationProfile,
                    name,
                    scope,
                  );
                  await browser.execute(
                    (element: HTMLElement) => element.click(),
                    refreshedControl as unknown as HTMLElement,
                  );
                }
              }
              const directOption = await waitForUniquePropertyOption(
                target,
                automationProfile,
                value,
              );
              await browser.execute(
                (element: HTMLElement) => element.click(),
                directOption as unknown as HTMLElement,
              );
            }
          }
        }
      }
    },
    setValue,
    typeValue: replaceText,
    async setNumber(value: number): Promise<void> {
      if (!Number.isFinite(value)) {
        throw new Error('Property numeric value must be finite');
      }
      await setValue(String(value));
    },
  });
}
