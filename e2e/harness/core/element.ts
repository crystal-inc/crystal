import { browser } from "@wdio/globals";

import type { E2ETarget } from "./target.js";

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

export function selectorForAccessibleName(
  target: Readonly<E2ETarget>,
  name: string,
): string {
  if (target.os === "macos") {
    return `-ios predicate string:title == '${escapeMac2PredicateString(name)}'`;
  }

  return `aria/${name}`;
}

export async function findAllByAccessibleName<Element>(
  target: Readonly<E2ETarget>,
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<readonly Element[]> {
  const selector = selectorForAccessibleName(target, name);
  const query = root.$$(selector);
  const matches = isWdioQuery(query) ? await query.getElements() : await query;
  return Array.from(matches);
}

export async function findUniqueByAccessibleName<Element>(
  target: Readonly<E2ETarget>,
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<Element> {
  const matches = await findAllByAccessibleName(target, name, root);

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

export async function isCheckboxChecked(
  target: Readonly<E2ETarget>,
  element: WebdriverIO.Element,
): Promise<boolean> {
  if (target.os === "macos") {
    const value = await element.getAttribute("value");
    if (value === "1") return true;
    if (value === "0") return false;
    throw new Error(
      `Mac2 checkbox value must be "0" or "1"; received ${JSON.stringify(value)}`,
    );
  }

  const checked = await element.getAttribute("checked");
  if (checked === "true") return true;
  if (checked === null) return false;
  throw new Error(
    `Web checkbox checked attribute must be "true" or null; received ${JSON.stringify(checked)}`,
  );
}
