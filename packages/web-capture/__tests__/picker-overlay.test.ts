// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPicker, type Picker } from '../src/picker/picker';
import { describeElement, elementHint } from '../src/picker/describe';
import { PICKER_ACCENT } from '../src/picker/overlay';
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
/** Each target's FILL (the box over its border box), the label and the pill. */
const parts = () => {
  const [hover, selected, label, pill] = [...root().children] as HTMLElement[];
  const fill = (layer: HTMLElement) => layer.querySelector<HTMLElement>('[data-part="box"]')!;
  return { hover: fill(hover!), selected: fill(selected!), label: label!, pill: pill! };
};
const button = (name: string) =>
  [...root().querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const key = (k: string) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const piece = (box: HTMLElement, part: 'padding' | 'content' | 'edge') =>
  box.closest('[data-kind]')!.querySelector<HTMLElement>(`[data-part="${part}"]`)!;
/** The app's `--accent` violet, which the target is painted in. */
const ACCENT = /rgba?\(124, ?91, ?245/;
/** The alpha of an `rgba(124, 91, 245, a)` accent tint. */
const accentAlpha = (css: string) =>
  Number(/rgba\(124, ?91, ?245, ?([\d.]+)\)/.exec(css)?.[1] ?? NaN);

describe('picker overlay', () => {
  it('paints the selection on the element in the accent, with a two-tone halo, never as a bare frame', () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    click(span);
    const { selected, label, pill } = parts();
    expect(selected.style.display).toBe('block');
    expect(piece(selected, 'content').style.backgroundColor).toMatch(ACCENT);
    expect(piece(selected, 'edge').style.boxShadow).toMatch(/inset/);
    expect(piece(selected, 'edge').style.boxShadow).toMatch(ACCENT);
    // White inside, ink outside: the edge reads on light and dark pages alike.
    expect(piece(selected, 'edge').style.boxShadow).toMatch(WHITE);
    expect(piece(selected, 'edge').style.boxShadow).toMatch(/rgba\(17, ?19, ?24, ?/);
    expect(label.style.backgroundColor).toMatch(INK);
    expect(label.style.color).toMatch(WHITE);
    expect(label.style.borderRadius).toBe('6px');
    expect(label.textContent).toBe('span · text “Go” · 200×50');
    expect(pill.style.backgroundColor).toMatch(INK);
    expect(pill.style.color).toMatch(WHITE);
    expect(pill.style.borderRadius).toBe('8px');
  });

  it('fills the border box with its own corners, the padding band and the content box', () => {
    const { picker, span } = setup({ x: 100, y: 100, width: 200, height: 50 });
    span.style.cssText =
      'padding:10px 20px;border:2px solid;border-top-left-radius:12px;border-bottom-right-radius:50%;clip-path:inset(1px round 4px)';
    picker.setPicking(true);
    click(span);
    const { selected } = parts();
    expect([selected.style.left, selected.style.top, selected.style.width, selected.style.height])
      .toEqual(['100px', '100px', '200px', '50px']);
    // Horizontal radii, then vertical; a percentage resolves against the box's own sides.
    expect(selected.style.borderRadius).toBe('12px 0px 100px 0px / 12px 0px 25px 0px');
    expect(selected.style.clipPath).toBe('inset(1px round 4px)');
    const content = piece(selected, 'content');
    expect([content.style.left, content.style.top, content.style.width, content.style.height])
      .toEqual(['22px', '12px', '156px', '26px']);
    // The content box's corners are the border box's minus the band.
    expect(content.style.borderRadius).toBe('0px 0px 78px 0px / 0px 0px 13px 0px');
    const band = piece(selected, 'padding');
    expect(band.style.display).toBe('block');
    expect(band.style.backgroundColor).toMatch(ACCENT);
    // The content box reads apart from the band by tint strength alone.
    expect(accentAlpha(content.style.backgroundColor)).toBeGreaterThan(
      accentAlpha(band.style.backgroundColor) * 1.5,
    );
    expect(band.style.clipPath).toContain('evenodd');
    expect(band.style.clipPath).toContain('22px 12px, 22px 38px, 178px 38px, 178px 12px');
  });

  it('draws no band for an element without padding or border, and skips an SVG clip reference', () => {
    const { picker, span } = setup();
    span.style.cssText = 'clip-path:url(#mask)';
    picker.setPicking(true);
    click(span);
    const { selected } = parts();
    expect(piece(selected, 'padding').style.display).toBe('none');
    expect(selected.style.clipPath).toBe('');
    const content = piece(selected, 'content');
    expect([content.style.width, content.style.height]).toEqual(['200px', '50px']);
  });

  it('tells hover from the selection: a lighter wash and a fainter edge', async () => {
    const { picker, span } = setup();
    document.body.insertAdjacentHTML('beforeend', '<p id="other">Other</p>');
    const other = document.getElementById('other')!;
    rects.set(other, { x: 10, y: 300, width: 300, height: 20 });
    picker.setPicking(true);
    click(span);
    move(other);
    await frame();
    const { hover, selected } = parts();
    expect(hover.style.display).toBe('block');
    expect(hover.style.top).toBe('300px');
    const hoverTint = accentAlpha(piece(hover, 'content').style.backgroundColor);
    const selectedTint = accentAlpha(piece(selected, 'content').style.backgroundColor);
    // Visible on a busy or colourful background, yet lighter than the selection.
    expect(hoverTint).toBeGreaterThanOrEqual(0.15);
    expect(selectedTint).toBeGreaterThan(hoverTint * 1.5);
    expect(piece(selected, 'edge').style.boxShadow).toMatch(/^inset 0(px)? 0(px)? 0(px)? 2px rgb\(124, ?91, ?245\)/);
    expect(piece(hover, 'edge').style.boxShadow).toMatch(/^inset 0(px)? 0(px)? 0(px)? 1\.5px rgba\(124, ?91, ?245, ?0?\.\d+\)/);
    expect(piece(hover, 'edge').style.boxShadow).toMatch(/rgba?\(255, ?255, ?255/);
    // Hovering the selection itself does not stack a second wash on it.
    move(span);
    await frame();
    expect(hover.style.display).toBe('none');
  });

  it('redraws hover at most once per animation frame', async () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    await frame();
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    move(span);
    move(document.getElementById('b')!);
    move(span);
    expect(raf).toHaveBeenCalledTimes(1);
    expect(parts().hover.style.display).toBe('none');
    await frame();
    expect(parts().hover.style.display).toBe('block');
  });

  it.each([
    ['<img id="t" alt="Team photo at the offsite">', 'img · image “Team photo at the offsite” · 320×200', 320],
    ['<p id="t">We build <b>tools</b> for people who make interfaces</p>', 'p · text “We build tools for people w…” · 320×200', 320],
    ['<button id="t">Get started</button>', 'button · “Get started” · 320×200', 320],
    ['<section id="t"><h2>Pricing</h2><div>Plans</div></section>', 'section · whole section · 1000×200', 1000],
    ['<div id="t"><h2>Pricing</h2><div>Plans</div></div>', 'div · whole section · 1000×200', 1000],
    ['<nav id="t"><a>Home</a><a>Docs</a></nav>', 'nav · navigation · 320×200', 320],
    ['<div id="t"><div>a</div><div>b</div><div>c</div></div>', 'div · group of 3 · 320×200', 320],
  ])('names what is hovered: %s', async (html, text, width) => {
    document.body.innerHTML = html;
    const picker = createPicker(() => {});
    live.push(picker);
    const target = document.getElementById('t')!;
    rects.set(target, { x: 10, y: 100, width, height: 200 });
    picker.setPicking(true);
    move(target);
    await frame();
    expect(parts().label.textContent).toBe(text);
  });

  it('names the body as the whole page', async () => {
    const { picker } = setup();
    rects.set(document.body, { x: 0, y: 0, width: 1024, height: 768 });
    picker.setPicking(true);
    move(document.body);
    await frame();
    expect(parts().label.textContent).toBe('body · whole page · 1024×768');
  });

  it('moves the fill and the label with ArrowUp / ArrowDown', async () => {
    const { picker, span } = setup({ x: 110, y: 110, width: 40, height: 20 });
    const btn = document.getElementById('b')!;
    rects.set(btn, { x: 100, y: 100, width: 120, height: 40 });
    picker.setPicking(true);
    move(span);
    await frame();
    click(span);
    key('ArrowUp');
    const { selected, label } = parts();
    expect([selected.style.left, selected.style.width]).toEqual(['100px', '120px']);
    expect(label.textContent).toBe('button · “Go” · 120×40');
    key('ArrowDown');
    expect([selected.style.left, selected.style.width]).toEqual(['110px', '40px']);
    expect(label.textContent).toBe('span · text “Go” · 40×20');
  });

  it('never lays a pattern over the content: both tints are flat and translucent', async () => {
    const { picker, span } = setup();
    span.style.cssText = 'padding:8px;border:1px solid';
    document.body.insertAdjacentHTML('beforeend', '<p id="other" style="padding:4px">Other</p>');
    const other = document.getElementById('other')!;
    rects.set(other, { x: 10, y: 300, width: 300, height: 20 });
    picker.setPicking(true);
    click(span);
    move(other);
    await frame();
    const { hover, selected } = parts();
    for (const box of [hover, selected]) {
      for (const part of ['padding', 'content', 'edge'] as const) {
        // No stripes, hatch or gradient anywhere over the element's own paint.
        expect(piece(box, part).style.backgroundImage).toBe('');
      }
      for (const part of ['padding', 'content'] as const) {
        const alpha = accentAlpha(piece(box, part).style.backgroundColor);
        // Translucent enough that a glyph keeps most of its contrast on light and dark alike.
        expect(alpha).toBeGreaterThan(0);
        expect(alpha).toBeLessThanOrEqual(0.35);
      }
    }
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

  it('hides the pill and label when the selection is scrolled out of view', async () => {
    const { picker, span } = setup({ x: 100, y: -400, width: 200, height: 50 });
    picker.setPicking(true);
    click(span);
    const { pill, label, selected } = parts();
    expect(pill.style.display).toBe('none');
    expect(label.style.display).toBe('none');
    expect(selected.style.display).toBe('block');
    rects.set(span, { x: 100, y: 100, width: 200, height: 50 });
    window.dispatchEvent(new Event('scroll'));
    await frame();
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

/** The containers a target's paint is nested in, outermost first, below its kind's layer. */
const clipsOf = (kind: 'hover' | 'selected') =>
  [...root().querySelectorAll<HTMLElement>(`[data-kind="${kind}"] [data-part="clip"]`)];
const fillOf = (kind: 'hover' | 'selected') =>
  root().querySelector<HTMLElement>(`[data-kind="${kind}"] [data-part="box"]`)!;
const box = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height];

describe('picker overlay: the painted area', () => {
  /** A rounded card that clips a square background laid absolutely over it (crystal.design's hero). */
  function card(cardStyle: string, backgroundStyle: string) {
    document.body.innerHTML = `<div id="card"><div id="mid"><div id="bg"></div></div></div>`;
    const picker = createPicker(() => {});
    live.push(picker);
    const cardEl = document.getElementById('card')!;
    const mid = document.getElementById('mid')!;
    const bg = document.getElementById('bg')!;
    cardEl.style.cssText = cardStyle;
    bg.style.cssText = backgroundStyle;
    rects.set(cardEl, { x: 100, y: 200, width: 400, height: 300 });
    rects.set(mid, { x: 100, y: 200, width: 400, height: 300 });
    rects.set(bg, { x: 90, y: 190, width: 420, height: 320 });
    picker.setPicking(true);
    click(bg);
    return { picker, bg };
  }

  it('clips the fill to a rounded overflow-hidden ancestor at its padding box and inner corners', () => {
    card(
      'position:relative;overflow:hidden;border:4px solid;border-top-left-radius:24px;border-top-right-radius:24px;border-bottom-right-radius:24px;border-bottom-left-radius:24px',
      'position:absolute;inset:-14px',
    );
    const clips = clipsOf('selected');
    expect(clips).toHaveLength(1);
    const [clip] = clips as [HTMLElement];
    expect(clip.style.overflow).toBe('hidden');
    // The card's padding box: its border box less the 4px border.
    expect(box(clip)).toEqual(['104px', '204px', '392px', '292px']);
    // Inner corners: 24px less the 4px border.
    expect(clip.style.borderRadius).toBe('20px 20px 20px 20px / 20px 20px 20px 20px');
    // The square fill sits inside, placed relative to the clip.
    expect(box(fillOf('selected'))).toEqual(['-14px', '-14px', '420px', '320px']);
  });

  it('lets an absolute element escape a non-positioned clipping ancestor', () => {
    card('overflow:hidden;border-top-left-radius:24px;border-top-right-radius:24px;border-bottom-right-radius:24px;border-bottom-left-radius:24px', 'position:absolute;inset:-14px');
    expect(clipsOf('selected')).toHaveLength(0);
    expect(box(fillOf('selected'))).toEqual(['90px', '190px', '420px', '320px']);
  });

  it('lets a fixed element escape every clipping ancestor but a transformed one', () => {
    const escaped = card('position:relative;overflow:hidden;border-top-left-radius:24px;border-top-right-radius:24px;border-bottom-right-radius:24px;border-bottom-left-radius:24px', 'position:fixed;inset:0');
    expect(clipsOf('selected')).toHaveLength(0);
    escaped.picker.setPicking(false);
    escaped.picker.clearSelection();
    card(
      'position:relative;overflow:hidden;border-top-left-radius:24px;border-top-right-radius:24px;border-bottom-right-radius:24px;border-bottom-left-radius:24px;transform:translateX(0px)',
      'position:fixed;inset:0',
    );
    expect(clipsOf('selected')).toHaveLength(1);
  });

  it('clips an in-flow element to every clipping ancestor on its way up', () => {
    document.body.innerHTML = `<div id="outer"><div id="inner"><p id="t">Text</p></div></div>`;
    const picker = createPicker(() => {});
    live.push(picker);
    document.getElementById('outer')!.style.cssText = 'overflow:hidden';
    document.getElementById('inner')!.style.cssText = 'overflow:clip';
    rects.set(document.getElementById('outer')!, { x: 0, y: 0, width: 500, height: 500 });
    rects.set(document.getElementById('inner')!, { x: 10, y: 10, width: 300, height: 100 });
    rects.set(document.getElementById('t')!, { x: 20, y: 20, width: 400, height: 40 });
    picker.setPicking(true);
    click(document.getElementById('t')!);
    const clips = clipsOf('selected');
    expect(clips.map(box)).toEqual([
      ['0px', '0px', '500px', '500px'],
      // Nested: relative to the outer clip.
      ['10px', '10px', '300px', '100px'],
    ]);
    expect(box(fillOf('selected'))).toEqual(['10px', '10px', '400px', '40px']);
  });

  it('outlines the painted area: the ancestor corners where the fill meets them', () => {
    card(
      'position:relative;overflow:hidden;border:4px solid;border-top-left-radius:24px;border-top-right-radius:24px;border-bottom-right-radius:24px;border-bottom-left-radius:24px',
      'position:absolute;inset:-14px',
    );
    const edge = root().querySelector<HTMLElement>('[data-kind="selected"] [data-part="edge"]')!;
    expect(box(edge)).toEqual(['104px', '204px', '392px', '292px']);
    expect(edge.style.borderRadius).toBe('20px 20px 20px 20px / 20px 20px 20px 20px');
    // The halo rides the outline, not the clipped fill.
    expect(edge.style.boxShadow).toMatch(WHITE);
    expect(fillOf('selected').style.boxShadow).toBe('');
  });

  it('keeps the halo of an element with its own clip-path', () => {
    const { picker, span } = setup();
    span.style.cssText = 'clip-path:circle(40%)';
    picker.setPicking(true);
    click(span);
    expect(fillOf('selected').style.clipPath).toBe('circle(40%)');
    const edge = root().querySelector<HTMLElement>('[data-kind="selected"] [data-part="edge"]')!;
    expect(edge.closest('[style*="clip-path"]')).toBeNull();
    expect(edge.style.boxShadow).toMatch(WHITE);
  });
});

describe('picker overlay: the label', () => {
  it('names a container by its width now, not the width it had when first hovered', async () => {
    document.body.innerHTML = '<div id="t"><div>a</div><div>b</div></div>';
    const picker = createPicker(() => {});
    live.push(picker);
    const target = document.getElementById('t')!;
    rects.set(target, { x: 0, y: 100, width: 1000, height: 200 });
    picker.setPicking(true);
    move(target);
    await frame();
    expect(parts().label.textContent).toBe('div · whole section · 1000×200');
    // The window narrows; the same element is no longer most of it.
    rects.set(target, { x: 0, y: 100, width: 320, height: 200 });
    window.dispatchEvent(new Event('resize'));
    await frame();
    expect(parts().label.textContent).toBe('div · group of 2 · 320×200');
  });

  it('reads a large container\'s text without laying it out or flattening all of it', () => {
    document.body.innerHTML = '<p id="t"></p>';
    const target = document.getElementById('t')!;
    target.append('Pricing for teams', document.createElement('b'));
    target.querySelector('b')!.append(document.createElement('style'));
    target.querySelector('style')!.textContent = 'p { color: red }';
    for (let index = 0; index < 2_000; index++) target.append(` word${index}`);
    // jsdom has no layout: a rendered-text read would be the real engine's full layout pass.
    const innerText = vi.fn(() => '');
    Object.defineProperty(HTMLElement.prototype, 'innerText', { get: innerText, configurable: true });
    const textContent = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!;
    const wholeReads = vi.fn();
    Object.defineProperty(Node.prototype, 'textContent', {
      ...textContent,
      get(this: Node) {
        if (this === target) wholeReads();
        return textContent.get!.call(this);
      },
    });
    try {
      expect(describeElement(target).name).toBe(
        'Pricing for teams word0 word1 word2 word3'.slice(0, 40),
      );
      expect(elementHint(target, 1024, 320)).toBe('text “Pricing for teams word0 wor…”');
      expect(innerText).not.toHaveBeenCalled();
      expect(wholeReads).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Node.prototype, 'textContent', textContent);
      delete (HTMLElement.prototype as { innerText?: unknown }).innerText;
    }
  });

  it('paints in the product accent', () => {
    // The picker runs in pages Crystal does not own and cannot read the product's stylesheet;
    // it carries a copy of `--accent`, held to the product's light-theme value here.
    const css = readFileSync(
      join(__dirname, '../../client/product/src/styles/index.css'),
      'utf8',
    );
    const hex = /--accent:\s*#([0-9a-f]{6})\s*;/i.exec(css)?.[1];
    expect(hex).toBeDefined();
    const rgb = [0, 2, 4].map((at) => parseInt(hex!.slice(at, at + 2), 16)).join(',');
    expect(PICKER_ACCENT).toBe(rgb);
  });
});
