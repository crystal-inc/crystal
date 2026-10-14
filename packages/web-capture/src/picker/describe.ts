import type { PickedElement } from '../bridge/protocol';

/** What the native toolbar shows for a picked element. */
export function describeElement(el: Element): PickedElement {
  const r = el.getBoundingClientRect();
  const label =
    el.getAttribute('aria-label') ||
    // innerText (rendered text) where the engine has it; textContent otherwise.
    ((el instanceof HTMLElement ? el.innerText : undefined) ?? el.textContent ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40) ||
    el.id ||
    el.tagName.toLowerCase();
  return {
    name: label,
    tag: el.tagName.toLowerCase(),
    path: pathOf(el),
    rect: { x: r.x, y: r.y, width: r.width, height: r.height },
  };
}

function pathOf(el: Element): string {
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
  return parts.join(' > ');
}
