// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  installInputForwarding,
  isForwardedKey,
  scrollCapacity,
} from '../../../src/html-export/runtime/inputForwarding';
import type { TwinToHostMessage } from '../../../src/html-export/twin/bridgeMessages';

function withDefaults(
  event: Partial<
    Pick<
      KeyboardEvent,
      'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
    >
  >,
) {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...event,
  };
}

/** Give an element a scroll geometry jsdom does not compute. */
function scrollGeometry(
  el: Element,
  geometry: Partial<
    Record<
      | 'scrollTop'
      | 'scrollHeight'
      | 'clientHeight'
      | 'scrollLeft'
      | 'scrollWidth'
      | 'clientWidth',
      number
    >
  >,
): void {
  for (const [name, value] of Object.entries(geometry))
    Object.defineProperty(el, name, { configurable: true, value });
}

let uninstall: (() => void) | null = null;
afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.body.innerHTML = '';
});

function install(): TwinToHostMessage[] {
  const posted: TwinToHostMessage[] = [];
  uninstall = installInputForwarding(window, (m) => posted.push(m));
  return posted;
}

describe('isForwardedKey', () => {
  it.each([
    [{ key: 'Escape', code: 'Escape' }, true],
    [{ key: '=', code: 'Equal', metaKey: true }, true],
    [{ key: '-', code: 'Minus', ctrlKey: true }, true],
    [{ key: '+', code: 'NumpadAdd', ctrlKey: true }, true],
    [{ key: '0', code: 'Digit0', metaKey: true }, true],
    [{ key: '!', code: 'Digit1', shiftKey: true }, true],
    [{ key: ')', code: 'Digit0', shiftKey: true }, true],
    [{ key: '#', code: 'Digit3', shiftKey: true }, false],
    [{ key: '!', code: 'Digit1', shiftKey: true, metaKey: true }, false],
    [{ key: '=', code: 'Equal' }, false],
    [{ key: 'a', code: 'KeyA' }, false],
    [{ key: 'z', code: 'KeyZ', metaKey: true }, false],
  ])('isForwardedKey(%j) is %s', (event, expected) =>
    expect(isForwardedKey(withDefaults(event))).toBe(expected),
  );
});

describe('scrollCapacity', () => {
  const style = (el: Element) =>
    el.classList.contains('scroller')
      ? { overflowX: 'hidden', overflowY: 'auto' }
      : { overflowX: 'visible', overflowY: 'visible' };

  it('reports scroll capacity along the path in the delta direction', () => {
    const scroller = document.createElement('div');
    scroller.className = 'scroller';
    const inner = document.createElement('div');
    scroller.append(inner);
    scrollGeometry(scroller, {
      scrollTop: 0,
      scrollHeight: 500,
      clientHeight: 100,
    });
    expect(scrollCapacity([inner, scroller], 0, 10, style)).toEqual({
      canScrollX: false,
      canScrollY: true,
    });
    expect(scrollCapacity([inner, scroller], 0, -10, style)).toEqual({
      canScrollX: false,
      canScrollY: false,
    });
    expect(scrollCapacity([inner, scroller], 10, 0, style)).toEqual({
      canScrollX: false,
      canScrollY: false,
    });
    scrollGeometry(scroller, { scrollTop: 400 });
    expect(scrollCapacity([inner, scroller], 0, 10, style)).toEqual({
      canScrollX: false,
      canScrollY: false,
    });
    expect(scrollCapacity([inner, scroller], 0, -10, style).canScrollY).toBe(
      true,
    );
  });

  it('counts the scrolling element unless its overflow is hidden', () => {
    // jsdom has no scrolling element; stand one in for the document's root.
    const root = document.documentElement;
    Object.defineProperty(document, 'scrollingElement', {
      configurable: true,
      value: root,
    });
    scrollGeometry(root, {
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 600,
    });
    try {
      const visible = () => ({ overflowX: 'visible', overflowY: 'visible' });
      expect(scrollCapacity([root], 0, 5, visible).canScrollY).toBe(true);
      const hidden = () => ({ overflowX: 'hidden', overflowY: 'hidden' });
      expect(scrollCapacity([root], 0, 5, hidden).canScrollY).toBe(false);
    } finally {
      for (const name of ['scrollTop', 'scrollHeight', 'clientHeight'])
        delete (root as unknown as Record<string, unknown>)[name];
      delete (document as unknown as Record<string, unknown>).scrollingElement;
    }
  });
});

describe('installInputForwarding', () => {
  it('forwards a wheel, and prevents default only when the page cannot take it or a modifier zooms', () => {
    const posted = install();
    const target = document.createElement('div');
    document.body.append(target);
    const plain = new WheelEvent('wheel', {
      deltaY: 5,
      deltaMode: 1,
      clientX: 30,
      clientY: 40,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(plain);
    expect(posted).toEqual([
      {
        type: 'crystal:input',
        input: {
          kind: 'wheel',
          deltaX: 0,
          deltaY: 5,
          deltaMode: 1,
          clientX: 30,
          clientY: 40,
          ctrlKey: false,
          metaKey: false,
          canScrollX: false,
          canScrollY: false,
        },
      },
    ]);
    expect(plain.defaultPrevented).toBe(true);

    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    scrollGeometry(scroller, {
      scrollTop: 0,
      scrollHeight: 500,
      clientHeight: 100,
    });
    const inner = document.createElement('div');
    scroller.append(inner);
    document.body.append(scroller);
    const scrolls = new WheelEvent('wheel', {
      deltaY: 5,
      bubbles: true,
      cancelable: true,
    });
    inner.dispatchEvent(scrolls);
    expect(posted[1]).toMatchObject({
      input: { canScrollY: true, ctrlKey: false },
    });
    expect(scrolls.defaultPrevented).toBe(false);

    const zoom = new WheelEvent('wheel', {
      deltaY: 5,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    inner.dispatchEvent(zoom);
    expect(posted[2]).toMatchObject({
      input: { canScrollY: true, ctrlKey: true },
    });
    expect(zoom.defaultPrevented).toBe(true);
  });

  it('clamps non-finite and oversized wheel numbers so the host admits them', () => {
    const posted = install();
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 5e9, clientX: 3e7, bubbles: true }),
    );
    expect(posted[0]).toMatchObject({
      input: { deltaY: 1_000_000, clientX: 1_000_000 },
    });
  });

  it('forwards Escape without preventing it and prevents the browser zoom shortcut', () => {
    const posted = install();
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      cancelable: true,
    });
    window.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    const zoomIn = new KeyboardEvent('keydown', {
      key: '=',
      code: 'Equal',
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(zoomIn);
    expect(zoomIn.defaultPrevented).toBe(true);
    const typing = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      cancelable: true,
    });
    window.dispatchEvent(typing);
    expect(typing.defaultPrevented).toBe(false);
    expect(posted).toEqual([
      {
        type: 'crystal:input',
        input: {
          kind: 'key',
          key: 'Escape',
          code: 'Escape',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
      },
      {
        type: 'crystal:input',
        input: {
          kind: 'key',
          key: '=',
          code: 'Equal',
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
      },
    ]);
  });

  it.each([
    ['an input', '<input id="field">'],
    ['a search input', '<input id="field" type="search">'],
    ['a number input', '<input id="field" type="number">'],
    ['a date input', '<input id="field" type="date">'],
    ['a textarea', '<textarea id="field"></textarea>'],
    ['a select', '<select id="field"><option>a</option></select>'],
    [
      'editable content',
      '<div contenteditable="true"><span id="field">x</span></div>',
    ],
  ])(
    'leaves typing in %s to the page, except Cmd/Ctrl zoom',
    (_label, markup) => {
      const posted = install();
      document.body.innerHTML = markup;
      const field = document.getElementById('field')!;
      const bang = new KeyboardEvent('keydown', {
        key: '!',
        code: 'Digit1',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(bang);
      const escape = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(escape);
      expect(posted).toEqual([]);
      expect(bang.defaultPrevented).toBe(false);
      expect(escape.defaultPrevented).toBe(false);
      const zoom = new KeyboardEvent('keydown', {
        key: '=',
        code: 'Equal',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(zoom);
      expect(posted).toHaveLength(1);
      expect(zoom.defaultPrevented).toBe(true);
    },
  );

  it.each([
    ['checkbox', '<input id="field" type="checkbox">'],
    ['radio', '<input id="field" type="radio">'],
    ['range', '<input id="field" type="range">'],
    ['button', '<input id="field" type="button">'],
    ['submit', '<input id="field" type="submit">'],
    ['color', '<input id="field" type="color">'],
  ])('forwards Escape from a focused %s input', (_label, markup) => {
    const posted = install();
    document.body.innerHTML = markup;
    document.getElementById('field')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ input: { code: 'Escape' } });
  });

  it('forwards Shift+digit outside a field, and nothing mid-composition', () => {
    const posted = install();
    document.body.innerHTML =
      '<div contenteditable="false"><span id="plain">x</span></div>';
    document
      .getElementById('plain')!
      .dispatchEvent(
        new KeyboardEvent('keydown', {
          key: '!',
          code: 'Digit1',
          shiftKey: true,
          bubbles: true,
        }),
      );
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        isComposing: true,
      }),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ input: { code: 'Digit1' } });
  });

  it('posts only the dominant wheel axis', () => {
    const posted = install();
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaX: 2, deltaY: 9, bubbles: true }),
    );
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaX: -9, deltaY: 2, bubbles: true }),
    );
    expect(posted[0]).toMatchObject({ input: { deltaX: 0, deltaY: 9 } });
    expect(posted[1]).toMatchObject({ input: { deltaX: -9, deltaY: 0 } });
  });

  it('turns a WebKit pinch into a prevented ctrl-wheel', () => {
    const posted = install();
    const start = Object.assign(
      new Event('gesturestart', { cancelable: true }),
      { scale: 1 },
    );
    window.dispatchEvent(start);
    const change = Object.assign(
      new Event('gesturechange', { cancelable: true }),
      {
        scale: 2,
        clientX: 10,
        clientY: 20,
      },
    );
    window.dispatchEvent(change);
    expect(start.defaultPrevented).toBe(true);
    expect(change.defaultPrevented).toBe(true);
    expect(posted).toEqual([
      {
        type: 'crystal:input',
        input: {
          kind: 'wheel',
          deltaX: 0,
          deltaY: -50,
          deltaMode: 0,
          clientX: 10,
          clientY: 20,
          ctrlKey: true,
          metaKey: false,
          canScrollX: false,
          canScrollY: false,
        },
      },
    ]);
  });

  it('stops forwarding once uninstalled', () => {
    const posted = install();
    uninstall!();
    uninstall = null;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    document.body.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 1, bubbles: true }),
    );
    expect(posted).toEqual([]);
  });
});
