import { browser } from "@wdio/globals";

import { currentTarget, type E2ETarget } from "./target.js";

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

function isWdioQuery<Element>(
  query: AccessibleNameQuery<Element>,
): query is WdioAccessibleNameQuery<Element> {
  return "getElements" in query;
}

function escapePredicateString(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'")
    .replaceAll("\b", "\\b")
    .replaceAll("\f", "\\f")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t")
    .replaceAll("\0", "\\0");
}

export function selectorForAccessibleName(
  target: Readonly<E2ETarget>,
  name: string,
): string {
  if (target.os === "macos") {
    return `-ios predicate string:label == '${escapePredicateString(name)}'`;
  }

  return `aria/${name}`;
}

export function findAllByAccessibleName(
  name: string,
): Promise<readonly WebdriverIO.Element[]>;
export function findAllByAccessibleName<Element>(
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<readonly Element[]>;
export async function findAllByAccessibleName(
  name: string,
  root?: AccessibleNameSearchRoot<unknown>,
): Promise<readonly unknown[]> {
  const selector = selectorForAccessibleName(currentTarget(), name);
  const searchRoot: AccessibleNameSearchRoot<unknown> = root ?? browser;
  const query = searchRoot.$$(selector);
  const matches = isWdioQuery(query) ? await query.getElements() : await query;
  return Array.from(matches);
}

export function findUniqueByAccessibleName(
  name: string,
): Promise<WebdriverIO.Element>;
export function findUniqueByAccessibleName<Element>(
  name: string,
  root: AccessibleNameSearchRoot<Element>,
): Promise<Element>;
export async function findUniqueByAccessibleName(
  name: string,
  root?: AccessibleNameSearchRoot<unknown>,
): Promise<unknown> {
  const matches =
    root === undefined
      ? await findAllByAccessibleName(name)
      : await findAllByAccessibleName(name, root);

  if (matches.length !== 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }

  return matches[0];
}
