import {
  fitPickedPath,
  MAX_PICKED_PATH,
  type PickedElement,
} from '../bridge/protocol';

/** Page-authored strings are bounded before they leave the page. */
const MAX_NAME = 80;
const MAX_TAG = 32;
/** What the native toolbar shows for a picked element. */
export function describeElement(el: Element): PickedElement {
  const r = el.getBoundingClientRect();
  const tag = el.tagName.toLowerCase().slice(0, MAX_TAG);
  const label =
    el.getAttribute('aria-label') ||
    // innerText (rendered text) where the engine has it; textContent otherwise.
    ((el instanceof HTMLElement ? el.innerText : undefined) ?? el.textContent ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40) ||
    el.id ||
    tag;
  return {
    name: label.slice(0, MAX_NAME),
    tag,
    path: fitPickedPath(pathParts(el), MAX_PICKED_PATH),
    rect: { x: r.x, y: r.y, width: r.width, height: r.height },
  };
}

function pathParts(el: Element): string[] {
  const parts: string[] = [];
  for (
    let node: Element | null = el;
    node && node !== document.body && parts.length < 6;
    node = node.parentElement
  ) {
    const tag = node.tagName.toLowerCase();
    const siblings = node.parentElement
      ? [...node.parentElement.children].filter((c) => c.tagName === node!.tagName)
      : [];
    parts.unshift(
      siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag,
    );
  }
  return parts;
}
