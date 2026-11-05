import { browser } from '@wdio/globals';

import {
  accessibilityAdapterKey,
  type AccessibilityAdapterKey,
} from '../runtime/adapters.ts';
import type { E2ETarget } from '../runtime/target.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitUntilValueOptions,
} from '../wait.ts';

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
  return 'getElements' in query;
}

/**
 * Escape a string for an XCTest `-ios predicate string:` selector (NSPredicate
 * dialect). Shared by the macOS (Mac2) AND iOS (XCUITest) locator strategies —
 * both drivers consume the identical predicate syntax, so the escaping is one
 * function. The NUL guard message keeps its "Mac2" wording because macOS is the
 * live, proven consumer.
 */
function escapeMac2PredicateString(value: string): string {
  if (value.includes('\0')) {
    throw new Error('Mac2 accessible names cannot contain NUL (U+0000)');
  }

  return value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\b', '\\b')
    .replaceAll('\f', '\\f')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\t', '\\t');
}

/**
 * Escape a string for a UiAutomator2 `new UiSelector().description("…")` Java
 * string literal — backslash + double-quote are the reserved characters.
 * UNVERIFIED without an Android device.
 */
function escapeUiAutomatorString(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

async function readXcTestCheckboxValue(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const value = await element.getAttribute('value');
  if (value === '1') return true;
  if (value === '0') return false;
  throw new Error(
    `Mac2 checkbox value must be "0" or "1"; received ${JSON.stringify(value)}`,
  );
}

async function readWebCheckboxChecked(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const checked = await element.getProperty('checked');
  if (typeof checked === 'boolean') return checked;
  throw new Error(
    `Web checkbox checked property must be boolean; received ${JSON.stringify(checked)}`,
  );
}

async function readWebEnabled(element: WebdriverIO.Element): Promise<boolean> {
  const disabled = await browser.execute(
    (control: Element) =>
      control.matches(':disabled') ||
      control.closest('[aria-disabled="true"]') !== null,
    element,
  );
  return !disabled;
}

async function readUiAutomatorChecked(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const checked = await element.getAttribute('checked');
  if (checked === 'true') return true;
  if (checked === 'false') return false;
  throw new Error(
    `UiAutomator2 checkbox checked attribute must be "true" or "false"; received ${JSON.stringify(checked)}`,
  );
}

/** The label-able form controls a `<label>` can name in this product. */
const LABELLABLE_CONTROLS = ['input', 'select', 'textarea'] as const;

function xpathStringLiteral(value: string): string {
  // An XPath 1.0 string literal has no escape sequence, so a name carrying the
  // quote character it would be written with has nowhere to go. Refusing is
  // loud; interpolating anyway (which WDIO's own `aria/` expansion does)
  // silently builds a selector that means something else.
  if (value.includes('"')) {
    throw new Error(
      'Web accessible names cannot contain a double quote (U+0022)',
    );
  }
  return `"${value}"`;
}

/**
 * WDIO's `aria/<name>` union, written out here so two of its clauses can stop
 * being quadratic.
 *
 * `aria/` is not a driver capability and not the accessible-name algorithm — it
 * is a fixed XPath union that WDIO expands CLIENT-SIDE and sends as one
 * `browsingContext.locateNodes`. Two of its fourteen clauses ask their question
 * the expensive way round:
 *
 *     .//*[@aria-labelledby=(//*[normalize-space(text()) = "X"]/@id)]
 *
 * `.//*` walks every element in the document, and for each one the predicate
 * re-runs the whole-document `//*[normalize-space(text()) = "X"]` scan: XPath
 * 1.0 equality compares two node-SETS, so both sides are materialised before
 * the comparison and no engine hoists the constant right-hand side out of the
 * loop. On this editor's DOM — ~2300 elements, of which ONE carries an
 * `aria-labelledby` and none an `aria-describedby` — that is roughly five
 * million string normalisations to reach at most one node. Measured over a
 * `tokens.apply-targets` run: 148 of these cost a median 444ms each and 53s in
 * total, against 4ms for the equally-shaped label supplement below.
 *
 * That is not merely slow. A lookup is how the harness observes ANYTHING, so
 * one spec file issues thousands of them, and repeatedly one such command came
 * back never at all: WDIO abandoned it after its 60s BiDi response timeout and
 * every BiDi command afterwards answered `invalid session id`, which
 * `browser.execute` has no Classic fallback for, so the rest of the file died.
 * Across fourteen recorded deaths the abandoned command was this clause every
 * time and never once the cheap query issued alongside it, so its DURATION is
 * the exposure.
 *
 * The repair is one extra predicate per offending clause. An element carrying no
 * `aria-labelledby` attribute cannot satisfy an equality against it — an empty
 * node-set compares false to anything in XPath 1.0 — so testing for the
 * attribute FIRST discards exactly the candidates the equality was going to
 * discard, and the union's node-set is unchanged. What it finds, and the "found
 * 2" it refuses to guess past, are the same as before; only the arithmetic is
 * different.
 *
 * Every other clause is WDIO's, verbatim, including the accessible-name step it
 * implements. The name is routed through {@link xpathStringLiteral}, which
 * `aria/` does not do — a name carrying a double quote now fails loudly here too
 * instead of silently becoming a different selector.
 */
function webAccessibleNameSelector(name: string): string {
  const literal = xpathStringLiteral(name);
  return [
    // The name comes from another element via aria-labelledby.
    // https://www.w3.org/TR/accname-1.1/#step2B
    `.//*[@aria-labelledby][@aria-labelledby=(//*[normalize-space(text()) = ${literal}]/@id)]`,
    // …and the same relation through aria-describedby, which WDIO also treats
    // as naming. Kept because dropping a clause would change what the lookup
    // finds; guarded for the same reason as its twin.
    `.//*[@aria-describedby][@aria-describedby=(//*[normalize-space(text()) = ${literal}]/@id)]`,
    // The element carries the name itself.
    // https://www.w3.org/TR/accname-1.1/#step2C
    `.//*[@aria-label = ${literal}]`,
    // input and textarea named by an associated label. `select` is absent here
    // exactly as it is in WDIO — that gap is what `labelledControlSelector`
    // makes up.
    // https://www.w3.org/TR/accname-1.1/#step2D
    `.//input[@id = (//label[normalize-space() = ${literal}]/@for)]`,
    `.//textarea[@id = (//label[normalize-space() = ${literal}]/@for)]`,
    // input and textarea named by the label that wraps them — the label's
    // DIRECT text only, which is the other half of what the supplement covers.
    // https://www.w3.org/TR/accname-1.1/#step2D
    `.//input[ancestor::label[normalize-space(text()) = ${literal}]]`,
    `.//textarea[ancestor::label[normalize-space(text()) = ${literal}]]`,
    // The name comes from a placeholder.
    // https://www.w3.org/TR/accname-1.1/#step2D
    `.//input[@placeholder=${literal}]`,
    `.//textarea[@placeholder=${literal}]`,
    `.//input[@aria-placeholder=${literal}]`,
    `.//textarea[@aria-placeholder=${literal}]`,
    // The name comes from a title.
    // https://www.w3.org/TR/accname-1.1/#step2D
    `.//*[not(self::label)][@title=${literal}]`,
    // An image named by its alt text.
    // https://www.w3.org/TR/accname-1.1/#step2D
    `.//img[@alt=${literal}]`,
    // The name is the element's own text content.
    // https://www.w3.org/TR/accname-1.1/#step2G
    `.//*[not(self::label)][normalize-space(text()) = ${literal}]`,
  ].join(' | ');
}

/**
 * The clauses WDIO's `aria/` is MISSING, for a control named by a `<label>`.
 *
 * `aria/` is not the accessible-name algorithm — it is a fixed XPath union, and
 * it falls short of HTML's two ways of naming a control by a label.
 *
 * WRAPPING. Its only wrapping-label clause reads the label's DIRECT text nodes:
 *
 *     .//input[ancestor::label[normalize-space(text()) = "Value"]]
 *
 * The product writes `<label><span>Value</span><input/></label>`, which this
 * repo's own testing conventions name as THE way to give an input an accessible
 * name without inventing a prop for it. That label has no direct text, so the
 * clause misses, the union falls through to its text-content clause, and the
 * lookup answers with the SPAN. A caller then clicks the span — which does move
 * focus into the input — and waits for the SPAN to hold focus, which it never
 * will. It hangs rather than fails.
 *
 * ASSOCIATED. Its `<label for>` clauses name `input` and `textarea` and stop
 * there, so a `<select>` associated the same way is reachable by no clause at
 * all. The Token modal's composite fields are written exactly that way — a
 * shadow's `Type` and `Blend mode` are `<select>`s under `<label for>` — and
 * before this clause existed the kit could author every scalar type and then
 * find nothing named `Type` when it reached the first composite one.
 *
 * The product is correct and the tool is incomplete, so the shortfall is made up
 * here. Putting an `aria-label` on an already-correctly-named control would be
 * the tail wagging the dog, and it would have to be done once per field forever.
 *
 * Three clauses, because one string cannot say three things:
 *
 * - the wrapping label's WHOLE text equals the name — which covers a name
 *   sitting in a nested `<span>`, and one split across several elements;
 * - some element inside the wrapping label has exactly that text — which covers
 *   a label wrapping a native `<select>`, whose `<option>` text would otherwise
 *   be concatenated into the label's string value and equal nothing;
 * - the control's `id` is the `for` of a label with that text — the associated
 *   form, which is how a field states its name when the label cannot enclose it.
 *
 * They overlap, and that costs nothing: an XPath union evaluates to a node-SET,
 * so a control several clauses reach is still returned once. A label carrying
 * BOTH direct text and a span cannot match twice for the same reason.
 */
function labelledControlSelector(name: string): string {
  const literal = xpathStringLiteral(name);
  return LABELLABLE_CONTROLS.flatMap((control) => [
    `.//${control}[ancestor::label[normalize-space(.) = ${literal}]]`,
    `.//${control}[ancestor::label[.//*[normalize-space(text()) = ${literal}]]]`,
    `.//${control}[@id = (//label[normalize-space(.) = ${literal}]/@for)]`,
  ]).join(' | ');
}

/**
 * A focused accessibility transport: how to build an accessible-name selector
 * and how to read a checkbox's checked state on that platform. Adding a target
 * on a new platform is additive: register its adapter key centrally and add the
 * corresponding focused strategy here.
 */
export interface LocatorStrategy {
  accessibleNameSelector(name: string): string;
  /**
   * The EXTRA query a form control named by a `<label>` — wrapping it, or
   * associated by `for` — needs on this platform, or `null` where the
   * platform's own name query already finds it. See
   * {@link labelledControlSelector} for what web is missing.
   */
  labelledControlSelector(name: string): string | null;
  selectedMarkerSelector(): string;
  readonly accessibleNameAttribute: string;
  isChecked(element: WebdriverIO.Element): Promise<boolean>;
  isEnabled(element: WebdriverIO.Element): Promise<boolean>;
  isFocused(element: WebdriverIO.Element): Promise<boolean>;
  isSelected(element: WebdriverIO.Element): Promise<boolean>;
}

const LOCATOR_STRATEGIES: Record<AccessibilityAdapterKey, LocatorStrategy> = {
  // Web (live, proven): WAI-ARIA accessible-name query + the DOM `checked`
  // property. The query is WDIO's own `aria/` union, expanded here so its two
  // quadratic clauses can be made linear without changing what they match —
  // see {@link webAccessibleNameSelector}.
  'web-aria': {
    accessibleNameSelector: webAccessibleNameSelector,
    labelledControlSelector,
    selectedMarkerSelector: () => '[role="treeitem"][aria-selected="true"]',
    accessibleNameAttribute: 'aria-label',
    isChecked: readWebCheckboxChecked,
    isEnabled: readWebEnabled,
    isFocused: (element) => element.isFocused(),
    isSelected: async (element) =>
      (await element.getAttribute('aria-selected')) === 'true',
  },
  // macOS (live, proven): Appium Mac2 exposes the accessible name as the
  // XCUIElement `title`, WAI-ARIA selection as the supported native `selected`
  // state, and checkbox state as a "0"/"1" `value`.
  'macos-xctest': {
    accessibleNameSelector: (name) =>
      `-ios predicate string:title == '${escapeMac2PredicateString(name)}'`,
    // The native trees expose a control's own name, so nothing is missing.
    labelledControlSelector: () => null,
    selectedMarkerSelector: () => '-ios predicate string:selected == 1',
    accessibleNameAttribute: 'title',
    isChecked: readXcTestCheckboxValue,
    isEnabled: (element) => element.isEnabled(),
    isFocused: async (element) =>
      (await element.getAttribute('focused')) === 'true',
    isSelected: async (element) =>
      (await element.getAttribute('selected')) === 'true',
  },
  // iOS: XCUITest exposes the accessible name as `name`/`label` (NOT the Mac2
  // `title`) and a switch's state as a "0"/"1" `value` like Mac2. UNVERIFIED
  // without a device — no iOS run has exercised it yet.
  'ios-xctest': {
    accessibleNameSelector: (name) =>
      `-ios predicate string:name == '${escapeMac2PredicateString(name)}'`,
    // The native trees expose a control's own name, so nothing is missing.
    labelledControlSelector: () => null,
    selectedMarkerSelector: () => '-ios predicate string:selected == 1',
    accessibleNameAttribute: 'name',
    isChecked: readXcTestCheckboxValue,
    isEnabled: (element) => element.isEnabled(),
    isFocused: async (element) =>
      (await element.getAttribute('focused')) === 'true',
    isSelected: async (element) =>
      (await element.getAttribute('selected')) === 'true',
  },
  // Android: UiAutomator2 matches the accessibility content-description and
  // reports the checked state as a "true"/"false" `checked` attribute.
  // UNVERIFIED without a device.
  'android-uiautomator': {
    accessibleNameSelector: (name) =>
      `android=new UiSelector().description("${escapeUiAutomatorString(name)}")`,
    // The native trees expose a control's own name, so nothing is missing.
    labelledControlSelector: () => null,
    selectedMarkerSelector: () => 'android=new UiSelector().selected(true)',
    accessibleNameAttribute: 'content-desc',
    isChecked: readUiAutomatorChecked,
    isEnabled: (element) => element.isEnabled(),
    isFocused: async (element) =>
      (await element.getAttribute('focused')) === 'true',
    isSelected: async (element) =>
      (await element.getAttribute('selected')) === 'true',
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

/**
 * The extra query a form control named by a `<label>` needs — wrapping it or
 * associated by `for` — or `null` where {@link selectorForAccessibleName}
 * already reaches it.
 */
export function selectorForLabelledControlName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): string | null {
  return locatorStrategyFor(target, automationProfile).labelledControlSelector(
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
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('Element is missing its accessible name');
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

/**
 * Merge the results of the selectors that together mean "named X", keeping the
 * first occurrence of each element AS THE DRIVER IDENTIFIES IT.
 *
 * WebDriver says a driver hands back the same element id for the same node
 * throughout a session, and where that holds this is the whole answer.
 * Anything without an id — a test double — is passed through untouched rather
 * than being collapsed with its neighbours.
 *
 * It is not the whole answer everywhere: see
 * {@link dedupeElementsByNodeIdentity} for the driver that breaks the rule.
 */
export function dedupeElements<Element>(
  elements: readonly Element[],
): readonly Element[] {
  const seen = new Set<string>();
  const unique: Element[] = [];
  for (const element of elements) {
    const id = (element as { readonly elementId?: unknown }).elementId;
    if (typeof id === 'string') {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    unique.push(element);
  }
  return unique;
}

export function findAllByAccessibleName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<readonly WebdriverIO.Element[]>;
export function findAllByAccessibleName<Element>(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<readonly Element[]>;
export async function findAllByAccessibleName<Element>(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  root?: AccessibleNameSearchRoot<Element>,
): Promise<readonly Element[]> {
  const selector = selectorForAccessibleName(target, automationProfile, name);
  return findAllElements(
    root ?? (browser as unknown as AccessibleNameSearchRoot<Element>),
    selector,
  );
}

/**
 * Everything named `name` — INCLUDING a form control named only by a `<label>`
 * (wrapping it, or associated by `for`), which the platform's own name query
 * cannot see on web (see {@link labelledControlSelector}).
 *
 * Both questions are asked together, the platform's own first, and the answers
 * are merged: the supplement can only ever ADD to what the platform found. An
 * element both reach appears once — {@link dedupeElements} recognises it by the
 * element id WebDriver keeps stable for a node throughout a session.
 *
 * The result is deliberately UNFILTERED, because "which of these is the control"
 * is a different question per caller: a property lookup keeps anything
 * interactive (a button, a combobox, a role-bearing div), while
 * {@link findAllFormControlsByAccessibleName} keeps only what a form control is.
 */
export async function findAllByAccessibleNameOrWrappingLabel(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  root: AccessibleNameSearchRoot<WebdriverIO.Element>,
): Promise<readonly WebdriverIO.Element[]> {
  const labelled = selectorForLabelledControlName(
    target,
    automationProfile,
    name,
  );
  const [named, wrapped] = await Promise.all([
    findAllByAccessibleName(target, automationProfile, name, root),
    labelled === null
      ? Promise.resolve<readonly WebdriverIO.Element[]>([])
      : findAllElements<WebdriverIO.Element>(root, labelled),
  ]);
  return dedupeElementsByNodeIdentity([...named, ...wrapped]);
}

/**
 * Collapse references that point at the SAME NODE, by asking the document.
 *
 * The element id is the cheap answer and it is tried first. It is also, on one
 * driver here, the wrong one: the packaged macOS app's WebView mints a FRESH
 * reference for every query, so the single `<input>` that both "named X" and
 * "labelled X" reach comes back as two ids and reads as an ambiguity. Measured:
 * 37 of the 38 remaining failures in one macOS run were a control reported
 * twice — `<input> at 960,157 16x17 showing "48" AND <input> at 960,157 16x17
 * showing "48"`, the same element to the pixel and to the digit.
 *
 * So the document is asked instead: `===` between two references is the only
 * test of node identity that no driver can get wrong. It costs one round trip
 * and is paid ONLY when the id pass leaves more than one candidate — which on a
 * conformant driver is exactly when there is a real ambiguity to describe, and
 * never on the common path.
 *
 * If the page cannot answer, the id-based result stands: a duplicate reported
 * as an ambiguity is a bad message, but a lookup that throws where it used to
 * work is worse.
 */
async function dedupeElementsByNodeIdentity(
  elements: readonly WebdriverIO.Element[],
): Promise<readonly WebdriverIO.Element[]> {
  const byId = dedupeElements(elements);
  if (byId.length <= 1) return byId;
  try {
    const firstOccurrences = await browser.execute(
      (...nodes: unknown[]) => {
        const seen: unknown[] = [];
        const indexes: number[] = [];
        nodes.forEach((node, index) => {
          if (seen.some((other) => other === node)) return;
          seen.push(node);
          indexes.push(index);
        });
        return indexes;
      },
      ...(byId as unknown as unknown[]),
    );
    if (!Array.isArray(firstOccurrences)) return byId;
    const distinct = firstOccurrences
      .map((index) => byId[index])
      .filter(
        (element): element is WebdriverIO.Element => element !== undefined,
      );
    return distinct.length === 0 ? byId : distinct;
  } catch {
    return byId;
  }
}

/**
 * The FORM CONTROLS named `name` — an `input`, `select` or `textarea` and
 * nothing else.
 *
 * For a caller that needs the ELEMENT rather than a `PropertyControl`, because
 * it is going to choose an option through it or read its tag. The label text
 * element that `aria/` answers with for a wrapping label is not a form control
 * and drops out here, which is the whole point: without this the caller sees a
 * `<span>`, or — once the supplement exists but is not asked for — nothing at
 * all.
 *
 * Returns every match rather than asserting one, so the caller keeps its own
 * "one or none" decision and the wording of its own error.
 */
export async function findAllFormControlsByAccessibleName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  root: AccessibleNameSearchRoot<WebdriverIO.Element>,
): Promise<readonly WebdriverIO.Element[]> {
  const candidates = await findAllByAccessibleNameOrWrappingLabel(
    target,
    automationProfile,
    name,
    root,
  );
  const tags = await Promise.all(
    candidates.map(async (element) =>
      (await element.getTagName()).toLowerCase(),
    ),
  );
  const formControls: ReadonlySet<string> = new Set(LABELLABLE_CONTROLS);
  return candidates.filter((_, index) => formControls.has(tags[index] ?? ''));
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

export type AccessibleRole = 'button' | 'menuitem' | 'tab';

// WebDriverAgentMac's /name returns identifier; its public elementType is the role.
const MACOS_ELEMENT_TYPES: Readonly<Record<AccessibleRole, readonly string[]>> =
  {
    // XCTest exposes a semantic menu-trigger button as PopUpButton, not Button.
    button: ['9', '14'],
    menuitem: ['54'],
    tab: ['80'],
  };

/** Poll knobs and optional action roles for a named-control wait. */
export interface WaitForAccessibleNameOptions extends Omit<
  WaitUntilValueOptions,
  'description'
> {
  /** Constrain the intended action when a landmark shares its name. */
  readonly roles?: readonly AccessibleRole[];
}

export async function matchesAccessibleRole(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
  roles: readonly AccessibleRole[],
): Promise<boolean | null> {
  const adapter = accessibilityAdapterKey(target, automationProfile);
  if (adapter === 'macos-xctest') {
    const type = await element.getAttribute('elementType');
    return roles.some((role) => MACOS_ELEMENT_TYPES[role].includes(type ?? ''));
  }
  if (adapter === 'web-aria') {
    // Observe lifetime and role in one page task. The embedded provider turns
    // detached getAttribute requests into an unclassified WebKit exception.
    const state = await element.execute((control) => {
      if (!control.isConnected) return null;
      return {
        tag: control.tagName.toLowerCase(),
        role: control.getAttribute('role'),
        type: control.getAttribute('type'),
      };
    });
    if (state === null) return null;
    const explicit = state.role?.split(/\s+/)[0];
    if (explicit) return roles.some((role) => role === explicit);
    if (state.tag === 'button') return roles.includes('button');
    return (
      state.tag === 'input' &&
      roles.includes('button') &&
      ['button', 'submit', 'reset', 'image'].includes(state.type ?? 'text')
    );
  }
  const tag = (await element.getTagName()).toLowerCase();
  return roles.some((role) =>
    role === 'button'
      ? [
          'xcuielementtypebutton',
          'android.widget.button',
          'android.widget.imagebutton',
        ].includes(tag)
      : role === 'menuitem'
        ? tag === 'xcuielementtypemenuitem'
        : tag === 'xcuielementtypetab',
  );
}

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
        const roles = options.roles;
        if (roles !== undefined) {
          const retained = await Promise.all(
            matches.map((element) =>
              matchesAccessibleRole(target, automationProfile, element, roles),
            ),
          );
          if (retained.some((match) => match === null))
            return retryableObservation(
              new Error('Accessible action detached during role observation'),
            );
          matches = matches.filter((_, index) => retained[index]);
        }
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
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('DOM element returned a non-object bounding rect');
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  const { x, y, width, height } = candidate;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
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
