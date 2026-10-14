// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPicker, type Picker } from '../src/picker/picker';
import type { PickerMessage } from '../src/bridge/protocol';

// The overlay's shadow root is closed; the test keeps the root it is handed.
const roots: ShadowRoot[] = [];
const attachShadow = Element.prototype.attachShadow;
const rects = new Map<Element, Partial<DOMRect>>();
const live: Picker[] = [];

const PILL: Partial<DOMRect> & { width: number; height: number } = { width: 150, height: 28 };
const INK = /#111318|rgb\(17, 19, 24\)/i;
const WHITE = /#fff\b|#ffffff|rgb\(255, 255, 255\)|white/i;

beforeEach(() => {
  roots.length = 0;
  rects.clear();
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
    this: Element,
    init: ShadowRootInit,
  ) {
    const root = attachShadow.call(this, init);
    roots.push(root);
    return root;
  });
  // jsdom lays nothing out: elements report the rect a test gives them, and
  // the pill reports a fixed size so its placement can be checked.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      const isPill = this.getAttribute('role') === 'toolbar';
      const r = rects.get(this) ?? (isPill ? PILL : {});
      const { x = 0, y = 0, width = 0, height = 0 } = r;
      return {
        x,
        y,
        width,
        height,
        left: x,
        top: y,
        right: x + width,
        bottom: y + height,
        toJSON: () => ({}),
      } as DOMRect;
    },
  );
});
afterEach(() => {
  for (const picker of live.splice(0)) {
    picker.setPicking(false);
    picker.clearSelection();
  }
  vi.restoreAllMocks();
});

function setup(rect: Partial<DOMRect> = { x: 100, y: 100, width: 200, height: 50 }) {
  document.body.innerHTML = `<main><button id="b"><span id="s">Go</span></button></main>`;
  const messages: PickerMessage[] = [];
  const picker = createPicker((m) => messages.push(m));
  live.push(picker);
  const span = document.getElementById('s')!;
  rects.set(span, rect);
  return { picker, messages, span };
}
const click = (el: Element) =>
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
const move = (el: Element) => el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
const root = () => roots.at(-1)!;
const parts = () => {
  const [hover, selected, label, pill] = [...root().children] as HTMLElement[];
  return { hover: hover!, selected: selected!, label: label!, pill: pill! };
};
const button = (name: string) =>
  [...root().querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;

describe('picker overlay', () => {
  it('draws the selection in ink with a white halo and a light wash, never blue', () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    click(span);
    move(span);
    const { hover, selected, label, pill } = parts();
    expect(selected.style.borderStyle).toBe('solid');
    expect(selected.style.borderWidth).toBe('1.5px');
    expect(selected.style.borderColor).toMatch(INK);
    expect(selected.style.boxShadow).toMatch(WHITE);
    expect(selected.style.background).toMatch(/rgba\(17, 19, 24, 0?\.06\)/);
    expect(hover.style.borderStyle).toBe('dashed');
    expect(hover.style.borderWidth).toBe('1.5px');
    expect(hover.style.borderColor).toMatch(INK);
    expect(hover.style.boxShadow).toMatch(WHITE);
    expect(hover.style.backgroundColor === '' || hover.style.background.includes('transparent')).toBe(true);
    expect(label.style.backgroundColor).toMatch(INK);
    expect(label.style.color).toMatch(WHITE);
    expect(label.style.borderRadius).toBe('6px');
    expect(label.textContent).toBe('span · 200×50');
    expect(pill.style.backgroundColor).toMatch(INK);
    expect(pill.style.color).toMatch(WHITE);
    expect(pill.style.borderRadius).toBe('8px');
  });

  it('carries no blue in the overlay source', () => {
    const source = readFileSync(join(__dirname, '../src/picker/overlay.ts'), 'utf8');
    expect(source).not.toMatch(/59\s*,\s*130\s*,\s*246|#3b82f6|\bblue\b/i);
  });

  it('hangs the action pill below the selection, right-aligned to it', () => {
    const { picker, span } = setup({ x: 100, y: 100, width: 200, height: 50 });
    picker.setPicking(true);
    click(span);
    const { pill } = parts();
    expect(pill.style.display).toBe('flex');
    expect(pill.style.left).toBe(`${300 - PILL.width}px`);
    expect(pill.style.top).toBe(`${150 + 6}px`);
    expect(button('Insert')).toBeInstanceOf(HTMLButtonElement);
    expect(button('Copy')).toBeInstanceOf(HTMLButtonElement);
    expect(button('Clear selection')).toBeInstanceOf(HTMLButtonElement);
  });

  it('flips the pill above the selection near the bottom edge', () => {
    // jsdom's viewport is 1024 × 768.
    const { picker, span } = setup({ x: 400, y: 720, width: 100, height: 40 });
    picker.setPicking(true);
    click(span);
    const { pill } = parts();
    expect(pill.style.top).toBe(`${720 - 6 - PILL.height}px`);
    expect(pill.style.left).toBe(`${500 - PILL.width}px`);
  });

  it('keeps the pill inside the viewport horizontally', () => {
    const { picker, span } = setup({ x: 0, y: 10, width: 40, height: 20 });
    picker.setPicking(true);
    click(span);
    expect(parts().pill.style.left).toBe('4px');
  });

  it('posts the action for a trusted click and ignores an untrusted one', () => {
    const { picker, span, messages } = setup();
    picker.setPicking(true);
    click(span);
    const before = messages.length;
    // jsdom cannot produce a trusted event; a synthesized click must do nothing.
    const bubbled = vi.fn();
    document.addEventListener('click', bubbled);
    button('Insert').click();
    button('Copy').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    document.removeEventListener('click', bubbled);
    expect(messages.length).toBe(before);
    expect(bubbled).not.toHaveBeenCalled();
    // The selection is still the span: a click on the pill is never a page pick.
    expect(messages.at(-1)).toMatchObject({ type: 'selection', selection: { tag: 'span' } });
  });

  it('keeps the selection outline and pill after picking is turned off', () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    click(span);
    move(span);
    picker.setPicking(false);
    const host = document.querySelector('[data-crystal-capture-ignore]');
    expect(host).not.toBeNull();
    const { hover, selected, pill } = parts();
    expect(hover.style.display).toBe('none');
    expect(selected.style.display).toBe('block');
    expect(pill.style.display).toBe('flex');
    picker.clearSelection();
    expect(document.querySelector('[data-crystal-capture-ignore]')).toBeNull();
  });

  it('marks the pill busy: a spinner shows and its buttons are disabled', () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    click(span);
    const release = picker.markBusy();
    expect(button('Insert').disabled).toBe(true);
    expect(button('Copy').disabled).toBe(true);
    expect(root().querySelector('[role="progressbar"]')).not.toBeNull();
    expect((root().querySelector('[role="progressbar"]') as HTMLElement).style.display).not.toBe('none');
    release();
    release(); // idempotent
    expect(button('Insert').disabled).toBe(false);
    expect((root().querySelector('[role="progressbar"]') as HTMLElement).style.display).toBe('none');
  });

  it('hides the pill and label when the selection is scrolled out of view', () => {
    const { picker, span } = setup({ x: 100, y: -400, width: 200, height: 50 });
    picker.setPicking(true);
    click(span);
    const { pill, label, selected } = parts();
    expect(pill.style.display).toBe('none');
    expect(label.style.display).toBe('none');
    expect(selected.style.display).toBe('block');
    rects.set(span, { x: 100, y: 100, width: 200, height: 50 });
    window.dispatchEvent(new Event('scroll'));
    expect(pill.style.display).toBe('flex');
  });

  it('setBusy (the editor busy for the whole operation) shows the spinner and disables actions', () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    click(span);
    const spinner = () => root().querySelector('[role="progressbar"]') as HTMLElement;
    picker.setBusy(true);
    picker.setBusy(true);
    expect(spinner().style.display).not.toBe('none');
    expect(button('Insert').disabled).toBe(true);
    expect(button('Copy').disabled).toBe(true);
    // A capture's own busy mark nests inside the editor's.
    picker.markBusy()();
    expect(button('Insert').disabled).toBe(true);
    picker.setBusy(false);
    expect(spinner().style.display).toBe('none');
    expect(button('Copy').disabled).toBe(false);
  });
});
