// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPicker, elementAtPoint, type Picker } from '../src/picker/picker';
import { CAPTURE_IGNORE_ATTRIBUTE } from '../src/dom-snapshot';
import { describeElement } from '../src/picker/describe';
import { fitPickedPath as fitPath } from '../src/bridge/protocol';
import type { PickerMessage } from '../src/bridge/protocol';

// Each picker installs capture-phase window listeners; a live one from an earlier test would
// swallow this test's click before the new picker sees it.
const live: Picker[] = [];

function setup() {
  document.body.innerHTML = `<main><section><button id="b"><span id="s">Go</span></button></section></main>`;
  const messages: PickerMessage[] = [];
  const picker = createPicker((m) => messages.push(m));
  live.push(picker);
  return { picker, messages, span: document.getElementById('s')!, button: document.getElementById('b')! };
}
const move = (el: Element) => el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

describe('picker', () => {
  afterEach(() => { for (const picker of live.splice(0)) picker.setPicking(false); });

  it('ignores the page until picking is on', () => {
    const { span, messages } = setup();
    click(span);
    expect(messages).toEqual([]);
  });

  it('selects the clicked element and swallows the click', () => {
    const { picker, span, messages } = setup();
    picker.setPicking(true);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    span.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(messages.at(-1)).toMatchObject({ type: 'selection', selection: { tag: 'span', path: expect.stringContaining('button > span') } });
  });

  it('walks to the parent with ArrowUp and back with ArrowDown', () => {
    const { picker, span, messages } = setup();
    picker.setPicking(true);
    click(span);
    key('ArrowUp');
    expect(messages.at(-1)).toMatchObject({ type: 'selection', selection: { tag: 'button' } });
    key('ArrowDown');
    expect(messages.at(-1)).toMatchObject({ type: 'selection', selection: { tag: 'span' } });
  });

  it('Escape clears the selection first, then exits picking', () => {
    const { picker, span, messages } = setup();
    picker.setPicking(true);
    click(span);
    key('Escape');
    expect(messages.at(-1)).toEqual({ type: 'selection', selection: null });
    key('Escape');
    expect(messages.at(-1)).toEqual({ type: 'picking', on: false });
  });

  it('draws its outline inside an ignored, closed overlay host', () => {
    const { picker, span } = setup();
    picker.setPicking(true);
    move(span);
    const host = document.querySelector('[data-crystal-capture-ignore]');
    expect(host).not.toBeNull();
    expect(host!.shadowRoot).toBeNull(); // closed
  });

  it('bounds every page-authored field of a picked element', () => {
    const { picker, button, messages } = setup();
    button.setAttribute('aria-label', 'x'.repeat(2000));
    picker.setPicking(true);
    click(button);
    const last = messages.at(-1);
    if (last?.type !== 'selection' || !last.selection) throw new Error('expected a selection');
    expect(last.selection.name).toBe('x'.repeat(80));
    expect(last.selection.tag.length).toBeLessThanOrEqual(32);
    expect(last.selection.path.length).toBeLessThanOrEqual(512);
  });

  it('shortens an over-long path by whole leading parts, never inside one', () => {
    // Custom element names have no length cap, so a path can pass the 512-character bound.
    const long = `x-${'a'.repeat(300)}`;
    document.body.innerHTML = `<${long}><${long}><div></div><div><b id="t">t</b></div></${long}></${long}>`;
    const { path } = describeElement(document.getElementById('t')!);
    expect(path).toBe(`${long} > div:nth-of-type(2) > b`);
    expect(path.length).toBeLessThanOrEqual(512);
    expect(fitPath(['a', 'div:nth-of-type(3)', 'b'], 'div:nth-of-type(3) > b'.length)).toBe(
      'div:nth-of-type(3) > b',
    );
    expect(fitPath(['a', 'div:nth-of-type(3)', 'b'], 'div:nth-of-type(3) > b'.length - 1)).toBe('b');
  });

  it('never lets an unsendable path widen to the page', () => {
    // `''` means <body>, i.e. the whole page: a path with no part that fits must match nothing.
    expect(fitPath([`x-${'a'.repeat(600)}`], 512)).toBe(':not(*)');
    expect(document.body.querySelector(`:scope > ${fitPath(['x-'.padEnd(600, 'a')], 512)}`)).toBeNull();
    expect(fitPath([], 512)).toBe('');
  });

  it('picks under a point what a pointer there would pick, never its own overlay', () => {
    const { span, button } = setup();
    // jsdom lays nothing out, so it has no elementFromPoint of its own.
    const at = vi.fn<(x: number, y: number) => Element | null>();
    document.elementFromPoint = at;
    at.mockReturnValue(span);
    expect(elementAtPoint(10, 20)).toEqual(describeElement(span));
    expect(at).toHaveBeenCalledWith(10, 20);
    const host = document.createElement('div');
    host.setAttribute(CAPTURE_IGNORE_ATTRIBUTE, '');
    button.append(host);
    at.mockReturnValue(host);
    expect(elementAtPoint(10, 20)).toBeNull();
    at.mockReturnValue(null);
    expect(elementAtPoint(10, 20)).toBeNull();
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  it('reports a detached selection as gone', () => {
    const { picker, span, messages } = setup();
    picker.setPicking(true);
    click(span);
    span.closest('section')!.remove();
    picker.revalidate();
    expect(messages.at(-1)).toEqual({ type: 'selection', selection: null });
  });
});
