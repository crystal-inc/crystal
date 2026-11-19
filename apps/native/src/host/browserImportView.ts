import type { BrowserImportView } from '@repo/api-contracts';

type ImportStep = NonNullable<BrowserImportView['steps']>[number];

export type ImportViewAction = Readonly<{
  origin: string;
  timeoutMs: number;
  viewportOnly: boolean;
  step: ImportStep | ({ action: 'expect' } & BrowserImportView['expect']);
}>;

export type ImportViewActionResult =
  | { href: string; timeOrigin: number }
  | 'unexpected-origin'
  | 'invalid-selector'
  | 'unsupported-element'
  | 'not-found';

/** Runs in the guest's isolated world. The agent supplies data, never JavaScript. */
export async function performImportViewAction({
  origin,
  timeoutMs,
  viewportOnly,
  step,
}: ImportViewAction): Promise<ImportViewActionResult> {
  const deadline = performance.now() + timeoutMs;
  do {
    if (location.origin !== origin) return 'unexpected-origin';
    let matches: NodeListOf<Element>;
    try {
      matches = document.querySelectorAll(step.selector);
    } catch {
      return 'invalid-selector';
    }
    const visible = [...matches].filter((element) => {
      const style = getComputedStyle(element);
      const hasVisibleRect = [...element.getClientRects()].some(
        ({ width, height, top, right, bottom, left }) =>
          width > 0 &&
          height > 0 &&
          (!viewportOnly ||
            step.action !== 'expect' ||
            (top < innerHeight &&
              bottom > 0 &&
              left < innerWidth &&
              right > 0)),
      );
      return (
        hasVisibleRect &&
        style.visibility === 'visible' &&
        Number(style.opacity) > 0 &&
        (element.checkVisibility?.({ opacityProperty: true }) ?? true)
      );
    });
    const element = visible.length === 1 ? visible[0] : undefined;
    if (element) {
      if (step.action === 'expect') {
        const text =
          element instanceof HTMLElement
            ? element.innerText
            : element.textContent;
        if (!step.text || text?.includes(step.text))
          return { href: location.href, timeOrigin: performance.timeOrigin };
      } else if (!element.matches(':disabled, [aria-disabled="true"]')) {
        if (!(element instanceof HTMLElement)) return 'unsupported-element';
        if (step.action === 'click') {
          element.click();
          return { href: location.href, timeOrigin: performance.timeOrigin };
        }
        let valuePrototype: object;
        if (element instanceof HTMLInputElement) {
          if (
            !['text', 'search', 'email', 'tel', 'url', 'number'].includes(
              element.type,
            )
          )
            return 'unsupported-element';
          valuePrototype = HTMLInputElement.prototype;
        } else if (element instanceof HTMLTextAreaElement) {
          valuePrototype = HTMLTextAreaElement.prototype;
        } else {
          return 'unsupported-element';
        }
        if (element.hasAttribute('readonly')) return 'unsupported-element';
        const setValue = Object.getOwnPropertyDescriptor(
          valuePrototype,
          'value',
        )?.set;
        if (!setValue) return 'unsupported-element';
        setValue.call(element, step.value);
        element.dispatchEvent(
          new Event('input', { bubbles: true, composed: true }),
        );
        element.dispatchEvent(new Event('change', { bubbles: true }));
        return { href: location.href, timeOrigin: performance.timeOrigin };
      }
    }
    if (performance.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 75));
  } while (performance.now() < deadline);
  return 'not-found';
}
