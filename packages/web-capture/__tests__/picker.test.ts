// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPicker, type Picker } from '../src/picker/picker';
import { PICK_SELECTION_KEY, type PickerMessage } from '../src/bridge/protocol';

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
  beforeEach(() => { delete (globalThis as Record<string, unknown>)[PICK_SELECTION_KEY]; });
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
    expect((globalThis as Record<string, unknown>)[PICK_SELECTION_KEY]).toBe(span);
    expect(messages.at(-1)).toMatchObject({ type: 'selection', selection: { tag: 'span', path: expect.stringContaining('button > span') } });
  });

  it('walks to the parent with ArrowUp and back with ArrowDown', () => {
    const { picker, span, button } = setup();
    picker.setPicking(true);
    click(span);
    key('ArrowUp');
    expect((globalThis as Record<string, unknown>)[PICK_SELECTION_KEY]).toBe(button);
    key('ArrowDown');
    expect((globalThis as Record<string, unknown>)[PICK_SELECTION_KEY]).toBe(span);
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

  it('reports a detached selection as gone', () => {
    const { picker, span, messages } = setup();
    picker.setPicking(true);
    click(span);
    span.closest('section')!.remove();
    picker.revalidate();
    expect(messages.at(-1)).toEqual({ type: 'selection', selection: null });
  });
});
