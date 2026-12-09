// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveCaptureRoot } from '../src/pipeline/resolve-root';

const parked = () =>
  (globalThis as unknown as Record<string, Element | undefined>).root;

describe('resolveCaptureRoot', () => {
  beforeEach(() => {
    document.body.innerHTML = `<main><section class="hero">A</section><section class="hero" id="b">B</section></main>`;
    delete (globalThis as unknown as Record<string, unknown>).root;
  });

  it('parks the first element a CSS selector matches anywhere in the body', () => {
    expect(resolveCaptureRoot({ selector: '.hero', key: 'root' })).toBe(true);
    expect(parked()?.textContent).toBe('A');
    expect(resolveCaptureRoot({ selector: 'body', key: 'root' })).toBe(true);
    expect(parked()).toBe(document.body);
  });

  it('refuses a selector that matches nothing, or is not one', () => {
    expect(resolveCaptureRoot({ selector: '.missing', key: 'root' })).toBe(
      false,
    );
    expect(resolveCaptureRoot({ selector: 'head', key: 'root' })).toBe(false);
    expect(resolveCaptureRoot({ selector: '[[', key: 'root' })).toBe(false);
    expect(parked()).toBeUndefined();
  });

  it('still reads a structural path from the body down', () => {
    expect(
      resolveCaptureRoot({
        path: 'main > section:nth-of-type(2)',
        key: 'root',
      }),
    ).toBe(true);
    expect(parked()?.id).toBe('b');
    expect(resolveCaptureRoot({ path: 'section', key: 'root' })).toBe(false);
  });
});
