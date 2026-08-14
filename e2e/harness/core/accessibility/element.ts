import { browser } from "@wdio/globals";

import {
  accessibilityAdapterKey,
  type AccessibilityAdapterKey,
} from "../runtime/adapters.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitUntilValueOptions,
} from "../wait.ts";

interface AccessibleNameResults<Element> {
  readonly length: number;
  readonly [index: number]: Element;
}

interface WdioAccessibleNameQuery<Element> {
  getElements(): PromiseLike<AccessibleNameResults<Element>>;
}

type AccessibleNameQuery<Element> =
  | PromiseLike<AccessibleNameResults<Element>>
  | WdioAccessibleNameQuery<Element>;

export interface AccessibleNameSearchRoot<Element> {
  $$(selector: string): AccessibleNameQuery<Element>;
}

export function isRetryableElementLookupError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /(?:stale element reference|no such element)/i.test(
      `${error.name}: ${error.message}`,
    )
  );
}

function isWdioQuery<Element>(
  query: AccessibleNameQuery<Element>,
): query is WdioAccessibleNameQuery<Element> {
  return "getElements" in query;
}

/**
 * Escape a string for an XCTest `-ios predicate string:` selector (NSPredicate
 * dialect). Shared by the macOS (Mac2) AND iOS (XCUITest) locator strategies —
 * both drivers consume the identical predicate syntax, so the escaping is one
 * function. The NUL guard message keeps its "Mac2" wording because macOS is the
 * live, proven consumer.
 */
function escapeMac2PredicateString(value: string): string {
  if (value.includes("\0")) {
    throw new Error("Mac2 accessible names cannot contain NUL (U+0000)");
  }

  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'")
    .replaceAll("\b", "\\b")
    .replaceAll("\f", "\\f")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

/**
 * Escape a string for a UiAutomator2 `new UiSelector().description("…")` Java
 * string literal — backslash + double-quote are the reserved characters.
 * UNVERIFIED without an Android device.
 */
function escapeUiAutomatorString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

async function readXcTestCheckboxValue(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const value = await element.getAttribute("value");
  if (value === "1") return true;
  if (value === "0") return false;
  throw new Error(
    `Mac2 checkbox value must be "0" or "1"; received ${JSON.stringify(value)}`,
  );
}

async function readWebCheckboxChecked(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const checked = await element.getProperty("checked");
  if (typeof checked === "boolean") return checked;
  throw new Error(
    `Web checkbox checked property must be boolean; received ${JSON.stringify(checked)}`,
  );
}

async function readWebEnabled(element: WebdriverIO.Element): Promise<boolean> {
  const disabled = await browser.execute(
    (control: Element) =>
      control.matches(":disabled") ||
      control.closest('[aria-disabled="true"]') !== null,
    element,
  );
  return !disabled;
}

async function readUiAutomatorChecked(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const checked = await element.getAttribute("checked");
  if (checked === "true") return true;
  if (checked === "false") return false;
  throw new Error(
    `UiAutomator2 checkbox checked attribute must be "true" or "false"; received ${JSON.stringify(checked)}`,
  );
}

/**
 * A focused accessibility transport: how to build an accessible-name selector
 * and how to read a checkbox's checked state on that platform. Adding a target
 * on a new platform is additive: register its adapter key centrally and add the
 * corresponding focused strategy here.
 */
export interface LocatorStrategy {
  accessibleNameSelector(name: string): string;
  selectedMarkerSelector(): string;
  readonly accessibleNameAttribute: string;
  isChecked(element: WebdriverIO.Element): Promise<boolean>;
  isEnabled(element: WebdriverIO.Element): Promise<boolean>;
  isFocused(element: WebdriverIO.Element): Promise<boolean>;
  isSelected(element: WebdriverIO.Element): Promise<boolean>;
}

const LOCATOR_STRATEGIES: Record<AccessibilityAdapterKey, LocatorStrategy> = {
  // Web (live, proven): WAI-ARIA accessible-name query + the DOM `checked`
  // property. Byte-identical to the pre-registry web behavior.
  "web-aria": {
    accessibleNameSelector: (name) => `aria/${name}`,
    selectedMarkerSelector: () => '[role="treeitem"][aria-selected="true"]',
    accessibleNameAttribute: "aria-label",
    isChecked: readWebCheckboxChecked,
    isEnabled: readWebEnabled,
    isFocused: (element) => element.isFocused(),
    isSelected: async (element) =>
      (await element.getAttribute("aria-selected")) === "true",
  },
  // macOS (live, proven): Appium Mac2 exposes the accessible name as the
  // XCUIElement `title`, WAI-ARIA selection as the supported native `selected`
  // state, and checkbox state as a "0"/"1" `value`.
  "macos-xctest": {
    accessibleNameSelector: (name) =>
      `-ios predicate string:title == '${escapeMac2PredicateString(name)}'`,
    selectedMarkerSelector: () => "-ios predicate string:selected == 1",
    accessibleNameAttribute: "title",
    isChecked: readXcTestCheckboxValue,
    isEnabled: (element) => element.isEnabled(),
    isFocused: async (element) =>
      (await element.getAttribute("focused")) === "true",
    isSelected: async (element) =>
      (await element.getAttribute("selected")) === "true",
  },
  // iOS: XCUITest exposes the accessible name as `name`/`label` (NOT the Mac2
  // `title`) and a switch's state as a "0"/"1" `value` like Mac2. UNVERIFIED
  // without a device — no iOS run has exercised it yet.
  "ios-xctest": {
    accessibleNameSelector: (name) =>
      `-ios predicate string:name == '${escapeMac2PredicateString(name)}'`,
    selectedMarkerSelector: () => "-ios predicate string:selected == 1",
    accessibleNameAttribute: "name",
    isChecked: readXcTestCheckboxValue,
    isEnabled: (element) => element.isEnabled(),
    isFocused: async (element) =>
      (await element.getAttribute("focused")) === "true",
    isSelected: async (element) =>
      (await element.getAttribute("selected")) === "true",
  },
  // Android: UiAutomator2 matches the accessibility content-description and
  // reports the checked state as a "true"/"false" `checked` attribute.
  // UNVERIFIED without a device.
  "android-uiautomator": {
    accessibleNameSelector: (name) =>
      `android=new UiSelector().description("${escapeUiAutomatorString(name)}")`,
    selectedMarkerSelector: () => "android=new UiSelector().selected(true)",
    accessibleNameAttribute: "content-desc",
    isChecked: readUiAutomatorChecked,
    isEnabled: (element) => element.isEnabled(),
    isFocused: async (element) =>
      (await element.getAttribute("focused")) === "true",
    isSelected: async (element) =>
      (await element.getAttribute("selected")) === "true",
  },
};

function locatorStrategyFor(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): LocatorStrategy {
  return LOCATOR_STRATEGIES[accessibilityAdapterKey(target, automationProfile)];
}

export function selectorForAccessibleName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): string {
  return locatorStrategyFor(target, automationProfile).accessibleNameSelector(
    name,
  );
}

export function selectorForSelectedMarker(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): string {
  return locatorStrategyFor(target, automationProfile).selectedMarkerSelector();
}

export async function readAccessibleName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<string> {
  const name = await element.getAttribute(
    locatorStrategyFor(target, automationProfile).accessibleNameAttribute,
  );
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("Element is missing its accessible name");
  }
  return name;
}

export function readElementFocused(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<boolean> {
  return locatorStrategyFor(target, automationProfile).isFocused(element);
}

export function readElementEnabled(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<boolean> {
  return locatorStrategyFor(target, automationProfile).isEnabled(element);
}

export function readElementSelected(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<boolean> {
  return locatorStrategyFor(target, automationProfile).isSelected(element);
}

export async function findAllByAccessibleName<Element>(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<readonly Element[]> {
  const selector = selectorForAccessibleName(target, automationProfile, name);
  return findAllElements(root, selector);
}

export async function findAllElements<Element>(
  root: AccessibleNameSearchRoot<Element>,
  selector: string,
): Promise<readonly Element[]> {
  const query = root.$$(selector);
  const matches = isWdioQuery(query) ? await query.getElements() : await query;
  return Array.from(matches);
}

export async function findUniqueByAccessibleName<Element>(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<Element> {
  const matches = await findAllByAccessibleName(
    target,
    automationProfile,
    name,
    root,
  );

  if (matches.length !== 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }

  const match = matches[0];
  if (match === undefined) {
    throw new Error(
      `Accessible-name query lost its sole match for ${JSON.stringify(name)}`,
    );
  }
  return match;
}

/** Poll knobs for the accessible-name waits — everything `waitUntilValue` takes bar its self-composed `description`. */
export type WaitForAccessibleNameOptions = Omit<
  WaitUntilValueOptions,
  "description"
>;

/**
 * Wait until EXACTLY ONE element with accessible `name` (document-scoped) is
 * materialized, then return it. The single source of truth for the harness's
 * "resolve the one control named X, tolerating a slow mount" pattern:
 *
 * - zero matches → RETRYABLE (the control is still mounting) — keep polling;
 * - a stale/no-such-element lookup error → RETRYABLE — keep polling;
 * - more than one match → FATAL (an ambiguous accessible name is a product bug),
 *   rejecting immediately rather than picking one;
 * - any other lookup error → FATAL.
 */
export async function waitForUniqueByAccessibleName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  options: WaitForAccessibleNameOptions = {},
): Promise<WebdriverIO.Element> {
  return waitUntilValue(
    async () => {
      let matches: readonly WebdriverIO.Element[];
      try {
        matches = await findAllByAccessibleName(
          target,
          automationProfile,
          name,
          browser,
        );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
      if (matches.length > 1) {
        throw new Error(
          `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
        );
      }
      const match = matches[0];
      if (match === undefined) {
        return retryableObservation(
          new Error(
            `Accessible name ${JSON.stringify(name)} is not materialized`,
          ),
        );
      }
      return observedValue(match);
    },
    () => true,
    { ...options, description: `one accessible name ${JSON.stringify(name)}` },
  );
}

/**
 * Wait until NO element with accessible `name` remains (document-scoped) — the
 * disappearance counterpart to {@link waitForUniqueByAccessibleName}. A
 * stale/no-such-element lookup error is RETRYABLE (still settling); any other
 * lookup error is FATAL.
 */
export async function waitForAbsentByAccessibleName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  options: WaitForAccessibleNameOptions = {},
): Promise<void> {
  await waitUntilValue(
    async () => {
      let matches: readonly WebdriverIO.Element[];
      try {
        matches = await findAllByAccessibleName(
          target,
          automationProfile,
          name,
          browser,
        );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
      return observedValue(matches.length);
    },
    (count) => count === 0,
    { ...options, description: `no accessible name ${JSON.stringify(name)}` },
  );
}

export async function elementBounds(
  element: WebdriverIO.Element,
): Promise<Readonly<{ x: number; y: number; width: number; height: number }>> {
  const rect = await browser.getElementRect(element.elementId);
  return Object.freeze({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

export async function domElementBounds(
  element: WebdriverIO.Element,
): Promise<Readonly<{ x: number; y: number; width: number; height: number }>> {
  const serialized = await element.execute((domElement) => {
    const rect = domElement.getBoundingClientRect();
    return JSON.stringify({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
  });
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("DOM element returned a non-object bounding rect");
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  const { x, y, width, height } = candidate;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    throw new Error(`DOM element returned invalid bounding rect ${serialized}`);
  }
  return Object.freeze({ x, y, width, height });
}

/**
 * Resolve geometry in the coordinate space owned by the active accessibility
 * transport. DOM-backed elements report CSS viewport bounds directly; native
 * accessibility transports report their platform element rectangle.
 */
export function accessibleElementBounds(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<Readonly<{ x: number; y: number; width: number; height: number }>> {
  return accessibilityAdapterKey(target, automationProfile) === 'web-aria'
    ? domElementBounds(element)
    : elementBounds(element);
}

export async function isCheckboxChecked(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<boolean> {
  return locatorStrategyFor(target, automationProfile).isChecked(element);
}
