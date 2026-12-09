/**
 * The element between `target` and `boundary` (exclusive) that scrolls its own content along an
 * axis: its overflow is `auto` or `scroll` and its content is larger than its box. A surface that
 * claims the wheel or the press for itself (a pannable canvas) leaves both to such an element, so
 * a list or a code block inside it scrolls like anywhere else.
 */
export function nestedScrollContainer(
  target: EventTarget | null,
  boundary: Element,
  axis: 'x' | 'y' | 'any' = 'any',
): HTMLElement | null {
  let element = target instanceof Element ? target : null;
  while (element && element !== boundary) {
    if (element instanceof HTMLElement && scrolls(element, axis))
      return element;
    element = element.parentElement;
  }
  return null;
}

function scrolls(element: HTMLElement, axis: 'x' | 'y' | 'any'): boolean {
  const style = getComputedStyle(element);
  const y =
    /(auto|scroll)/.test(style.overflowY) &&
    element.scrollHeight > element.clientHeight;
  const x =
    /(auto|scroll)/.test(style.overflowX) &&
    element.scrollWidth > element.clientWidth;
  return axis === 'y' ? y : axis === 'x' ? x : x || y;
}
